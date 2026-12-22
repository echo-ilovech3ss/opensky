const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Gemini, ScreenStream } = require("../app/gemini");
const {
  google,
  normalizeModelSpeed,
  resolveThinkingLevel,
} = require("../app/gemini-wire");
const { TaskLedger, isPotentiallyIrreversible } = require("../app/task");
const { defaults } = require("../app/providers");
const {
  runReactionBench,
  formatReport,
} = require("../scripts/visual-reaction-bench");

const jpeg = "data:image/jpeg;base64,";
const frameA = jpeg + "Ymx1ZQ==";
const frameB = jpeg + "cmVk";
const frameC = jpeg + "Z3JlZW4=";

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.headers = options.headers;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
    this.emit("close", 1000);
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(bot) {
  await tick();
  await tick();
  if (bot.screen?.reading) await bot.screen.reading;
  await tick();
}

function setup(t, options = {}) {
  const state = {
    actions: [],
    answers: [],
    errors: [],
    status: [],
    logs: [],
    cancelled: 0,
    stopped: 0,
  };
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "test",
      frame: async () => frameA,
      arm() {},
      cancel() {
        state.cancelled++;
      },
      status: (s) => state.status.push(s),
      done: (s) => state.answers.push(s),
      error: (s) => state.errors.push(s),
      log: (k, d) => state.logs.push({ k, d }),
      speak() {},
      stopAudio() {
        state.stopped++;
      },
      act: async (steps) => {
        state.actions.push(steps);
        return "Executed";
      },
      ...options,
    },
    Socket,
  );
  t.after(() => bot.close());
  return { bot, state };
}

async function start(bot) {
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;
  return ws;
}

const desktopCall = (id, steps) => ({ id, name: "desktop", args: { steps } });
const toolOut = (ws) =>
  ws.sent.filter((m) => m.toolResponse).at(-1).toolResponse.functionResponses;

test("ScreenStream polls locally faster than 1 FPS while enforcing the send cap", async (t) => {
  let current = frameA;
  const sent = [];
  const sentAt = [];
  const stream = new ScreenStream(
    async () => current,
    (data) => {
      sent.push(data);
      sentAt.push(performance.now());
    },
    (e) => assert.fail(e),
    { frameInterval: 200, pollInterval: 30 },
  );
  t.after(() => stream.close());

  stream.continuous = true;
  await stream.update();
  assert.deepEqual(sent, ["Ymx1ZQ=="]);

  // Wait past cooldown with unchanged frame so idle polling takes over.
  await delay(260);
  assert.equal(sent.length, 1);

  // Screen changes right after; fast local poll should catch & send well before 200ms.
  const changedAt = performance.now();
  current = frameB;
  await delay(90);
  assert.deepEqual(sent, ["Ymx1ZQ==", "cmVk"]);
  assert(sentAt[1] - sentAt[0] >= 180, "must respect frameInterval cap");
  assert(sentAt[1] - changedAt < 120, "idle poll should detect change fast");
});

test("ScreenStream inline post-action frame wakes background sleep and never pairs pre-action frame", async (t) => {
  let current = frameA;
  const sent = [];
  const stream = new ScreenStream(
    async () => current,
    (data) => sent.push(data),
    (e) => assert.fail(e),
    { frameInterval: 900, pollInterval: 200 },
  );
  t.after(() => stream.close());

  await stream.update();
  assert.equal(sent.length, 1);

  // Background capture sees frameB and enters the 900ms cooldown sleep.
  current = frameB;
  const bg = stream.update(false);
  await delay(30);

  // Action completes and produces frameC. Inline capture must wake the sleep
  // immediately instead of waiting 870ms, skip sending stale frameB, and return frameC.
  current = frameC;
  const t0 = performance.now();
  const inlineData = await stream.update(true);
  const elapsed = performance.now() - t0;
  await bg;

  assert.equal(inlineData, "Z3JlZW4=");
  assert.deepEqual(sent, ["Ymx1ZQ=="], "stale pre-action frameB must not send");
  assert(elapsed < 250, `inline capture waited too long: ${elapsed}ms`);
});

test("modelSpeed maps fastest to MINIMAL and explicit thinkingLevel always wins", async (t) => {
  assert.equal(normalizeModelSpeed("fastest"), "fastest");
  assert.equal(normalizeModelSpeed("FASTEST"), "fastest");
  assert.equal(normalizeModelSpeed("default"), "default");
  assert.equal(normalizeModelSpeed("unknown"), "default");

  assert.equal(
    resolveThinkingLevel("gemini-4-live", { modelSpeed: "default" }),
    "",
  );
  assert.equal(
    resolveThinkingLevel("gemini-4-live", { modelSpeed: "fastest" }),
    "MINIMAL",
  );
  assert.equal(
    resolveThinkingLevel("gemini-4-live", {
      modelSpeed: "fastest",
      thinkingLevel: "HIGH",
    }),
    "HIGH",
  );
  assert.equal(
    resolveThinkingLevel("gemini-3.8-live", { modelSpeed: "fastest" }),
    "",
  );

  // Via Gemini constructor wiring
  const { bot } = setup(t, { modelSpeed: "fastest" });
  const ws = await start(bot);
  assert.deepEqual(ws.sent[0].setup.generationConfig.thinkingConfig, {
    thinkingLevel: "MINIMAL",
  });

  const { bot: overrideBot } = setup(t, {
    modelSpeed: "fastest",
    thinkingLevel: "MEDIUM",
  });
  const wsOverride = await start(overrideBot);
  assert.deepEqual(wsOverride.sent[0].setup.generationConfig.thinkingConfig, {
    thinkingLevel: "MEDIUM",
  });
});

test("google wire omits FunctionResponse.scheduling when extended thinking is active", () => {
  const fast = google("k", "gemini-4-live", "", false, false, {
    modelSpeed: "fastest",
  });
  const fastOut = fast.results(
    [{ id: "1", name: "desktop", response: { output: "ok" } }],
    null,
    true,
  );
  assert.equal(
    fastOut[0].toolResponse.functionResponses[0].scheduling,
    "SILENT",
  );

  for (const level of ["LOW", "MEDIUM", "HIGH"]) {
    const ext = google("k", "gemini-4-live", "", false, false, {
      thinkingLevel: level,
    });
    const out = ext.results(
      [{ id: "1", name: "desktop", response: { output: "ok" } }],
      null,
      true,
    );
    assert.equal(
      "scheduling" in out[0].toolResponse.functionResponses[0],
      false,
      `scheduling must be omitted for ${level}`,
    );
  }
});

test("early start executes safe step while user is still speaking and steers same task", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  assert.match(
    ws.sent[0].setup.systemInstruction.parts[0].text,
    /Early start:[\s\S]*NEVER start an irreversible action/,
  );
  bot.audio(Buffer.alloc(640));
  await tick();

  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "Open the browser" } },
  });
  assert.equal(bot.userSpeaking, true);

  // Safe first step runs immediately during speech.
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("step1", [{ action: "click", match: "Browser" }]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);
  assert.equal(bot.task.active, true);
  ws.message({ serverContent: { turnComplete: true } });

  // Rest of the sentence steers the same task instead of restarting it.
  ws.message({
    serverContent: { inputTranscription: { text: "and search for OpenSky" } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  await settle(bot);
  assert.equal(bot.userSpeaking, false);
  assert.equal(state.actions.length, 1, "must not repeat step 1");
  const steered = ws.sent.at(-1).clientContent.turns[0].parts[1].text;
  assert.match(steered, /and search for OpenSky/);
  assert.match(steered, /User spoke while you were working/);
});

test("early start holds irreversible actions while user is still speaking", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();

  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "Delete the draft" } },
  });
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("del1", [{ action: "click", match: "Delete draft" }]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 0);
  assert.match(
    toolOut(ws)[0].response.output,
    /Held: the user is still speaking/,
  );

  // User corrects themselves mid-sentence: "no wait".
  ws.message({
    serverContent: { inputTranscription: { text: "no wait" } },
  });
  await settle(bot);
  assert.equal(state.actions.length, 0);

  // Unit check for isPotentiallyIrreversible
  assert.equal(
    isPotentiallyIrreversible([{ action: "click", match: "Send message" }]),
    true,
  );
  assert.equal(
    isPotentiallyIrreversible([{ action: "click", match: "Purchase now" }]),
    true,
  );
  assert.equal(
    isPotentiallyIrreversible([{ action: "terminal", text: "rm -rf build" }]),
    true,
  );
  assert.equal(
    isPotentiallyIrreversible([{ action: "click", match: "Inbox tab" }]),
    false,
  );
  assert.equal(
    isPotentiallyIrreversible([{ action: "terminal", text: "git status" }]),
    false,
  );
  for (const step of [
    { action: "terminal", text: "Remove-Item build -Recurse" },
    { action: "terminal", text: "git push" },
    { action: "press", text: "enter" },
    { action: "press", text: "ctrl+enter" },
  ])
    assert.equal(isPotentiallyIrreversible([step]), true, step.text);
  assert.equal(
    isPotentiallyIrreversible([{ action: "scroll", dy: 300 }]),
    false,
  );
});

test("proactiveVideo screen changes and silence alone never start actions", async (t) => {
  const { bot, state } = setup(t, { proactiveVideo: true });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();

  // Model attempts to call a tool with no user turn (screen change / silence only).
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("ghost", [{ action: "click", x: 10, y: 20 }]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 0);
  assert(!bot.turn);
});

test("mid-flight steering arriving during async deliverSteering is not lost", async (t) => {
  const slowFrame = deferred();
  let calls = 0;
  const { bot, state } = setup(t, {
    frame: async () => {
      calls++;
      // 1 is the request, 2 follows the click, 3 goes with the first steer.
      if (calls === 3) return slowFrame.promise;
      return frameA;
    },
  });
  const ws = await start(bot);
  await bot.ask("Open settings");
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 10, y: 20 }])],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });

  // First typed steer pauses inside screen.update(true).
  assert.equal(bot.steer("switch to display tab"), true);
  await tick();
  // Second typed steer arrives BEFORE first delivery resolves.
  assert.equal(bot.steer("set brightness to 80"), true);
  slowFrame.resolve(frameB);
  await settle(bot);
  await settle(bot);

  const steerMsgs = ws.sent
    .filter((m) => m.clientContent?.turns?.[0]?.parts?.[1]?.text)
    .map((m) => m.clientContent.turns[0].parts[1].text);
  assert(steerMsgs.some((t) => t.includes("switch to display tab")));
  assert(steerMsgs.some((t) => t.includes("set brightness to 80")));
  assert.deepEqual(bot.task.undeliveredSteering(), []);
  assert.equal(state.errors.length, 0);
});

test("buffered voice steering is preserved across brief ACTIVITY_START pauses", async (t) => {
  const { bot } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();
  await bot.ask("Open settings");
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 10, y: 20 }])],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });

  ws.message({
    serverContent: { inputTranscription: { text: "also check sound" } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "and mic volume" } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  await settle(bot);

  const combined = ws.sent
    .filter((m) => m.clientContent?.turns?.[0]?.parts?.[1]?.text)
    .map((m) => m.clientContent.turns[0].parts[1].text)
    .join("\n");
  assert.match(combined, /also check sound/);
  assert.match(combined, /and mic volume/);
});

test("switching between text and voice works in one session and stop cancels queued steps", async (t) => {
  const firstAction = deferred();
  const { bot, state } = setup(t, {
    cancel() {
      state.cancelled++;
      firstAction.reject(Error("Cancelled"));
    },
    act: async (steps) => {
      state.actions.push(steps);
      if (state.actions.length === 1) return firstAction.promise;
      return "Executed";
    },
  });
  const ws = await start(bot);

  // Start by text, then turn on voice mid-session and steer by voice.
  await bot.ask("Open notepad");
  assert.equal(bot.streaming, undefined);
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("q1", [{ action: "click", match: "Notepad" }]),
        desktopCall("q2", [{ action: "type", text: "queued" }]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);

  bot.audio(Buffer.alloc(640));
  assert.equal(bot.streaming, true);
  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "stop" } },
  });
  await settle(bot);
  assert.equal(state.cancelled, 1);
  assert.equal(state.actions.length, 1, "queued call q2 must never run");
  assert.equal(bot.turn, null);

  // Resume with a typed command right after voice stop.
  await bot.ask("Open calculator");
  assert.equal(bot.turn.request, "Open calculator");
});

test("TaskLedger marks only targeted steering IDs delivered", () => {
  const ledger = new TaskLedger();
  ledger.start("Test");
  ledger.steer("first");
  const snap = ledger.undeliveredSteeringEntries();
  ledger.steer("second");
  ledger.markSteeringDelivered(snap.map((e) => e.id));
  assert.deepEqual(ledger.undeliveredSteering(), ["second"]);
});

test("visual reaction benchmark reports every run including failures in mock mode", async () => {
  const behaviors = {
    1: "ok",
    2: "timeout",
    3: "error",
    4: "no_click",
    5: "ok",
  };
  const report = await runReactionBench({
    mock: true,
    runs: 5,
    timeoutMs: 120,
    mockReactDelayMs: 10,
    mockBehavior: (run) => behaviors[run],
  });
  assert.equal(report.mode, "mock");
  assert.equal(report.results.length, 5);
  assert.equal(report.results[0].status, "ok");
  assert(report.results[0].reactionMs >= 0);
  assert.equal(report.results[1].status, "timeout");
  assert.equal(report.results[2].status, "error");
  assert.equal(report.results[3].status, "no_click");
  assert.equal(report.results[4].status, "ok");
  assert.equal(report.summary.totalRuns, 5);
  assert.equal(report.summary.succeeded, 2);
  assert.equal(report.summary.failed, 3);
  assert(report.summary.medianMs != null);

  const text = formatReport(report);
  assert.match(text, /Run 1: OK/);
  assert.match(text, /Run 2: TIMEOUT/);
  assert.match(text, /Run 3: ERROR/);
  assert.match(text, /Run 4: NO_CLICK/);
  assert.match(text, /Run 5: OK/);
  assert.match(text, /2\/5 succeeded/);
});
