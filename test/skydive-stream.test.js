// What the long Skydive stream shows: one name per task, answers while it keeps
// working, notes that wait, long waits and a connection that comes back.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Gemini } = require("../app/gemini");
const { cleanTitle, isQuestion } = require("../app/task");
const { validate, tool } = require("../app/commands");
const { pictureHas } = require("../app/targets");
const { defaults } = require("../app/providers");

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
  }
}
const tick = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
async function session(t, options = {}) {
  const seen = { titles: [], spoken: [], answers: [], errors: [], woken: 0 };
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      frame: async () => "data:image/jpeg;base64,Ymx1ZQ==",
      arm() {},
      cancel() {},
      status() {},
      done: (s) => seen.answers.push(s),
      error: (s) => seen.errors.push(s),
      speak: (chunks) => seen.spoken.push(...chunks.map((c) => c.data)),
      stopAudio() {},
      setTitle: (s) => seen.titles.push(s),
      wake: () => seen.woken++,
      act: async () => "Executed",
      ...options,
    },
    Socket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  bot.ws.open();
  bot.ws.message({ setupComplete: {} });
  await ready;
  return { bot, ws: bot.ws, seen };
}
let calls = 0;
const call = (title, steps = [{ action: "scroll", dy: ++calls }]) => ({
  toolCall: {
    functionCalls: [
      { id: "c" + ++calls, name: "desktop", args: { title, steps } },
    ],
  },
});
const says = (text, extra = {}) => ({
  serverContent: {
    modelTurn: {
      parts: [
        {
          inlineData: {
            mimeType: "audio/pcm;rate=24000",
            data: Buffer.from(text).toString("base64"),
          },
        },
      ],
    },
    outputTranscription: { text },
    ...extra,
  },
});
const heard = (seen) => seen.spoken.map((d) => Buffer.from(d, "base64") + "");
const over = { serverContent: { turnComplete: true } };

test("a task keeps one short name until the user asks for something else", async (t) => {
  const { bot, ws, seen } = await session(t);
  await bot.ask("Compare the two GPU providers for me");
  for (const title of ["Compare GPU providers", "Click the second tab"]) {
    ws.message(call(title));
    await tick();
    ws.message(over);
  }
  assert.deepEqual(seen.titles, ["Compare GPU providers"]);
  assert(bot.steer("now book me a table instead"));
  await tick();
  ws.message(call("Book a table"));
  await tick();
  assert.deepEqual(seen.titles, ["Compare GPU providers", "Book a table"]);
  assert.deepEqual(tool.parameters.required, ["title", "steps"]);
});

test("titles are cleaned and cut to one line", () => {
  assert.equal(cleanTitle(' "Set up Modal desktop." '), "Set up Modal desktop");
  assert.equal(cleanTitle(null), "");
  const long = cleanTitle(
    "Research every GPU provider and compare all of them",
  );
  assert(long.length <= 35 && long.endsWith("…"), long);
});

test("a question mid-task is answered aloud and the task goes on", async (t) => {
  const { bot, ws, seen } = await session(t);
  await bot.ask("Watch the build, then start the app");
  ws.message(call("Watch the build"));
  await tick();
  ws.message(over);
  assert(bot.steer("How far along is it?"));
  await tick();
  assert.equal(seen.woken, 1);
  ws.message(says("Step 43 of 73."));
  ws.message(over);
  await tick();
  assert.deepEqual(heard(seen), ["Step 43 of 73."]);
  assert.deepEqual(seen.answers, []);
  // It ended its turn with the answer, so the open task is handed back once.
  assert.match(
    ws.sent.at(-1).clientContent.turns[0].parts[1].text,
    /continue it now[\s\S]*Goal: Watch the build/,
  );
  ws.message(says("Done."));
  ws.message(over);
  await tick();
  assert.deepEqual(heard(seen), ["Step 43 of 73."]);
  assert.deepEqual(seen.answers, ["Step 43 of 73."]);
});

test("an answer that arrives around a tool call is heard to its end", async (t) => {
  const { bot, ws, seen } = await session(t);
  await bot.ask("Watch the build, then start the app");
  ws.message(call("Watch the build"));
  await tick();
  ws.message(over);
  bot.steer("How far along is it?");
  await tick();
  ws.message(says("It is at "));
  ws.message(call("Watch the build"));
  await tick();
  ws.message(says("step 43."));
  ws.message(over);
  await tick();
  assert.deepEqual(heard(seen), ["It is at ", "step 43."]);
  ws.message(says("The app is running."));
  ws.message(over);
  await tick();
  assert.deepEqual(seen.answers, ["The app is running."]);
});

test("words around an unasked tool call are not said twice", async (t) => {
  const { bot, ws, seen } = await session(t);
  await bot.ask("Empty the recycle bin");
  ws.message(call("Empty the bin", [{ action: "say", text: "42 GB. Erase?" }]));
  await tick();
  ws.message(says("It has 42 GB."));
  ws.message(over);
  ws.message(says("It has 42 GB. Shall I?"));
  ws.message(over);
  await tick();
  assert.deepEqual(heard(seen), ["It has 42 GB. Shall I?"]);
  assert.deepEqual(seen.answers, ["It has 42 GB. Shall I?"]);
});

test("words around the last tool call are kept when nothing follows", async (t) => {
  const { bot, ws, seen } = await session(t);
  await bot.ask("Empty the recycle bin");
  ws.message(call("Empty the bin", [{ action: "say", text: "42 GB. Erase?" }]));
  await tick();
  ws.message(says("It has 42 GB. Shall I?"));
  ws.message(over);
  ws.message(over);
  await tick();
  assert.deepEqual(heard(seen), ["It has 42 GB. Shall I?"]);
});

test("a dropped network is retried for minutes, but a refused key stops", async (t) => {
  const { bot, seen } = await session(t);
  const tries = [];
  // The third quick try used to be the last one.
  bot.reconnects = 3;
  bot.connect = async () => {
    tries.push(bot.reconnects);
    throw Error("offline");
  };
  const waits = bot.recover("Gemini Live disconnected.");
  assert.equal(bot.reconnects, 4);
  assert.deepEqual(seen.errors, []);
  bot.close();
  await waits;
  const other = await session(t);
  other.bot.connect = async () => {
    throw Object.assign(Error("Check your API key."), { refused: true });
  };
  await other.bot.recover("Gemini Live disconnected.");
  assert.deepEqual(other.seen.errors, ["Check your API key."]);
  assert.equal(other.bot.reconnects, 1);
});

test("waits can watch for text, and bad ones are refused", () => {
  validate([{ action: "wait", seconds: 60, until: "Build succeeded" }]);
  assert.throws(() => validate([{ action: "wait", until: " " }]), /text/);
  assert.throws(() => validate([{ action: "wait", seconds: "9" }]), /duration/);
  const lines = [
    [
      ["Build", 0, 0, 9, 9],
      ["succeeded", 10, 0, 9, 9],
      ["in", 20, 0, 9, 9],
    ],
  ];
  assert(pictureHas(lines, "build succeeded"));
  assert(!pictureHas(lines, "Build failed"));
  assert(!pictureHas([], ""));
});

test("questions are told apart from new instructions", () => {
  for (const q of [
    "How far are we so far",
    "Skydive, what's going on with all these",
    "Give me an update on everything",
    "¿Cuánto falta?",
    "あとどれくらい？",
  ])
    assert(isQuestion(q), q);
  for (const c of ["also make it bigger", "Open Zen", "use the other tab"])
    assert(!isQuestion(c), c);
});
