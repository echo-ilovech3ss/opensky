const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  TakeoverController,
  IDLE_RESUME_MS,
  TAKEOVER_MESSAGE,
} = require("../app/takeover");
const {
  createSyntheticInputTracker,
  windowsTyping,
} = require("../app/input-guard");
const { Gemini } = require("../app/gemini");

function createFakeClock(start = 1000) {
  let time = start;
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    now: () => time,
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.set(id, { fn, ms, next: time + ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      timeouts.set(id, { fn, at: time + ms });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    },
    async advance(ms) {
      const target = time + ms;
      while (true) {
        let nextTime = Infinity;
        let nextKind = null;
        let nextKey = null;
        for (const [id, entry] of intervals) {
          if (entry.next <= target && entry.next < nextTime) {
            nextTime = entry.next;
            nextKind = "interval";
            nextKey = id;
          }
        }
        for (const [id, entry] of timeouts) {
          if (entry.at <= target && entry.at < nextTime) {
            nextTime = entry.at;
            nextKind = "timeout";
            nextKey = id;
          }
        }
        if (!nextKind) break;
        time = nextTime;
        if (nextKind === "interval") {
          const entry = intervals.get(nextKey);
          if (!entry) continue;
          entry.next = time + entry.ms;
          await entry.fn();
        } else {
          const entry = timeouts.get(nextKey);
          timeouts.delete(nextKey);
          if (entry) await entry.fn();
        }
      }
      time = target;
    },
  };
}

class FakeSocket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  close() {
    this.readyState = 3;
  }
  send(s) {
    this.sent.push(JSON.parse(s));
  }
  message(data) {
    this.emit("message", JSON.stringify(data));
  }
}

test("TakeoverController pauses, waits for idle, and resumes once with elapsed time", async () => {
  const clock = createFakeClock();
  const states = [];
  const resumed = [];
  let cursor = { x: 100, y: 100 };
  const ctrl = new TakeoverController({
    clock,
    getPointerMode: () => "standard",
    getCursor: async () => cursor,
    onState: (s) => states.push(s),
    onResume: (info) => resumed.push(info),
  });

  assert.equal(ctrl.pause({ goal: "Reply to Alice", cursor }), true);
  assert.equal(ctrl.paused, true);
  assert.deepEqual(states, ["paused"]);
  assert.equal(ctrl.remainingMs(), IDLE_RESUME_MS);

  await clock.advance(IDLE_RESUME_MS - 1);
  assert.equal(resumed.length, 0);
  assert.equal(ctrl.paused, true);

  await clock.advance(200);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].goal, "Reply to Alice");
  assert.equal(resumed[0].reason, TAKEOVER_MESSAGE);
  assert.ok(resumed[0].pausedMs >= IDLE_RESUME_MS);
  assert.equal(ctrl.paused, false);
});

test("mouse movement, typing, or bar focus during pause resets idle deadline", async () => {
  const clock = createFakeClock();
  const resumed = [];
  let cursor = { x: 200, y: 200 };
  let typing = false;
  let focused = false;
  const ctrl = new TakeoverController({
    clock,
    getPointerMode: () => "standard",
    getCursor: async () => cursor,
    isTyping: () => typing,
    isBarFocused: () => focused,
    onResume: (info) => resumed.push(info),
  });

  ctrl.pause({ goal: "Open settings", cursor });
  await clock.advance(3000);
  assert.equal(resumed.length, 0);

  // Deliberate mouse move pushes back resume.
  cursor = { x: 250, y: 200 };
  await clock.advance(3000);
  assert.equal(resumed.length, 0);

  // Typing pushes back resume.
  typing = true;
  await clock.advance(2000);
  assert.equal(resumed.length, 0);
  typing = false;

  // Bar focus pushes back resume.
  focused = true;
  await clock.advance(2000);
  assert.equal(resumed.length, 0);
  focused = false;

  await clock.advance(IDLE_RESUME_MS - 100);
  assert.equal(resumed.length, 0);

  await clock.advance(300);
  assert.equal(resumed.length, 1);
});

test("controller drift tolerance prevents slow stick drift from blocking resume", async () => {
  const clock = createFakeClock();
  const resumed = [];
  let cursor = { x: 100, y: 100 };
  const ctrl = new TakeoverController({
    clock,
    getPointerMode: () => "controller",
    getCursor: async () => cursor,
    onResume: (info) => resumed.push(info),
  });

  ctrl.pause({ goal: "Browse tabs", cursor });
  // Small drift (1 px every 150ms = ~6.7 px/s, well under 25 px/s cap) stays ignored.
  for (let i = 1; i <= 35; i++) {
    cursor = { x: 100 + i * 0.5, y: 100 };
    await clock.advance(150);
  }
  assert.equal(resumed.length, 1);
});

test("Stop, Esc, or new request cancels pending resume completely", async () => {
  const clock = createFakeClock();
  const resumed = [];
  const cancelled = [];
  const ctrl = new TakeoverController({
    clock,
    getCursor: async () => ({ x: 10, y: 10 }),
    onResume: (info) => resumed.push(info),
    onCancel: (reason) => cancelled.push(reason),
  });

  ctrl.pause({ goal: "Send doc", cursor: { x: 10, y: 10 } });
  await clock.advance(2000);
  assert.equal(ctrl.cancel("stop"), true);
  assert.equal(ctrl.paused, false);
  await clock.advance(10000);
  assert.equal(resumed.length, 0);
  assert.deepEqual(cancelled, ["stop"]);
});

test("synthetic input tracker suppresses own keys and held modifiers without masking later user typing", async () => {
  let time = 1000;
  const tracker = createSyntheticInputTracker({
    now: () => time,
    graceMs: 60,
  });
  let physicalKeyHeld = true;
  const typingFn = () => physicalKeyHeld;

  // During synthetic key call, user typing check is suppressed.
  await tracker.withKey(async () => {
    assert.equal(tracker.isUserTyping(typingFn), false);
  });
  // Brief grace window right after injected key.
  time += 30;
  assert.equal(tracker.isUserTyping(typingFn), false);
  // After grace window expires, real held key is detected as takeover.
  time += 40;
  assert.equal(tracker.isUserTyping(typingFn), true);

  // During drag modifier hold, typing check stays suppressed for the hold duration.
  await tracker.withModifier(async () => {
    time += 500;
    assert.equal(tracker.isUserTyping(typingFn), false);
  });
  time += 61;
  assert.equal(tracker.isUserTyping(typingFn), true);

  // Optional ignoredVks in windowsTyping skips synthetic held keys while catching others.
  const held = new Set([0x10, 0xc3]); // VK_SHIFT + gamepad
  assert.equal(
    windowsTyping((vk) => (held.has(vk) ? -32768 : 0), new Set([0x10])),
    false,
  );
  held.add(0x41); // VK_A
  assert.equal(
    windowsTyping((vk) => (held.has(vk) ? -32768 : 0), new Set([0x10])),
    true,
  );
});

test("Gemini.setPaused keeps task goal and resumes with a fresh screenshot and context", async (t) => {
  let frameCount = 0;
  let contextCount = 0;
  let armed = 0;
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: "gemini-4-live",
      preferences: "",
      status: () => {},
      done: () => {},
      cancel: () => {},
      arm: () => armed++,
      error: (e) => {
        throw Error(e);
      },
      frame: async () => `data:image/jpeg;base64,FRAME${++frameCount}`,
      context: async () =>
        `[Desktop Context]\nFresh snapshot ${++contextCount}`,
      act: async () => "Executed",
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  await bot.ask("Open Calculator and compute 2+2");
  bot.task.start("Open Calculator and compute 2+2");
  const goalBefore = bot.task.goal;

  assert.equal(await bot.setPaused(true), true);
  assert.equal(bot.paused, true);
  assert.equal(bot.turn, null);
  assert.equal(bot.task.goal, goalBefore);
  assert.equal(ws.readyState, 1);

  const framesBefore = frameCount;
  const ctxBefore = contextCount;
  assert.equal(await bot.setPaused(false), true);
  assert.equal(bot.paused, false);
  assert.ok(bot.turn);
  assert.ok(frameCount > framesBefore);
  assert.ok(contextCount > ctxBefore);
  assert.ok(armed >= 2);
  const lastMsg = ws.sent.at(-1);
  const textPart = lastMsg.clientContent.turns[0].parts.find((p) => p.text);
  assert.match(textPart.text, /Never replay old coordinates/i);
  assert.match(textPart.text, /Fresh snapshot/);
  assert.match(textPart.text, /Open Calculator and compute 2\+2/);
});

test("finding 3: holdDeadline pauses Gemini's 30s turn timer while awaiting approval", async (t) => {
  let failed = null;
  let recovered = false;
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: "gemini-4-live",
      preferences: "",
      status: () => {},
      done: () => {},
      cancel: () => {},
      arm: () => {},
      error: (e) => {
        failed = e;
      },
      frame: async () => "data:image/jpeg;base64,FRAME1",
      context: async () => "[Desktop Context]",
      act: async () => "Executed",
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  const origRecover = bot.recover.bind(bot);
  bot.recover = async (...args) => {
    recovered = true;
    return origRecover(...args);
  };

  await bot.ask("Delete temp folder");
  assert.equal(typeof bot.holdDeadline, "function");
  assert.ok(bot.timer);

  bot.holdDeadline(true);
  assert.equal(bot.timer, null);

  // Calling deadline() while held (e.g. trailing delta/audio) must not restart timer.
  bot.deadline(bot.turn);
  assert.equal(bot.timer, null);

  // Releasing hold restarts the deadline timer.
  bot.holdDeadline(false);
  assert.ok(bot.timer);
  assert.equal(failed, null);
  assert.equal(recovered, false);
});

test("finding 9: new spoken request during takeover pause cancels pending resume", async (t) => {
  let resumeCancelled = [];
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: "gemini-4-live",
      preferences: "",
      status: () => {},
      done: () => {},
      cancel: () => {},
      arm: () => {},
      onResumeCancelled: (reason) => resumeCancelled.push(reason),
      error: (e) => {
        throw Error(e);
      },
      frame: async () => "data:image/jpeg;base64,FRAME1",
      context: async () => "[Desktop Context]",
      act: async () => "Executed",
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  bot.streaming = true;
  await bot.ask("First task");
  assert.equal(await bot.setPaused(true), true);
  assert.equal(bot.paused, true);

  // User speaks a new request during the pause.
  ws.message({
    voiceActivity: { type: "ACTIVITY_END" },
    serverContent: { inputTranscription: { text: "Check weather instead" } },
  });
  await Promise.resolve();

  assert.equal(bot.paused, false);
  assert.equal(bot.pausedState, null);
  assert.ok(bot.turn);
  assert.ok(resumeCancelled.length >= 1);
});
