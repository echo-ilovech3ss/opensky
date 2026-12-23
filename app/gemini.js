const WebSocket = require("ws");
const { isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { validate, local } = require("./commands");
const { readLabel } = require("./pointing");
const { isLoud } = require("./speech");
const { pendingClick } = require("./closeup");
const { honest, didFail, untrue } = require("./outcome");
const { google, router } = require("./gemini-wire");
const { liveModels } = require("./providers");
const {
  askedLanguage,
  savedLanguage,
  languageRule,
} = require("./reply-language");
const {
  TaskLedger,
  isStopCommand,
  isPotentiallyIrreversible,
  joinUtterance,
  cleanTitle,
  isQuestion,
} = require("./task");

const jpeg = "data:image/jpeg;base64,";
// Google Live API documents a 1 FPS cap on realtimeInput.video.
const FRAME_INTERVAL = 1000;
// Poll locally faster while idle so screen changes are sent as soon as the cap allows.
const POLL_INTERVAL = 250;
// A task can run for hours, so a dropped network gets about five minutes.
const RECONNECT_WAITS = [300, 800, 1500, 3000, 5000, 8000, 12000];
const MAX_RECONNECTS = 28;
// Long tasks need hundreds of steps. This only ends a runaway one.
const MAX_ROUNDS = 400;

// One capture at a time. Skip unchanged background frames.
// Skips "ok" and "scroll down", but keeps short requests in scripts that say
// more per letter.
const substantial = (goal) =>
  goal.length >= 15 || (/[^\x00-\u024f]/.test(goal) && goal.length >= 4);

// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(
    frame,
    send,
    error,
    { frameInterval = FRAME_INTERVAL, pollInterval = POLL_INTERVAL } = {},
  ) {
    this.frame = frame;
    this.send = send;
    this.error = error;
    this.frameInterval = frameInterval;
    this.pollInterval = Math.min(pollInterval, frameInterval);
    this.lastSent = -Infinity;
    this.controller = new AbortController();
    this.waitController = null;
  }
  close() {
    clearTimeout(this.timer);
    this.waitController?.abort();
    this.controller.abort();
    this.previous = null;
  }
  async update(inline = false) {
    const { signal } = this.controller;
    // Inline captures (post-action / turn frames) must not sit behind a
    // background rate-limit sleep, and must never send a stale pre-action frame.
    if (inline) this.waitController?.abort();
    while (this.reading) await this.reading;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    const waitController = inline ? null : new AbortController();
    this.waitController = waitController;
    this.reading = this.capture(signal, waitController?.signal, inline);
    let sentNow = false;
    try {
      const result = await this.reading;
      sentNow = result?.sent === true;
      return inline ? result?.data : undefined;
    } finally {
      this.reading = null;
      if (this.waitController === waitController) this.waitController = null;
      if (!signal.aborted && this.continuous) {
        const nextDelay = sentNow ? this.frameInterval : this.pollInterval;
        this.timer = setTimeout(
          () => this.update().catch(this.error),
          nextDelay,
        );
      }
    }
  }
  async capture(signal, waitSignal, inline) {
    let frame = await this.frame(this.continuous);
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      return { data: frame.slice(jpeg.length), sent: false };
    }
    if (
      signal.aborted ||
      waitSignal?.aborted ||
      !frame ||
      this.previous === frame
    )
      return { sent: false };
    const wait = this.lastSent + this.frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      const sleepSignal = waitSignal
        ? AbortSignal.any([signal, waitSignal])
        : signal;
      await delay(Math.ceil(wait), null, { signal: sleepSignal }).catch(
        () => {},
      );
      if (signal.aborted || waitSignal?.aborted) return { sent: false };
      frame = await this.frame(this.continuous);
    }
    if (
      signal.aborted ||
      waitSignal?.aborted ||
      !frame ||
      this.previous === frame
    )
      return { sent: false };
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
    return { sent: true };
  }
}

class Gemini {
  constructor(key, callbacks, Socket = WebSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
      !!this.focusPlan,
      !!this.fullAccess,
      {
        thinkingLevel: this.thinkingLevel,
        proactiveVideo: !!this.proactiveVideo,
        modelSpeed: this.modelSpeed,
      },
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
    this.task = new TaskLedger();
    this.utterance = "";
    this.hearing = false;
    this.userSpeaking = false;
    this.reconnects = 0;
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const fail = (message, refused = false) => {
        if (!current()) return;
        if (this.ready) this.fail(message);
        else {
          reject(Object.assign(Error(message), { refused }));
          this.disconnect();
        }
      };
      const setup = () => {
        const history = this.getHistory?.() || "";
        const task = this.task.context();
        const mem =
          this.memory && !history.includes("[Persistent Memory]")
            ? this.memory.context()
            : "";
        this.send(
          this.wire.setup(
            this.handle,
            [this.languageLine(), mem, history, task]
              .filter(Boolean)
              .join("\n\n"),
          ),
        );
      };
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail("Gemini Live connection timed out."),
        15000,
      );
      ws.on("open", () => {
        if (current() && this.direct) setup();
      });
      ws.on("error", () =>
        fail("Gemini Live connection failed. Check your network and API key."),
      );
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) {
          // No session was established, so no input or action is replayed.
          this.finishConnect = null;
          this.disconnect();
          const retrying = delay(400).then(() =>
            this.closed || this.connection !== retrying
              ? undefined
              : this.open(false),
          );
          this.connection = retrying;
          resolve(retrying);
          return;
        }
        fail(
          {
            401: "Check your Gemini Live provider key.",
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: "Gemini Live rate limit reached. Try again shortly.",
            503: "Gemini Live is temporarily unavailable. Try again shortly.",
          }[res.statusCode] ||
            "Gemini Live refused the connection (" + res.statusCode + ").",
          [401, 402, 403, 404].includes(res.statusCode),
        );
      });
      ws.on("close", (code, reason) => {
        if (!current()) return;
        // Trying again does not help, and "disconnected" sends people looking
        // for a problem with their internet.
        if (/quota|billing|credits/i.test(String(reason || "")))
          return fail(
            "Google says this Gemini API key has used up its quota. Wait a little, or check the plan and billing in Google AI Studio.",
            true,
          );
        if (code === 1008 || code === 1007) {
          return fail(
            "Check your API key and access to " + this.model + ".",
            true,
          );
        }
        if (this.ready && this.streaming && this.reconnects < MAX_RECONNECTS) {
          this.recover(
            "Gemini Live disconnected. Start again to reconnect.",
            this.turn,
          );
          return;
        }
        fail("Gemini Live disconnected. Start again to reconnect.");
      });
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail("Invalid Gemini Live message.");
        }
        if (event.error)
          return fail(
            "Gemini Live request failed. Check model access and quota.",
          );
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          this.ready = true;
          this.reconnects = 0;
          this.finishConnect = null;
          this.screen = new ScreenStream(
            this.frame,
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
          );
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready) this.receive(event).catch((e) => fail(e.message));
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update().catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
    // OpenRouter can deliver speech_stopped without a speech_started event.
    // Cancel a running batch locally while the provider detects the new turn.
    if (!this.direct && this.turn) {
      this.loud = isLoud(data) ? this.loud + 1 : 0;
      if (this.loud >= 4) this.barge();
    }
  }
  begin() {
    this.turn?.controller.abort();
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = null;
    this.utterance = "";
    this.hearing = false;
    this.userSpeaking = false;
    this.stoppedByUser = false;
    this.deadlineHeld = false;
    if (this.paused || this.pausedState) {
      this.paused = false;
      this.pausedState = null;
      this.onResumeCancelled?.("new-request");
    }
    this.task.reset();
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      audio: [],
      voiced: false,
      controller: new AbortController(),
    });
    this.loud = 0;
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  deadline(turn) {
    clearTimeout(this.timer);
    if (this.deadlineHeld) {
      this.timer = null;
      return;
    }
    this.timer = setTimeout(() => {
      if (this.turn !== turn || this.closed) return;
      if ((turn.timeoutRetries || 0) < 2 && this.reconnects < 3) {
        turn.timeoutRetries = (turn.timeoutRetries || 0) + 1;
        this.recover("Gemini Live timed out. Start again to retry.", turn);
      } else {
        this.fail("Gemini Live timed out. Start again to retry.");
      }
    }, 30000);
  }
  holdDeadline(held) {
    this.deadlineHeld = !!held;
    if (this.closed) return;
    if (this.deadlineHeld) {
      clearTimeout(this.timer);
      this.timer = null;
    } else if (this.turn) {
      this.deadline(this.turn);
    }
  }
  async recover(fallbackMessage, staleTurn = null) {
    if (this.closed || this.recovering) return;
    if (this.reconnects >= MAX_RECONNECTS) {
      this.fail(fallbackMessage);
      return;
    }
    this.recovering = true;
    this.reconnects += 1;
    const waitMs = RECONNECT_WAITS[this.reconnects - 1] ?? 12000;
    const savedGoal = staleTurn?.goal || this.task?.goal || "";
    const hadPending = !!staleTurn && this.working(staleTurn);
    try {
      this.stopAudio?.();
      this.speaking = false;
      clearTimeout(this.timer);
      this.status("Reconnecting…");
      staleTurn?.controller?.abort();
      this.disconnect();
      await delay(waitMs);
      if (this.closed) return;
      await this.connect();
      if (this.closed || !this.ready) return;
      if (savedGoal && (hadPending || staleTurn)) {
        const nextTurn = this.begin(
          savedGoal,
          staleTurn?.pointing || false,
          staleTurn?.target || "",
        );
        nextTurn.timeoutRetries = staleTurn?.timeoutRetries || 0;
        const ctx = await this.readContext();
        const data = await this.screen?.update(true);
        if (this.closed || this.turn !== nextTurn) return;
        const nudge = [
          "The previous connection stalled and was automatically reconnected. Continue the task right where you left off, or reply briefly if done.",
          this.task.context(),
          ctx,
        ]
          .filter(Boolean)
          .join("\n\n");
        if (data) {
          for (const msg of this.wire.text(nudge, data)) this.send(msg);
        }
        this.deadline(nextTurn);
      } else {
        this.done("Listening…");
      }
    } catch (e) {
      if (!this.closed) {
        if (e?.refused) return this.fail(e.message);
        if (this.reconnects < MAX_RECONNECTS) {
          this.recovering = false;
          this.recover(fallbackMessage, staleTurn);
          return;
        }
        this.fail(fallbackMessage);
      }
    } finally {
      this.recovering = false;
    }
  }
  // "Speak in English" holds until something else is asked for.
  noteLanguage(text) {
    const language = askedLanguage(text);
    if (!language || language === this.replyLanguage) return;
    this.replyLanguage = language;
    this.memory?.remember?.(
      `Reply in ${language}.`,
      "preference",
      "reply_language",
    );
  }
  languageLine() {
    this.replyLanguage ??= savedLanguage(
      this.memory?.facts?.find((f) => f.key === "reply_language")?.text,
    );
    return languageRule(this.replyLanguage);
  }
  async readContext() {
    let seen = "";
    try {
      seen = (await this.context?.()) || "";
    } catch {}
    return [this.languageLine(), seen].filter(Boolean).join("\n");
  }
  working(turn = this.turn) {
    return !!turn && !!(turn.pending || turn.toolTurn || turn.rounds > 0);
  }
  // Typed input during a task steers it instead of cancelling it. Returns
  // false when there is no active desktop work for the caller to handle.
  steer(text) {
    const turn = this.turn;
    const clean = String(text || "").trim();
    if (!clean || this.closed || !turn) return false;
    if (this.stopIfRequested(clean, "typed")) return true;
    if (!this.working(turn)) return false;
    this.queueSteering(clean, "typed", turn);
    return true;
  }
  stopIfRequested(text, source = "voice") {
    if (!isStopCommand(text)) return false;
    this.log?.("steer-stop", { source, text: text.slice(0, 160) });
    this.barge();
    // A trailing speech-end event belongs to the cancelled utterance. It must
    // not open a new turn for the model's late tools or audio.
    this.stoppedByUser = true;
    return true;
  }
  queueSteering(text, source, turn) {
    this.noteLanguage(text);
    if (!this.task.steer(text)) return;
    this.log?.("steer", { source, text: text.slice(0, 240) });
    this.status("Working…");
    // A user-requested repeat is intentional. Clear only the duplicate guard.
    turn.previous = null;
    turn.skipped = false;
    // What the user says is worth more than the rest of a long wait.
    this.wake?.();
    this.deliverSteering(turn).catch((e) => this.fail(e.message));
  }
  captureSteering(chunk, turn, e) {
    this.utterance = joinUtterance(this.utterance, chunk);
    if (this.stopIfRequested(this.utterance)) return;
    if (e?.speechEnd) this.finishUtterance(turn);
    else this.armUtterance(turn);
  }
  armUtterance(turn) {
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = setTimeout(() => {
      this.utteranceTimer = null;
      if (this.turn === turn) this.finishUtterance(turn);
    }, 450);
    this.utteranceTimer.unref?.();
  }
  finishUtterance(turn) {
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = null;
    const text = this.utterance.trim();
    this.utterance = "";
    this.hearing = false;
    if (!text || this.turn !== turn || !turn) return;
    if (this.stopIfRequested(text)) return;
    if (!this.working(turn)) {
      turn.request = joinUtterance(turn.request || "", text);
      this.expect(turn, text);
      return;
    }
    this.queueSteering(text, "voice", turn);
  }
  async deliverSteering(turn) {
    if (this.closed || this.turn !== turn) return;
    const entries = this.task.undeliveredSteeringEntries();
    if (!entries.length || turn.pending || turn.delivering) return;
    turn.delivering = true;
    const ids = entries.map((e) => e.id);
    let sent = false;
    try {
      const note =
        "[User spoke while you were working. Apply this to the same task and keep going unless it asks you to stop]:\n" +
        entries.map((e) => e.text).join("\n");
      if (this.direct) {
        const data = await this.screen.update(true);
        if (this.closed || this.turn !== turn || turn.pending) return;
        if (!this.screen.previous?.startsWith(jpeg))
          throw Error("Waiting for a screen image. Retry your request.");
        const ctx = await this.readContext();
        const text = ctx ? note + "\n\n" + ctx : note;
        for (const message of this.wire.text(text, data)) this.send(message);
      } else {
        if (this.screen) await this.screen.update();
        if (this.closed || this.turn !== turn || turn.pending) return;
        for (const message of this.wire.text(note)) this.send(message);
      }
      this.task.markSteeringDelivered(ids);
      this.awaitAnswer(turn, entries);
      sent = true;
      this.arm();
      this.deadline(turn);
    } finally {
      turn.delivering = false;
      if (
        sent &&
        !this.closed &&
        this.turn === turn &&
        !turn.pending &&
        this.task.undeliveredSteering().length
      ) {
        this.deliverSteering(turn).catch((e) => this.fail(e.message));
      }
    }
  }
  // The user just said something, so the model may talk back while it works.
  awaitAnswer(turn, entries) {
    turn.answering = true;
    const asked = entries.some((e) => isQuestion(e.text));
    turn.nudged = !asked;
    // A new instruction can turn it into another task. A question can't.
    if (!asked) turn.titled = false;
    turn.answered = "";
  }
  // Answering a question ends the model's turn. The task it interrupted may
  // still be open, so hand it back once.
  async carryOn(turn) {
    this.log?.("carry-on", turn.reply.slice(0, 120));
    turn.nudged = true;
    turn.answering = false;
    turn.answered = turn.reply.trim();
    turn.answeredAt = turn.rounds;
    turn.reply = "";
    turn.audio = [];
    turn.previewed = false;
    this.deadline(turn);
    const data = await this.screen.update(this.direct);
    if (this.closed || this.turn !== turn || turn.pending) return;
    const note =
      "[The user heard your answer. If the task below still has steps left and you are not waiting for the user, continue it now by calling desktop, without speaking. Otherwise reply only: Done.]\n\n" +
      this.task.context();
    for (const message of this.wire.text(note, data)) this.send(message);
  }
  // "I've updated it" when nothing happened costs more trust than a failure.
  // The model gets one chance to do it or to take it back.
  async checkClaim(turn, wrong) {
    this.log?.("untrue-claim", {
      wrong,
      said: turn.reply.trim().slice(0, 160),
    });
    turn.claimed = {
      reply: turn.reply,
      audio: turn.audio,
      voiced: turn.voiced,
    };
    turn.reply = "";
    turn.audio = [];
    turn.voiced = false;
    turn.previewed = false;
    this.deadline(turn);
    const ctx = await this.readContext();
    const data = await this.screen.update(this.direct);
    if (this.closed || this.turn !== turn || turn.pending) return;
    const note = `[Check from the app, not the user: ${wrong} Look at the screen now. If the user wants it done, do it now by calling desktop. If you can't, say in one short sentence what did not happen, starting with "Sorry". Only if you were talking about something that was really done earlier, reply only: Done.]`;
    for (const message of this.wire.text(
      [note, ctx].filter(Boolean).join("\n\n"),
      data,
    ))
      this.send(message);
  }
  async ask(text) {
    const turn = this.begin();
    if (this.stopIfRequested(text, "typed")) return;
    turn.request = text;
    this.noteLanguage(text);
    await this.connect();
    if (this.turn !== turn) return;
    const ctx = await this.readContext();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.expect(turn, text);
    const body = ctx ? text + "\n\n" + ctx : text;
    for (const message of this.wire.text(body, data)) this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (turn.rounds || typeof raw !== "string") return;
    const text = raw
      .trim()
      .replace(/[.!?]+$/, "")
      .trim();
    const step = local(text, this.language);
    turn.builtin =
      step?.action === "scroll" || /^press space$/i.test(text) ? step : null;
    turn.target =
      /^(?:point (?:at|to)|highlight) (?:the )?([^,]{1,120})$/i.exec(text)?.[1];
    if (
      turn.target &&
      /\b(?:before|then|after|and click|and press|and type|and check)\b/i.test(
        turn.target,
      )
    )
      turn.target = undefined;
    if (turn.target && this.screen?.previous) {
      turn.reading = this.findLabel(
        this.screen.previous,
        turn.target,
        turn.controller.signal,
      );
    }
  }
  findLabel(frame, text, signal) {
    return readLabel(frame, text, signal);
  }
  async receive(e) {
    if (e.resume) this.handle = e.resume.resumable ? e.resume.newHandle : null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (e.cancelled?.some((id) => this.turn?.pending?.has(id))) {
      this.barge();
      return;
    }
    if (e.started || e.transcript?.trim()) this.heardAt = performance.now();
    if (e.started) {
      this.stoppedByUser = false;
      this.speaking = true;
      this.userSpeaking = true;
      this.readContext();
      const active = this.turn;
      if (!this.working(active)) {
        this.barge();
        // Keep userSpeaking true for the utterance that just started.
        this.userSpeaking = true;
        return;
      }
      // The user is talking over a running task. Preserve any buffered
      // steering text from a brief pause before starting the new capture.
      const buffered = this.utterance.trim();
      if (buffered && !this.stopIfRequested(buffered)) {
        this.queueSteering(buffered, "voice", active);
      }
      if (this.turn !== active) return;
      this.stopAudio?.();
      this.utterance = "";
      this.hearing = true;
      this.armUtterance(active);
    } else if (e.interrupted) {
      const active = this.turn;
      if (!this.working(active)) {
        this.barge();
        return;
      }
      this.stopAudio?.();
      if (active) active.audio = [];
      return;
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) {
        if (this.stoppedByUser && !e.transcript?.trim()) return;
        // The first words open the turn while the sentence is still going.
        const talking = this.userSpeaking;
        this.begin();
        this.userSpeaking = talking;
      }
    }
    const turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn) return;
    const working = this.working(turn);
    if (e.transcript && this.streaming) {
      const spoken = e.transcript.trim();
      if (spoken) {
        if (working) {
          if (!this.hearing) {
            this.hearing = true;
            this.utterance = "";
          }
          this.captureSteering(spoken, turn, e);
          if (this.turn !== turn) return;
        } else {
          this.utterance = joinUtterance(this.utterance, spoken);
          if (this.stopIfRequested(this.utterance)) return;
          turn.request = turn.request
            ? joinUtterance(turn.request, spoken)
            : spoken;
          this.noteLanguage(turn.request);
          this.expect(turn, e.transcript);
        }
      }
    }
    if (e.speechEnd) this.userSpeaking = false;
    if (e.speechEnd && this.hearing) {
      this.finishUtterance(turn);
      if (this.turn !== turn) return;
    } else if (e.speechEnd) this.utterance = "";
    if (e.audio?.length) {
      // Hold speech while a task is being worked on. Anything said between
      // tool calls is discarded in execute(); only a final answer is played.
      if ((working && !turn.answering && !turn.talking) || e.calls?.length) {
        if (!turn.audio) turn.audio = [];
        turn.audio.push(...e.audio);
      } else {
        turn.voiced = true;
        this.speak?.(e.audio);
      }
      this.deadline(turn);
    }
    if (e.delta) {
      turn.reply += e.delta;
      if ((!working || turn.answering || turn.talking) && !e.calls?.length) {
        this.status(turn.reply);
        // Audio playback can outlast the transcript by more than a second.
        if (!turn.previewed && !turn.rounds && turn.reply.trim()) {
          turn.previewed = true;
          this.preview?.(turn.reply);
        }
      }
      this.deadline(turn);
    }
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.done) {
      // Native NON_BLOCKING tools close the originating model turn before
      // generating a follow-up. The router folds the calls into response.done.
      if (turn.toolTurn) {
        turn.toolTurn = false;
        // Words around a tool call come again with the real answer. Keep them
        // only in case nothing else is said.
        turn.aside = turn.talking
          ? null
          : { audio: turn.audio, reply: turn.reply };
        turn.talking = false;
        turn.audio = [];
        turn.reply = "";
        return;
      }
      if (turn.pending) return;
      if (this.hearing) this.finishUtterance(turn);
      if (this.turn !== turn) return;
      if (this.nothingYet(turn)) return this.waitForAnswer(turn);
      if (this.task.undeliveredSteering().length) {
        // A follow-up answer would be stale once the new input is applied.
        turn.audio = [];
        turn.reply = "";
        turn.previewed = false;
        await this.deliverSteering(turn);
        if (this.turn !== turn) return;
        return;
      }
      if (
        turn.answering &&
        !turn.nudged &&
        turn.rounds > 0 &&
        turn.reply.trim() &&
        this.task.active
      )
        return this.carryOn(turn);
      if (!turn.reply.trim() && !turn.audio.length && turn.aside?.reply) {
        turn.audio = turn.aside.audio;
        turn.reply = turn.aside.reply;
      }
      if (!turn.claimed) {
        const wrong = untrue(turn.reply, turn);
        if (wrong) return this.checkClaim(turn, wrong);
      } else if (/^\W*(?:done)?\W*$/i.test(turn.reply)) {
        // It was about something earlier, so what was said stands.
        turn.reply = turn.claimed.reply;
        turn.audio = turn.claimed.voiced ? [] : turn.claimed.audio;
      }
      // Nothing was left to do, so the answer the user already heard stands.
      if (turn.answered && turn.answeredAt === turn.rounds) {
        turn.reply = turn.answered;
        turn.audio = [];
      }
      if (turn.request)
        this.log?.("turn-user", String(turn.request).slice(0, 240));
      if (turn.reply.trim())
        this.log?.("turn-reply", turn.reply.trim().slice(0, 240));
      const goal = String(turn.request || "").trim();
      const reply = turn.reply.trim();
      if (
        turn.rounds > 0 &&
        substantial(goal) &&
        reply &&
        !/^(I was trying to|I'm just a language model)/i.test(reply) &&
        this.memory
      ) {
        this.memory.recordTask(goal, reply);
      }
      this.task.finish();
      if (turn.audio?.length) {
        const audio = turn.audio;
        turn.audio = [];
        this.speak?.(audio);
      }
      turn.controller.abort();
      this.turn = null;
      clearTimeout(this.timer);
      this.done(turn.reply.trim() || "Done");
      this.renewIfIdle();
    }
  }
  // The end of the previous answer can arrive after a new request was sent.
  // It must not end the new one before the model has even started on it.
  nothingYet(turn) {
    return (
      !!turn.request?.trim() &&
      !turn.rounds &&
      !turn.pending &&
      !turn.voiced &&
      !turn.audio?.length &&
      !turn.reply.trim()
    );
  }
  waitForAnswer(turn) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.turn !== turn || this.closed) return;
      if (!this.nothingYet(turn)) return this.deadline(turn);
      this.task.finish();
      turn.controller.abort();
      this.turn = null;
      this.done("No answer came back. Please ask again.");
      this.renewIfIdle();
    }, 8000);
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) =>
      err.refused ? this.fail(err.message) : this.recover(err.message),
    );
  }
  async delegate(turn, call) {
    const signal = turn.controller.signal;
    const current = () => this.turn === turn && !signal.aborted;
    if (
      !turn.request?.trim() ||
      turn.target ||
      turn.builtin ||
      !this.direct ||
      !this.focusPlan ||
      turn.pending ||
      turn.delegated ||
      !call.id ||
      typeof call.id !== "string"
    )
      throw Error("Cannot delegate this request.");
    turn.delegated = true;
    turn.pending = new Set([call.id]);
    turn.toolTurn = true;
    turn.rounds++;
    this.seen.add(call.id);
    if (!this.task.active) this.task.start(turn.request);
    this.status("Working with FocusCode…");
    let result = "Paused after eight FocusCode rounds. Ask to continue.";
    let prior = turn.previous?.flat();
    const started = Date.now();
    let retries = 0;
    try {
      for (let i = 0; i < 8 && current(); i++) {
        this.deadline(turn);
        const progress = this.task.context();
        const context = (await this.readContext()).replace(
          /Recent actions \(oldest to newest\):[\s\S]*?(?=Clickable UI elements|$)/,
          "",
        );
        if (!current()) return;
        if (
          /^Active app: (Terminal|iTerm|Warp|Script Editor|Keychain Access|1Password|Passwords)\b/im.test(
            context,
          )
        ) {
          result = "Paused in a sensitive app. Switch windows and ask again.";
          break;
        }
        const frame = await this.screen.update(true);
        if (!current()) return;
        const t = Date.now();
        let plan;
        try {
          plan = await this.focusPlan({
            frame,
            context,
            goal: turn.request,
            progress,
            signal,
          });
        } catch (err) {
          if (!current()) return;
          if (err.code === "RATE_LIMIT") {
            const wait = Math.max(err.retryAfter || 0, 3000 * 2 ** retries);
            if (retries >= 1 || wait > 10000) {
              turn.focusFailed = true;
              result =
                "DeepSeek is rate limited right now. Handing control back to Gemini without repeating any actions.";
              break;
            }
            retries++;
            this.status(
              "DeepSeek is busy. Retrying in " +
                Math.ceil(wait / 1000) +
                " seconds.",
            );
            this.log?.("focuscode-retry", { retry: retries, wait });
            clearTimeout(this.timer);
            await delay(wait, null, { signal });
            if (!current()) return;
            this.status("Working with FocusCode…");
            i--;
            continue;
          }
          turn.focusFailed = true;
          result =
            err.message === "FocusCode timed out"
              ? "FocusCode timed out."
              : "FocusCode could not return a valid plan.";
          break;
        }
        if (!current()) return;
        this.log?.("focuscode-round", {
          round: i + 1,
          ms: Date.now() - t,
          actions: plan.steps?.length || 0,
        });
        if (
          this.hearing ||
          this.utterance ||
          this.task.context() !== progress
        ) {
          if (this.hearing || this.utterance)
            await delay(500, null, { signal });
          continue;
        }
        if (!plan.steps) {
          result = plan.done
            ? "FocusCode reports: " + plan.done
            : "Blocked: " + plan.blocked;
          break;
        }
        const steps = validate(plan.steps);
        if (
          isDeepStrictEqual(prior, steps) &&
          steps.some((s) => s.action !== "wait")
        ) {
          result = "Paused to avoid repeating a desktop action.";
          break;
        }
        const fresh = await this.readContext();
        if (!current()) return;
        const view = (text) =>
          text.match(/^(Active app:|Focused UI element:|#).*$/gm);
        if (
          this.hearing ||
          this.task.context() !== progress ||
          !isDeepStrictEqual(view(context), view(fresh))
        )
          continue;
        prior = steps;
        const output = await this.act(steps);
        if (!current()) return;
        this.arm();
        this.task.record(steps, output || "Executed");
        this.recordHistory?.(turn.request, steps, output || "");
        await delay(250, null, { signal });
      }
      if (!current()) return;
      this.log?.("focuscode-finish", { ms: Date.now() - started });
      const data = await this.screen.update(true);
      if (!current()) return;
      turn.pending = null;
      turn.delegated = false;
      turn.audio = [];
      turn.reply = "";
      this.deadline(turn);
      const response = {
        id: call.id,
        name: call.name,
        response: {
          output:
            result +
            (turn.focusFailed
              ? " Continue directly with desktop tools if the task is not finished, or report the blocker briefly."
              : " Report the result or blocker to the user. No further actions."),
        },
      };
      for (const msg of this.wire.results([response], data)) this.send(msg);
      this.task.markSteeringDelivered();
    } catch (error) {
      if (current()) {
        turn.delegated = false;
        turn.pending = null;
        throw error;
      }
    }
  }
  useMemory(args) {
    const op = String(args?.op || "recall");
    let out = "Persistent memory is unavailable.";
    if (this.memory) {
      if (op === "remember") {
        const res = this.memory.remember(args?.text, args?.tag, args?.key);
        if (args?.key === "reply_language")
          this.replyLanguage = savedLanguage(args.text);
        out = res.ok
          ? (res.saved === false
              ? "Only remembered until Opensky closes, because the memory file could not be written. Tell the user. "
              : "") +
            `${res.updated ? "Updated" : "Saved"} memory [${res.entry.tag}]${res.entry.key ? ` (${res.entry.key})` : ""}: ${res.entry.text}${res.updated && res.before !== res.entry.text ? ` (replaced: "${res.before}")` : ""}`
          : res.error || "Could not save memory.";
      } else if (op === "forget") {
        const res = this.memory.forget(args?.query);
        if (!this.memory.facts?.some((f) => f.key === "reply_language"))
          this.replyLanguage = "";
        out = res.ok
          ? res.removed || res.tasksRemoved || res.everything
            ? `Forgot ${res.removed} matching memor${res.removed === 1 ? "y" : "ies"}${res.texts?.length ? ": " + res.texts.join(" | ") : ""}.`
            : "Nothing in memory matches that, so nothing was removed."
          : res.error || "Could not forget memory.";
      } else {
        const memCtx = this.memory.context();
        const res = this.memory.recall(args?.query || "");
        if (args?.query) {
          const items = [
            ...res.facts.map((f) => `- [${f.tag}] ${f.text}`),
            ...res.tasks.map(
              (t) => `- Task: ${t.goal}${t.summary ? " -> " + t.summary : ""}`,
            ),
          ];
          out = items.length
            ? `Matching memories:\n${items.join("\n")}`
            : // The words can differ from the language it was saved in.
              "No memory uses those words." +
              (memCtx ? " Everything saved:\n" + memCtx : "");
        } else {
          out = memCtx || "Memory is empty right now.";
        }
      }
    }
    return out;
  }
  // A stopped task stays in memory, so "continue" works later, even after a
  // restart.
  rememberUnfinished() {
    const { goal, actions, active } = this.task;
    if (!this.memory || !active || !actions.length || !substantial(goal))
      return;
    this.memory.recordTask(
      goal,
      "done so far: " +
        actions
          .slice(-4)
          // What was typed can be private. That it was typed is enough.
          .map((a) => a.summary.replace(/type\("(?:\\.|[^"\\])*"\)/g, "type"))
          .join("; "),
      "",
      true,
    );
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    // The model can save several facts at once, or save one while it works.
    const notes = calls.filter((c) => c.name === "memory");
    if (notes.length) {
      calls = calls.filter((c) => c.name !== "memory");
      const results = [];
      for (const c of notes) {
        if (!c.id || typeof c.id !== "string" || this.seen.has(c.id)) continue;
        this.seen.add(c.id);
        results.push({
          id: c.id,
          name: "memory",
          response: { output: this.useMemory(c.args) },
        });
      }
      if (calls.length || turn.pending) {
        // Other results carry the new screen and wake the model.
        if (results.length)
          for (const msg of this.wire.results(results, null, true))
            this.send(msg);
        if (!calls.length) return;
      } else {
        if (!results.length) return;
        const data = this.screen?.previous?.startsWith(jpeg)
          ? this.screen.previous.slice(jpeg.length)
          : "";
        const progress = this.task.active ? this.task.context() : "";
        if (progress) results.at(-1).response.output += "\n\n" + progress;
        turn.audio = [];
        turn.reply = "";
        turn.previewed = false;
        turn.toolTurn = this.direct;
        turn.rounds += 1;
        this.deadline(turn);
        for (const msg of this.wire.results(results, data)) this.send(msg);
        return;
      }
    }
    const single = !!(turn.builtin || turn.target);
    if ((single || turn.delegated) && turn.pending) return;
    if (turn.pending) return;
    if (turn.rounds + calls.length > MAX_ROUNDS) {
      // Close the turn gracefully without killing the live voice WebSocket.
      const limitResults = calls
        .filter((c) => typeof c.id === "string" && c.id)
        .map((c) => {
          this.seen.add(c.id);
          return {
            id: c.id,
            name: c.name || "desktop",
            response: {
              output:
                "Paused after 400 steps in this turn. Summarize progress briefly and ask the user if they want to continue.",
            },
          };
        });
      if (limitResults.length) {
        const data = this.screen?.previous?.startsWith(jpeg)
          ? this.screen.previous.slice(jpeg.length)
          : null;
        for (const msg of this.wire.results(limitResults, data, true))
          this.send(msg);
      }
      this.task.finish();
      this.turn = null;
      turn.controller.abort();
      clearTimeout(this.timer);
      this.done("Paused after 400 steps. Ask to continue.");
      this.renewIfIdle();
      return;
    }
    // A tool call means real work is starting or continuing. Drop spoken
    // preamble from this round, and stop any that already began playing.
    // An answer to something the user said mid-task plays to its end.
    // The rest of it can still arrive after the call, until this turn ends.
    turn.talking = turn.talking || (turn.answering && turn.voiced);
    if (turn.voiced && !turn.talking) this.stopAudio?.();
    turn.voiced = false;
    turn.answering = false;
    turn.audio = [];
    if (!turn.talking) turn.reply = "";
    turn.previewed = false;
    if (calls.length === 1 && calls[0].name === "delegate_focuscode") {
      if (turn.focusFailed) {
        const c = calls[0];
        this.seen.add(c.id);
        const data = this.screen?.previous?.startsWith(jpeg)
          ? this.screen.previous.slice(jpeg.length)
          : "";
        for (const msg of this.wire.results(
          [
            {
              id: c.id,
              name: c.name,
              response: {
                output:
                  "FocusCode already failed on this turn. Handle the remaining steps directly with desktop tools instead.",
              },
            },
          ],
          data,
        ))
          this.send(msg);
        return;
      }
      return this.delegate(turn, calls[0]);
    }
    const ids = new Set();
    let batches;
    try {
      batches = calls.map((c) => {
        if (
          c.name !== "desktop" ||
          typeof c.id !== "string" ||
          !c.id ||
          ids.has(c.id) ||
          this.seen.has(c.id)
        )
          throw Error("Invalid Gemini Live tool call.");
        ids.add(c.id);
        // Too far or too precise is still a clear wish to scroll.
        const steps = c.args?.steps;
        if (Array.isArray(steps))
          for (const step of steps)
            if (step?.action === "scroll" && Number.isFinite(step.dy))
              step.dy = Math.max(-3000, Math.min(3000, Math.round(step.dy)));
        return validate(steps);
      });
    } catch (err) {
      const msg = err?.message || "Invalid tool arguments";
      this.log?.("tool-validation-error", { msg, calls });
      if (
        // The model can correct any bad step. Only a broken call can't be
        // answered.
        ids.size === calls.length &&
        msg !== "Invalid Gemini Live tool call."
      ) {
        for (const id of ids) this.seen.add(id);
        turn.rounds += calls.length;
        const progress = this.task.active ? this.task.context() : "";
        const hint =
          msg === "Invalid region"
            ? " (ensure x >= 0, y >= 0, w > 0, h > 0, x + w <= 1000, y + h <= 1000)"
            : msg === "Invalid drag target"
              ? " (drag requires all four numbers: x, y, x2, y2 in 0..1000)"
              : "";
        const errResults = calls.map((c) => ({
          id: c.id,
          name: "desktop",
          response: {
            output:
              `Validation error (${msg}${hint}). No actions ran. Fix the step arguments and retry.` +
              (progress ? "\n\n" + progress : ""),
          },
        }));
        const data = this.screen.previous?.startsWith(jpeg)
          ? this.screen.previous.slice(jpeg.length)
          : "";
        for (const message of this.wire.results(errResults, data))
          this.send(message);
        if (progress) this.task.markSteeringDelivered();
        return;
      }
      throw err;
    }
    const title = cleanTitle(calls.findLast((c) => c.args?.title)?.args.title);
    // One name per task. The model tends to rename it after every step.
    if (title && !turn.titled) {
      turn.titled = true;
      this.setTitle?.(title);
    }
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    // During early start (user is still mid-sentence), hold irreversible
    // actions until the utterance ends so an unfinished phrase cannot send,
    // delete, purchase, or run a destructive command.
    if (
      this.userSpeaking &&
      // A lost end-of-speech event must not hold these actions forever.
      performance.now() - this.heardAt < 5000 &&
      batches.some((steps) => isPotentiallyIrreversible(steps))
    ) {
      for (const id of ids) this.seen.add(id);
      const data = this.screen.previous.startsWith(jpeg)
        ? this.screen.previous.slice(jpeg.length)
        : "";
      const progress = this.task.active ? this.task.context() : "";
      const holdMsg =
        "Held: the user is still speaking. Do NOT execute irreversible actions (send, delete, purchase, submit, or destructive commands) until they finish speaking and confirm. Safe reversible first steps may run now.";
      const heldResults = calls.map((c) => ({
        id: c.id,
        name: "desktop",
        response: {
          output: progress ? holdMsg + "\n\n" + progress : holdMsg,
        },
      }));
      this.log?.("early-start-held", { ids: [...ids] });
      turn.toolTurn = this.direct;
      this.deadline(turn);
      for (const message of this.wire.results(heldResults, data))
        this.send(message);
      return;
    }
    if (!this.task.active)
      this.task.start(turn.request || "Complete the user's request.");
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        if (first.action !== turn.builtin.action)
          throw Error("Action did not match the spoken command.");
        batches[0] = validate([turn.builtin]);
      } else if (
        !["label", "box", "circle", "line", "arrow", "draw", "widget"].includes(
          first.action,
        )
      ) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    // Live providers can retry an action with a new call ID before the
    // updated screen arrives. Don't apply an identical input twice.
    const repeat =
      batches.flat().some((s) => s.action !== "wait") &&
      isDeepStrictEqual(turn.previous, batches) &&
      // Scrolling on, or pressing a key again, is progress as long as the
      // screen keeps changing.
      !(
        turn.previousFrame !== this.screen.previous &&
        batches
          .flat()
          .every((s) => ["scroll", "press", "wait"].includes(s.action))
      );
    if (
      repeat &&
      !single &&
      this.direct &&
      this.focusPlan &&
      !turn.focusFailed &&
      calls.length === 1 &&
      turn.request?.trim()
    )
      return this.delegate(turn, calls[0]);
    if (repeat && turn.skipped) {
      this.task.finish();
      this.turn = null;
      clearTimeout(this.timer);
      this.done("Paused a repeated action. Ask to continue.");
      this.renewIfIdle();
      return;
    }
    turn.previous = batches;
    turn.previousFrame = this.screen.previous;
    turn.skipped = repeat;
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    try {
      for (const [i, steps] of batches.entries()) {
        const skip = repeat || (i > 0 && single);
        let input = steps;
        if (
          !skip &&
          turn.target &&
          turn.reading &&
          steps.length === 1 &&
          steps[0].action === "label"
        ) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        const output = skip
          ? "This action already ran. The duplicate was skipped. Stop and wait for a new request."
          : await this.act(input);
        if (this.turn !== turn) return;
        // Clear pending confirm highlight once a real click executes.
        if (
          !skip &&
          input.some((s) => s.action.includes("click")) &&
          this.confirmHighlighted
        ) {
          this.clearOverlay?.("confirm-target");
          this.clearOverlay?.("confirm-label");
          this.confirmHighlighted = false;
        }
        if (
          !skip &&
          input.some(
            (s) => s.id === "confirm-target" || s.id === "confirm-label",
          )
        ) {
          this.confirmHighlighted = true;
        }
        if (!skip) {
          // The model was asked to send this very click again to confirm it.
          if (
            String(output ?? "").includes(pendingClick) ||
            /send the same (?:click|steps) again/.test(output)
          )
            turn.previous = null;
          this.recordHistory?.(turn.request || "", input, output || "");
          this.task.record(input, output || "Executed");
        }
        results.push({
          id: calls[i].id,
          name: "desktop",
          response: { output: output || "Executed" },
        });
      }
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single) {
        this.task.reset();
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        this.turn = null;
        turn.controller.abort();
        clearTimeout(this.timer);
        this.done(turn.target ? "Marked · " + turn.target : "Done");
        this.renewIfIdle();
        return;
      }
      this.arm();
      const zoomImg = this.takeZoomImage?.() || null;
      // Refresh AX tree BEFORE capturing the next frame so Set-of-Marks tags
      // drawn onto the JPEG always match the #ids in [Desktop Context].
      const ctx = await this.readContext();
      if (this.turn !== turn) return;
      const data = await this.screen.update(this.direct);
      if (this.turn !== turn) return;
      if (ctx && results.length) {
        const lastRes = results.at(-1).response;
        if (!String(lastRes.output).includes("[Desktop Context]"))
          lastRes.output = lastRes.output + "\n\n" + ctx;
      }
      if (results.length) {
        const lastRes = results.at(-1).response;
        turn.failed = didFail(lastRes.output);
        lastRes.output = honest(lastRes.output);
      }
      const progressEntries = results.length
        ? this.task.undeliveredSteeringEntries()
        : [];
      const progress = results.length ? this.task.context() : "";
      if (progress) {
        const lastRes = results.at(-1).response;
        lastRes.output = lastRes.output + "\n\n" + progress;
      }
      turn.pending = null;
      this.deadline(turn);
      const extraImages = zoomImg ? [zoomImg] : [];
      for (const message of this.wire.results(
        results,
        data,
        false,
        extraImages,
      ))
        this.send(message);
      if (progressEntries.length) {
        this.task.markSteeringDelivered(progressEntries.map((e) => e.id));
        this.awaitAnswer(turn, progressEntries);
      }
    } catch (e) {
      if (this.turn === turn) throw e;
    }
  }
  barge() {
    this.stopAudio?.();
    this.speaking = false;
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = null;
    this.utterance = "";
    this.hearing = false;
    this.userSpeaking = false;
    this.deadlineHeld = false;
    if (this.paused || this.pausedState) {
      this.paused = false;
      this.pausedState = null;
      this.onResumeCancelled?.("new-request");
    }
    if (this.confirmHighlighted) {
      this.clearOverlay?.("confirm-target");
      this.clearOverlay?.("confirm-label");
      this.confirmHighlighted = false;
    }
    this.rememberUnfinished();
    this.task.reset();
    if (!this.turn) return;
    this.turn.audio = [];
    this.turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  async setPaused(paused, note = "") {
    if (paused) {
      if (this.closed || this.paused) return false;
      const goal = this.task?.goal || this.turn?.request || "";
      if (!goal && !this.turn) return false;
      const pending = this.turn?.pending ? [...this.turn.pending] : [];
      this.pausedState = {
        goal,
        request: this.turn?.request || goal,
        pending,
      };
      this.paused = true;
      this.deadlineHeld = false;
      this.stopAudio?.();
      this.speaking = false;
      clearTimeout(this.utteranceTimer);
      this.utteranceTimer = null;
      this.utterance = "";
      this.hearing = false;
      clearTimeout(this.timer);
      const stale = this.turn;
      this.turn = null;
      stale?.controller?.abort();
      this.cancel();
      return true;
    }
    const saved = this.pausedState;
    this.pausedState = null;
    this.paused = false;
    if (!saved || this.closed || this.turn) return false;
    const wasReady = !!this.ready;
    await this.connect();
    if (this.closed || this.turn) return false;
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      audio: [],
      voiced: false,
      request: saved.request || saved.goal || "",
      controller: new AbortController(),
    });
    const ctx = await this.readContext();
    if (this.closed || this.turn !== turn) return false;
    const data = await this.screen.update(this.direct);
    if (this.closed || this.turn !== turn) return false;
    const text = [
      note ||
        "[User took control and is now idle. Inspect this fresh screenshot and context, then continue the task from the current screen state. Never replay old coordinates.]",
      this.task.context(),
      ctx,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (wasReady && saved.pending?.length && this.direct) {
      const replies = saved.pending.map((id) => ({
        id,
        name: "desktop",
        response: { output: text },
      }));
      for (const message of this.wire.results(replies, data))
        this.send(message);
    } else {
      for (const message of this.wire.text(text, data)) this.send(message);
    }
    this.task.markSteeringDelivered();
    this.arm();
    this.prepare?.();
    this.status("Working…");
    this.deadline(turn);
    return true;
  }
  interrupt() {
    this.stopAudio?.();
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = null;
    this.utterance = "";
    this.hearing = false;
    this.userSpeaking = false;
    this.deadlineHeld = false;
    this.paused = false;
    this.pausedState = null;
    if (this.confirmHighlighted) {
      this.clearOverlay?.("confirm-target");
      this.clearOverlay?.("confirm-label");
      this.confirmHighlighted = false;
    }
    this.task.reset();
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      this.turn = null;
      this.speaking = false;
      this.handle = null;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  disconnect() {
    clearTimeout(this.timeout);
    clearTimeout(this.timer);
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  close() {
    this.stopAudio?.();
    clearTimeout(this.utteranceTimer);
    this.utteranceTimer = null;
    this.utterance = "";
    this.hearing = false;
    this.userSpeaking = false;
    this.deadlineHeld = false;
    this.paused = false;
    this.pausedState = null;
    if (this.confirmHighlighted) {
      this.clearOverlay?.("confirm-target");
      this.clearOverlay?.("confirm-label");
      this.confirmHighlighted = false;
    }
    this.task.reset();
    this.turn?.controller.abort();
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  fail(message) {
    if (this.closed) return;
    this.rememberUnfinished();
    this.close();
    this.error(message);
  }
}
module.exports = { Gemini, ScreenStream };
