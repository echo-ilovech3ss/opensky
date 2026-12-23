const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Gemini } = require("../app/gemini");
const { TaskLedger, isStopCommand } = require("../app/task");
const { defaults } = require("../app/providers");

const image = "data:image/jpeg;base64,";
const blue = image + "Ymx1ZQ==";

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

function setup(t, provider = "gemini", options = {}) {
  const state = {
    actions: [],
    answers: [],
    errors: [],
    status: [],
    previews: [],
    spoken: [],
    stopped: 0,
    cancelled: 0,
  };
  const bot = new Gemini(
    provider === "gemini" ? "google-test" : "sk-or-test",
    {
      provider,
      model: defaults[provider],
      preferences: "test preferences",
      frame: async () => blue,
      arm() {},
      cancel() {
        state.cancelled++;
      },
      status: (s) => state.status.push(s),
      done: (s) => state.answers.push(s),
      preview: (s) => state.previews.push(s),
      error: (s) => state.errors.push(s),
      speak: (chunks) => state.spoken.push(...chunks),
      stopAudio: () => state.stopped++,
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
  if (!bot.direct) ws.message({ type: "session.created" });
  assert.equal(ws.sent.length, 1);
  ws.message(bot.direct ? { setupComplete: {} } : { type: "session.updated" });
  await ready;
  return ws;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(bot) {
  await tick();
  await tick();
  if (bot.screen?.reading) await bot.screen.reading;
  await tick();
}
const desktopCall = (id, steps) => ({
  id,
  name: "desktop",
  args: { steps },
});
const toolOut = (ws) =>
  ws.sent.filter((m) => m.toolResponse).at(-1).toolResponse.functionResponses;

test("Gemini batches multiple steps and carries Task Progress across rounds", async (t) => {
  const { bot, state } = setup(t, "gemini", {
    context: async () => "[Desktop Context]\nURL: https://example.com",
  });
  const ws = await start(bot);
  assert.match(
    ws.sent[0].setup.systemInstruction.parts[0].text,
    /Task rules:[\s\S]*Batch predictable steps[\s\S]*Stay silent while you work[\s\S]*\[Task Progress\]/,
  );
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("a", [
          { action: "click", x: 100, y: 200 },
          { action: "type", text: "hello" },
        ]),
        desktopCall("b", [
          { action: "press", text: "enter" },
          { action: "scroll", dy: 500 },
        ]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 2);
  assert.deepEqual(state.actions[0], [
    { action: "click", x: 100, y: 200 },
    { action: "type", text: "hello" },
  ]);
  assert.deepEqual(state.actions[1], [
    { action: "press", text: "enter" },
    { action: "scroll", dy: 500 },
  ]);
  const results = toolOut(ws);
  assert.equal(results.length, 2);
  assert.equal(results[0].id, "a");
  assert.equal(results[0].response.output, "Executed");
  const firstOutput = results[1].response.output;
  assert.match(firstOutput, /\[Desktop Context\]/);
  assert.match(firstOutput, /\[Task Progress\]/);
  assert.match(firstOutput, /Goal: Find the settings button/);
  assert.match(firstOutput, /click\(100,200\)/);
  assert.match(firstOutput, /type\("hello"\)/);
  assert.match(firstOutput, /press\("enter"\)/);
  assert.match(firstOutput, /scroll\(500\)/);
  assert.match(firstOutput, /Status: IN PROGRESS/);
  ws.message({ serverContent: { turnComplete: true } });

  ws.message({
    toolCall: {
      functionCalls: [desktopCall("c", [{ action: "press", text: "escape" }])],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 3);
  const nextOutput = toolOut(ws)[0].response.output;
  assert.match(nextOutput, /\[Task Progress\]/);
  assert.match(nextOutput, /click\(100,200\)/);
  assert.match(nextOutput, /press\("escape"\)/);
  ws.message({ serverContent: { turnComplete: true } });
  ws.message({
    serverContent: {
      outputTranscription: { text: "Turned on dark mode." },
      turnComplete: true,
    },
  });
  assert.deepEqual(state.answers, ["Turned on dark mode."]);
  assert.equal(state.cancelled, 0);
});

test("Gemini holds speech during a task, drops interim audio, and plays only the final answer", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  await bot.ask("Find the settings button and turn on dark mode");
  const pcm = (label) => Buffer.from(label).toString("base64");

  ws.message({
    serverContent: {
      modelTurn: {
        parts: [
          {
            inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm("pre") },
          },
        ],
      },
      outputTranscription: { text: "Let me find it." },
    },
  });
  assert.equal(state.spoken.length, 1);
  assert.equal(state.spoken[0].data, pcm("pre"));

  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 120, y: 80 }])],
    },
  });
  await settle(bot);
  assert.equal(state.stopped, 1);
  assert.equal(state.spoken.length, 1);
  ws.message({ serverContent: { turnComplete: true } });

  const statusBefore = state.status.length;
  const previewsBefore = state.previews.length;
  ws.message({
    serverContent: {
      modelTurn: {
        parts: [
          {
            inlineData: {
              mimeType: "audio/pcm;rate=24000",
              data: pcm("interim"),
            },
          },
        ],
      },
      outputTranscription: { text: "Clicking next." },
    },
  });
  assert.equal(state.spoken.length, 1);
  assert.equal(state.status.length, statusBefore + 0);
  assert.equal(state.previews.length, previewsBefore);

  ws.message({
    toolCall: {
      functionCalls: [desktopCall("b", [{ action: "press", text: "enter" }])],
    },
  });
  await settle(bot);
  assert.equal(state.spoken.length, 1);
  assert.equal(state.stopped, 1);
  ws.message({ serverContent: { turnComplete: true } });

  ws.message({
    serverContent: {
      modelTurn: {
        parts: [
          {
            inlineData: {
              mimeType: "audio/pcm;rate=24000",
              data: pcm("final1"),
            },
          },
          {
            inlineData: {
              mimeType: "audio/pcm;rate=24000",
              data: pcm("final2"),
            },
          },
        ],
      },
      outputTranscription: { text: "Dark mode is on." },
      turnComplete: true,
    },
  });
  assert.deepEqual(
    state.spoken.map((s) => s.data),
    [pcm("pre"), pcm("final1"), pcm("final2")],
  );
  assert(!state.spoken.some((s) => s.data === pcm("interim")));
  assert.deepEqual(state.answers, ["Dark mode is on."]);
  assert(!state.status.includes("Clicking next."));
  assert(!state.status.includes("Dark mode is on."));
  assert.deepEqual(state.previews, ["Let me find it."]);
  assert.deepEqual(state.errors, []);
});

test("voice input during a pending action steers the same task without cancelling it", async (t) => {
  const job = deferred();
  const { bot, state } = setup(t, "gemini", {
    context: async () => "[Desktop Context]\nURL: https://example.com",
    act: async (steps) => {
      state.actions.push(steps);
      return job.promise;
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 300, y: 400 }])],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);

  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "also make" } },
  });
  ws.message({
    serverContent: { inputTranscription: { text: "it bigger" } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  assert.equal(state.cancelled, 0);
  assert.deepEqual(bot.task.undeliveredSteering(), ["also make it bigger"]);

  job.resolve("Clicked Settings");
  await settle(bot);
  const output = toolOut(ws)[0].response.output;
  assert.match(output, /Clicked Settings/);
  assert.match(output, /\[Task Progress\]/);
  assert.match(output, /also make it bigger/);
  assert.match(output, /click\(300,400\)/);
  assert.deepEqual(bot.task.undeliveredSteering(), []);
  assert.equal(state.cancelled, 0);
  assert.deepEqual(state.answers, []);

  ws.message({ serverContent: { turnComplete: true } });
  ws.message({
    serverContent: {
      outputTranscription: { text: "Opened Settings and made it bigger." },
      turnComplete: true,
    },
  });
  assert.deepEqual(state.answers, ["Opened Settings and made it bigger."]);
  assert.deepEqual(state.errors, []);
});

test("steering without a pending tool call is sent immediately as client content", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 120, y: 80 }])],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });
  const before = ws.sent.length;

  assert.equal(bot.steer("click the gear icon instead"), true);
  await settle(bot);
  assert.equal(ws.sent.length, before + 1);
  const sent = ws.sent.at(-1).clientContent.turns[0].parts;
  assert.equal(sent[0].inlineData.mimeType, "image/jpeg");
  assert.equal(sent[0].inlineData.data, "Ymx1ZQ==");
  assert.match(sent[1].text, /click the gear icon instead/);
  assert.match(sent[1].text, /User spoke while you were working/);
  assert.deepEqual(bot.task.undeliveredSteering(), []);

  ws.message({
    toolCall: {
      functionCalls: [desktopCall("b", [{ action: "click", x: 500, y: 60 }])],
    },
  });
  await settle(bot);
  const output = toolOut(ws)[0].response.output;
  assert.match(output, /click the gear icon instead/);
  assert.match(output, /click\(120,80\)/);
  assert.match(output, /click\(500,60\)/);
  assert.equal(state.cancelled, 0);
  assert.deepEqual(state.errors, []);
});

test("a spoken stop instantly cancels a batch without waiting for speech end", async (t) => {
  const job = deferred();
  const { bot, state } = setup(t, "gemini", {
    cancel() {
      state.cancelled++;
      job.reject(Error("Cancelled"));
    },
    act: async (steps) => {
      state.actions.push(steps);
      return job.promise;
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("a", [{ action: "click", x: 300, y: 400 }]),
        desktopCall("b", [{ action: "type", text: "must not run" }]),
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);
  const turn = bot.turn;

  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  const stopped = state.stopped;
  ws.message({ serverContent: { inputTranscription: { text: "Stop." } } });
  assert.equal(state.cancelled, 1);
  assert.equal(state.stopped, stopped + 1);
  assert.equal(turn.controller.signal.aborted, true);
  assert.equal(bot.turn, null);
  assert.equal(bot.utteranceTimer, null);
  assert.deepEqual(state.answers, ["Listening…"]);
  assert.equal(bot.task.active, false);
  const sentAtStop = ws.sent.length;

  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("late", [{ action: "press", text: "enter" }]),
      ],
    },
  });
  ws.message({ serverContent: { turnComplete: true } });
  await settle(bot);
  assert.equal(bot.turn, null);
  assert.equal(state.actions.length, 1);
  assert.equal(ws.sent.length, sentAtStop);
  assert(!ws.sent.some((m) => m.toolResponse));
  assert.deepEqual(state.answers, ["Listening…"]);
  assert.deepEqual(state.errors, []);
});

test("a spoken stop during pre-tool thinking cancels before tools or speech can run", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await settle(bot);
  await bot.ask("Find the settings button and turn on dark mode");
  const turn = bot.turn;
  assert.equal(bot.working(turn), false);
  ws.message({
    serverContent: {
      inputTranscription: { text: "Please stop." },
      modelTurn: {
        parts: [
          { inlineData: { mimeType: "audio/pcm;rate=24000", data: "YQ==" } },
        ],
      },
    },
  });
  assert.equal(state.cancelled, 1);
  assert.equal(turn.controller.signal.aborted, true);
  assert.equal(bot.turn, null);
  assert.equal(turn.request, "Find the settings button and turn on dark mode");
  assert.equal(state.spoken.length, 0);
  assert.deepEqual(state.answers, ["Listening…"]);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("late", [{ action: "click", x: 1, y: 2 }])],
    },
  });
  await settle(bot);
  assert.equal(bot.turn, null);
  assert.equal(state.actions.length, 0);
  assert.deepEqual(state.errors, []);
});

test("a stop-only voice request stays idle through late events and accepts a new request", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await settle(bot);
  ws.message({ serverContent: { inputTranscription: { text: "Stop." } } });
  assert.equal(bot.turn, null);
  assert.equal(state.cancelled, 1);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("late", [{ action: "click", x: 1, y: 2 }])],
    },
  });
  assert.equal(state.actions.length, 0);
  assert.equal(bot.turn, null);
  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "Open the menu" } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("next", [{ action: "click", x: 10, y: 20 }])],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);
  assert.equal(bot.turn.request, "Open the menu");
  assert.deepEqual(state.errors, []);
});

test("a stop phrase split across transcripts cancels pre-tool thinking", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await settle(bot);
  await bot.ask("Find the settings button");
  ws.message({ serverContent: { inputTranscription: { text: "hold" } } });
  assert.equal(state.cancelled, 0);
  ws.message({ serverContent: { inputTranscription: { text: "on" } } });
  assert.equal(state.cancelled, 1);
  assert.equal(bot.turn, null);
  assert.deepEqual(state.answers, ["Listening…"]);
});

test("a typed stop-only request never sends a model request", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  const before = ws.sent.length;
  await bot.ask("stop");
  assert.equal(bot.turn, null);
  assert.equal(state.cancelled, 1);
  assert.equal(ws.sent.length, before);
  assert.deepEqual(state.answers, ["Listening…"]);
});

test("typed steer is accepted only during desktop work and stop cancels", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  assert.equal(bot.steer("scroll down"), false);
  await bot.ask("Find the settings button and turn on dark mode");
  assert.equal(bot.steer("scroll down"), false);

  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 120, y: 80 }])],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });

  assert.equal(bot.steer("scroll down"), true);
  await settle(bot);
  const sent = ws.sent.at(-1).clientContent.turns[0].parts;
  assert.match(sent[1].text, /scroll down/);
  assert.equal(state.cancelled, 0);

  assert.equal(bot.steer("stop"), true);
  assert.equal(state.cancelled, 1);
  assert(bot.task.active === false);
  assert.equal(bot.steer("scroll back up"), false);
  assert.deepEqual(state.errors, []);
});

test("steering captured as a turn finishes is delivered before closing it", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await tick();
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    toolCall: {
      functionCalls: [desktopCall("a", [{ action: "click", x: 120, y: 80 }])],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });

  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  ws.message({
    serverContent: { inputTranscription: { text: "check the menu too" } },
  });
  ws.message({ serverContent: { turnComplete: true } });
  await settle(bot);
  assert.deepEqual(state.answers, []);
  const sent = ws.sent.at(-1).clientContent.turns[0].parts;
  assert.match(sent[1].text, /check the menu too/);
  assert.deepEqual(bot.task.undeliveredSteering(), []);

  ws.message({
    serverContent: {
      outputTranscription: { text: "Checked the menu." },
      turnComplete: true,
    },
  });
  assert.deepEqual(state.answers, ["Checked the menu."]);
  assert.equal(state.cancelled, 0);
  assert.deepEqual(state.errors, []);
});

test("OpenRouter transcription completion steers a pending action", async (t) => {
  const job = deferred();
  const { bot, state } = setup(t, "routerlive", {
    act: async (steps) => {
      state.actions.push(steps);
      return job.promise;
    },
  });
  const ws = await start(bot);
  assert.match(ws.sent[0].session.instructions, /Task rules:/);
  bot.audio(Buffer.alloc(960));
  await tick();
  await bot.ask("Find the settings button and turn on dark mode");
  ws.message({
    type: "response.done",
    response: {
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          status: "completed",
          call_id: "a",
          arguments: JSON.stringify({
            steps: [{ action: "click", x: 300, y: 400 }],
          }),
        },
      ],
    },
  });
  await settle(bot);
  assert.equal(state.actions.length, 1);

  ws.message({ type: "input_audio_buffer.speech_started" });
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "actually open the menu",
  });
  assert.equal(state.cancelled, 0);
  assert.deepEqual(bot.task.undeliveredSteering(), ["actually open the menu"]);

  job.resolve("Clicked Settings");
  await settle(bot);
  const outputs = ws.sent.filter(
    (m) => m.item?.type === "function_call_output",
  );
  assert.match(outputs.at(-1).item.output, /\[Task Progress\]/);
  assert.match(outputs.at(-1).item.output, /actually open the menu/);
  assert.match(outputs.at(-1).item.output, /click\(300,400\)/);
  assert.equal(state.cancelled, 0);

  ws.message({
    type: "response.output_audio_transcript.delta",
    delta: "Opened the menu.",
  });
  ws.message({
    type: "response.done",
    response: { status: "completed", output: [] },
  });
  assert.deepEqual(state.answers, ["Opened the menu."]);
  assert.deepEqual(state.errors, []);
});

test("TaskLedger keeps progress notes and trims old entries", () => {
  const task = new TaskLedger({ maxActions: 3, maxSteering: 2 });
  assert.equal(task.active, false);
  assert.equal(task.context(), "");
  task.start("Do the thing");
  assert.equal(task.active, true);
  for (let i = 1; i <= 4; i++)
    task.record([{ action: "click", x: i, y: i + 10 }], "ok" + i);
  const text = task.context();
  assert.match(text, /Goal: Do the thing/);
  assert.doesNotMatch(text, /click\(1,11\)/);
  assert.match(text, /click\(2,12\)/);
  assert.match(text, /click\(4,14\)/);
  assert.match(text, /Status: IN PROGRESS/);
  assert(task.steer("first"));
  assert(!task.steer("first"));
  assert(task.steer("second"));
  assert(task.steer("third"));
  assert.deepEqual(task.undeliveredSteering(), ["second", "third"]);
  task.markSteeringDelivered();
  assert.deepEqual(task.undeliveredSteering(), []);
  task.finish();
  assert.equal(task.active, false);
  assert.equal(task.context(), "");
  task.reset();
  assert.deepEqual(task.undeliveredSteering(), []);
});

test("stop phrases are recognized without catching similar requests", () => {
  for (const phrase of [
    "stop",
    "Stop.",
    "stop it",
    "please stop now",
    "ok stop",
    "stop scrolling",
    "cancel that",
    "never mind",
    "nevermind",
    "that's enough",
    "halt",
    "pause",
  ])
    assert.equal(isStopCommand(phrase), true, phrase);
  for (const phrase of [
    "stop the timer",
    "don't stop",
    "stop at the red light",
    "wait for the page to load",
    "enough space",
    "pause the video",
    "continue",
    "scroll down",
  ])
    assert.equal(isStopCommand(phrase), false, phrase);
});

const handoff = { id: "handoff", name: "delegate_focuscode", args: {} };
test("Gemini delegates a goal, observes a new frame and reports the verified result", async (t) => {
  const observations = [];
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async (input) => {
      observations.push(input);
      return observations.length === 1
        ? {
            steps: [
              { action: "press", text: "primary+l" },
              { action: "type", text: "chapter 5 explanation" },
              { action: "press", text: "enter" },
            ],
          }
        : { done: "Results visible" };
    },
  });
  const ws = await start(bot);
  assert.ok(
    ws.sent[0].setup.tools[0].functionDeclarations.some(
      (d) => d.name === handoff.name,
    ),
  );
  await bot.ask("Search the web for chapter 5 explanation");
  await bot.execute(bot.turn, [handoff]);
  assert.equal(observations.length, 2);
  assert.equal(
    observations[0].goal,
    "Search the web for chapter 5 explanation",
  );
  assert.equal(observations[0].frame, "Ymx1ZQ==");
  assert.match(observations[1].progress, /primary\+l/);
  assert.equal(state.actions.length, 1);
  assert.equal(toolOut(ws)[0].name, handoff.name);
  assert.match(toolOut(ws)[0].response.output, /Results visible/);
});
test("Spoken stop cancels FocusCode and discards late plans", async (t) => {
  const pending = deferred();
  let signal;
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async (input) => {
      signal = input.signal;
      return pending.promise;
    },
  });
  await start(bot);
  await bot.ask("find a recipe");
  const run = bot.execute(bot.turn, [handoff]);
  await settle(bot);
  assert.equal(bot.stopIfRequested("stop"), true);
  assert.equal(signal.aborted, true);
  pending.resolve({ steps: [{ action: "click", x: 20, y: 30 }] });
  await run;
  assert.equal(state.actions.length, 0);
});
test("Identical Gemini retry delegates without repeating the click", async (t) => {
  const steps = [{ action: "click", x: 20, y: 30 }];
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async () => ({ steps }),
  });
  const ws = await start(bot);
  await bot.ask("find a recipe");
  await bot.execute(bot.turn, [desktopCall("first", steps)]);
  await bot.execute(bot.turn, [desktopCall("second", steps)]);
  assert.equal(state.actions.length, 1);
  assert.match(toolOut(ws)[0].response.output, /avoid repeating/);
});
test("Failed FocusCode request keeps the voice session and reports the timeout", async (t) => {
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async () => {
      throw Error("FocusCode timed out");
    },
  });
  const ws = await start(bot);
  await bot.ask("find a recipe");
  await bot.execute(bot.turn, [handoff]);
  assert.equal(state.actions.length, 0);
  assert.match(toolOut(ws)[0].response.output, /timed out/);
  assert.equal(bot.turn.pending, null);
});
test("FocusCode accepts completed structured results only", () => {
  const { parsePlan } = require("../app/focuscode");
  const response = (p) =>
    [
      JSON.stringify({ type: "text", part: { text: JSON.stringify(p) } }),
      JSON.stringify({ type: "step_finish", part: { reason: "stop" } }),
    ].join("\n");
  assert.deepEqual(
    parsePlan(response({ steps: [{ action: "press", text: "enter" }] })).steps,
    [{ action: "press", text: "enter" }],
  );
  for (const plan of [
    { steps: [{ action: "open", text: "Terminal" }] },
    { steps: [{ action: "shell" }] },
    { done: "ok", steps: [] },
    { steps: [{ action: "click", x: -4, y: 30 }] },
  ])
    assert.throws(() => parsePlan(response(plan)));
  assert.throws(() => parsePlan(response({ done: "ok" }).split("\n")[0]));
});

test("Rate limited FocusCode restarts with a fresh frame and keeps completed actions", async (t) => {
  const { rateLimit } = require("../app/focuscode");
  const limit = rateLimit(
    "provider.free-limit retry scheduled attempt=2 delay=2205",
  );
  assert.equal(limit.retryAfter, 2205);
  assert.equal(rateLimit("unrelated transport error"), null);
  const seen = [];
  let n = 0;
  const { bot, state } = setup(t, "gemini", {
    frame: async () => image + Buffer.from("shot" + ++n).toString("base64"),
    focusPlan: async (input) => {
      seen.push(input);
      if (seen.length === 1)
        return { steps: [{ action: "press", text: "primary+l" }] };
      if (seen.length === 2) throw limit;
      return { done: "Address bar focused" };
    },
  });
  const ws = await start(bot);
  await bot.ask("Focus the browser address bar");
  await bot.execute(bot.turn, [handoff]);
  assert.equal(seen.length, 3);
  assert.notEqual(seen[1].frame, seen[2].frame);
  assert.match(seen[2].progress, /primary\+l/);
  assert.equal(state.actions.length, 1);
  assert.match(toolOut(ws)[0].response.output, /Address bar focused/);
});
test("Stop during DeepSeek cooldown cancels the restart", async (t) => {
  let attempts = 0;
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async () => {
      attempts++;
      throw Object.assign(Error("limit"), { code: "RATE_LIMIT" });
    },
  });
  await start(bot);
  await bot.ask("Find a recipe");
  const work = bot.execute(bot.turn, [handoff]);
  await settle(bot);
  assert.match(state.status.at(-1), /Retrying/);
  bot.barge();
  await work;
  assert.equal(attempts, 1);
  assert.equal(state.actions.length, 0);
});

test("Gemini continues seamlessly with desktop tools after FocusCode finishes or fails", async (t) => {
  let focusCalls = 0;
  const { bot, state } = setup(t, "gemini", {
    focusPlan: async () => {
      focusCalls++;
      throw Error("FocusCode timed out");
    },
  });
  const ws = await start(bot);
  await bot.ask("Open downloads");
  await bot.execute(bot.turn, [handoff]);
  assert.equal(focusCalls, 1);
  assert.equal(bot.turn.delegated, false);
  assert.equal(bot.turn.focusFailed, true);
  assert.deepEqual(state.errors, []);

  // Re-delegation is blocked after failure so Gemini takes over with desktop directly
  await bot.execute(bot.turn, [
    { id: "handoff2", name: "delegate_focuscode", args: {} },
  ]);
  assert.equal(focusCalls, 1);
  assert.match(toolOut(ws)[0].response.output, /already failed/);

  // Normal desktop call continues without killing the live voice session
  await bot.execute(bot.turn, [
    desktopCall("d1", [{ action: "click", x: 100, y: 200 }]),
  ]);
  assert.equal(state.actions.length, 1);
  assert.deepEqual(state.errors, []);
});

test("Gemini step cap pauses the turn gracefully without closing the WebSocket", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  await bot.ask("Keep clicking");
  bot.turn.rounds = 400;
  await bot.execute(bot.turn, [
    desktopCall("cap1", [{ action: "click", x: 100, y: 200 }]),
  ]);
  assert.equal(state.errors.length, 0);
  assert.equal(bot.closed, undefined);
  assert.equal(bot.turn, null);
  assert.match(state.answers.at(-1), /400 steps/);
  assert.match(toolOut(ws)[0].response.output, /400 steps/);
});

test("Gemini self-corrects Invalid region and Invalid drag target with actionable bounds hints", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  await bot.ask("Inspect the bottom right corner");
  await bot.execute(bot.turn, [
    desktopCall("z1", [
      { action: "zoom_inspect", x: 800, y: 750, w: 300, h: 350 },
    ]),
  ]);
  assert.equal(state.actions.length, 0);
  assert.equal(state.errors.length, 0);
  assert.match(toolOut(ws)[0].response.output, /x \+ w <= 1000/);

  await bot.execute(bot.turn, [
    desktopCall("dr1", [{ action: "drag", x: 400, y: 600, x2: 600 }]),
  ]);
  assert.equal(state.actions.length, 0);
  assert.equal(state.errors.length, 0);
  assert.match(toolOut(ws)[0].response.output, /x, y, x2, y2 in 0\.\.1000/);
});

test("validate normalizes press with target/button to click and Gemini auto-reconnects on unexpected drop", async (t) => {
  const { validate } = require("../app/commands");
  const norm = validate([{ action: "press", target: 81, button: "left" }]);
  assert.equal(norm[0].action, "click");
  assert.equal(norm[0].target, 81);

  const { bot, state } = setup(t);
  bot.streaming = true;
  const ws1 = await start(bot);
  ws1.emit("close", 1006);
  await new Promise((r) => setTimeout(r, 380));
  assert.equal(state.errors.length, 0);
  const ws2 = bot.ws;
  assert.ok(ws2 && ws2 !== ws1);
  ws2.open();
  ws2.message({ setupComplete: {} });
  await tick();
  assert.equal(bot.ready, true);
  assert.equal(bot.closed, undefined);
});

const says = (text) => ({
  serverContent: { outputTranscription: { text }, turnComplete: true },
});
const lastText = (ws) =>
  JSON.stringify(ws.sent.at(-1)) + JSON.stringify(ws.sent.at(-2));

test("a false claim is checked before it stands", async (t) => {
  const { bot, state } = setup(t, "gemini", {
    act: async () => 'Did not click "Mute Tab": a menu is in front of it.',
  });
  const ws = await start(bot);
  await bot.ask("Open Zen and mute Instagram");
  ws.message({
    toolCall: {
      functionCalls: [
        desktopCall("a", [{ action: "click", match: "Mute Tab" }]),
      ],
    },
  });
  await settle(bot);
  ws.message({ serverContent: { turnComplete: true } });
  ws.message(says("I've muted the Instagram tab."));
  await settle(bot);
  assert.deepEqual(state.answers, [], "the claim is not passed on");
  assert.match(lastText(ws), /did NOT work, but you said it was done/);
  ws.message(says("Sorry, the tab is not muted yet."));
  await settle(bot);
  assert.deepEqual(state.answers, ["Sorry, the tab is not muted yet."]);
});

test("talking about something done earlier is left alone", async (t) => {
  const { bot, state } = setup(t);
  const ws = await start(bot);
  await bot.ask("Did you send it?");
  ws.message(says("Yes, I've sent it."));
  await settle(bot);
  ws.message(says("Done."));
  await settle(bot);
  assert.deepEqual(state.answers, ["Yes, I've sent it."]);
});

test("steps the app asked to see again are not taken for a loop", async (t) => {
  const { bot, state } = setup(t, "gemini", {
    act: async (steps) => {
      state.actions.push(steps);
      return state.actions.length === 1
        ? "Did not type. Only if it is right, send the same steps again."
        : "Executed";
    },
  });
  const ws = await start(bot);
  await bot.ask("Write hello to Mia");
  for (const id of ["a", "b"]) {
    ws.message({
      toolCall: {
        functionCalls: [desktopCall(id, [{ action: "type", text: "hello" }])],
      },
    });
    await settle(bot);
    ws.message({ serverContent: { turnComplete: true } });
  }
  assert.equal(state.actions.length, 2);
});
