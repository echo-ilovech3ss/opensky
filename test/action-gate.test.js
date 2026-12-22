const test = require("node:test");
const assert = require("node:assert/strict");
const { createActionGate, isPointInBounds } = require("../app/action-gate");
const { ConfirmManager, needsFreshUiTree } = require("../app/safeguards");
const { TakeoverController } = require("../app/takeover");
const { movedDuringAction, windowsPointerDown } = require("../app/input-guard");

function createFakeClock(start = 0) {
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
    sleep(ms) {
      return new Promise((resolve) => {
        this.setTimeout(resolve, ms);
      });
    },
    async advance(ms) {
      const target = time + ms;
      for (let m = 0; m < 10; m++) await Promise.resolve();
      for (let guard = 0; guard < 500; guard++) {
        let nextTime = Infinity;
        let kind = null;
        let key = null;
        for (const [id, e] of intervals) {
          if (e.next <= target && e.next < nextTime) {
            nextTime = e.next;
            kind = "interval";
            key = id;
          }
        }
        for (const [id, e] of timeouts) {
          if (e.at <= target && e.at < nextTime) {
            nextTime = e.at;
            kind = "timeout";
            key = id;
          }
        }
        if (!kind) break;
        time = nextTime;
        if (kind === "interval") {
          const e = intervals.get(key);
          if (!e) continue;
          e.next = time + e.ms;
          await e.fn();
        } else {
          const e = timeouts.get(key);
          timeouts.delete(key);
          if (e) await e.fn();
        }
        for (let m = 0; m < 10; m++) await Promise.resolve();
      }
      time = target;
      for (let m = 0; m < 10; m++) await Promise.resolve();
    },
  };
}

const BOUNDS = { x: 0, y: 0, width: 1000, height: 1000 };
const BAR_BOUNDS = { x: 300, y: 12, width: 480, height: 120 };

test("finding 1: approval releases bar focus, waits briefly, resets last cursor, and completes without false takeover", async () => {
  const clock = createFakeClock();
  const events = [];
  let cursor = { x: 500, y: 500 };
  let last = cursor;
  let barFocused = false;
  let released = 0;
  const ran = [];

  const confirms = new ConfirmManager({
    clock,
    sendUi: (name, data) => events.push({ name, data }),
  });

  const gate = createActionGate({
    clock,
    platform: "win32",
    focusSettleMs: 80,
    getTree: () => ({ app: "Finder", window: "Trash" }),
    hitTest: async () => ({
      app: "Finder",
      hit: { r: "button", t: "Empty Trash", x: 500, y: 500 },
    }),
    getActiveApp: () => "Finder",
    getCursor: async () => cursor,
    getBarBounds: () => BAR_BOUNDS,
    isBarFocused: () => barFocused,
    releaseFocus: async () => {
      released++;
      barFocused = false;
    },
    requestConfirm: (verdict) => confirms.request(verdict),
    cancelConfirms: (reason) => confirms.cancelAll(reason),
  });

  const check = async () => {
    assert.equal(barFocused, false, "bar must not still be focused");
    assert.equal(
      movedDuringAction("standard", last, cursor),
      false,
      "last cursor must be reset after approval",
    );
    return cursor;
  };

  const batchPromise = gate.runBatch([{ action: "click", x: 500, y: 500 }], {
    bounds: BOUNDS,
    getLast: () => last,
    setLast: (pt) => {
      last = pt;
    },
    check,
    runStep: async (step) => {
      // Simulate the post-approval check() inside runAct.
      await check();
      ran.push(step);
      return true;
    },
  });

  // Let confirm card appear.
  await clock.advance(10);
  const cfm = events.find((e) => e.name === "confirm");
  assert.ok(cfm);

  // User moves mouse onto bar, focuses it, and clicks Allow.
  cursor = { x: 520, y: 60 };
  barFocused = true;
  await clock.advance(150);
  assert.equal(
    confirms.size,
    1,
    "answering the card must not trigger takeover",
  );
  assert.equal(confirms.handleResponse(cfm.data.id, "allow"), true);

  // Allow focusSettleMs to elapse.
  await clock.advance(100);
  const res = await batchPromise;
  assert.equal(res.stopped, false);
  assert.equal(released, 1);
  assert.deepEqual(last, { x: 520, y: 60 });
  assert.equal(ran.length, 1);
});

test("finding 2: monitor runs while confirm card is up and cancels on typing, click, or app switch outside bar", async () => {
  // 2a: typing in another app cancels card and triggers takeover.
  {
    const clock = createFakeClock();
    const events = [];
    let typing = false;
    let takeovers = 0;
    const confirms = new ConfirmManager({
      clock,
      sendUi: (name, data) => events.push({ name, data }),
    });
    const gate = createActionGate({
      clock,
      getTree: () => ({ app: "Chrome", window: "Checkout" }),
      hitTest: async () => ({
        app: "Chrome",
        hit: { r: "button", t: "Buy now", x: 300, y: 400 },
      }),
      getActiveApp: () => "Chrome",
      getCursor: async () => ({ x: 300, y: 400 }),
      getBarBounds: () => BAR_BOUNDS,
      isBarFocused: () => false,
      isTyping: () => typing,
      requestConfirm: (v) => confirms.request(v),
      cancelConfirms: (r) => confirms.cancelAll(r),
      onTakeover: () => takeovers++,
    });

    const p = gate.gateStep({ action: "click", x: 300, y: 400 }, BOUNDS, {
      x: 300,
      y: 400,
    });
    await clock.advance(10);
    assert.equal(confirms.size, 1);

    typing = true;
    await clock.advance(100);
    const out = await p;
    assert.equal(out.allowed, false);
    assert.equal(out.by, "takeover");
    assert.equal(takeovers, 1);
    assert.equal(confirms.size, 0);
  }

  // 2b: clicking outside bar (same app) cancels card and triggers takeover.
  {
    const clock = createFakeClock();
    let pointerDown = false;
    let takeovers = 0;
    const confirms = new ConfirmManager({ clock });
    const gate = createActionGate({
      clock,
      getTree: () => ({ app: "Slack", window: "#general - Slack" }),
      hitTest: async () => ({
        app: "Slack",
        hit: { r: "button", t: "Send", x: 500, y: 500 },
      }),
      getActiveApp: () => "Slack",
      getCursor: async () => ({ x: 600, y: 600 }),
      getBarBounds: () => BAR_BOUNDS,
      isBarFocused: () => false,
      isPointerDown: () => pointerDown,
      requestConfirm: (v) => confirms.request(v),
      cancelConfirms: (r) => confirms.cancelAll(r),
      onTakeover: () => takeovers++,
    });

    const p = gate.gateStep({ action: "click", x: 500, y: 500 }, BOUNDS, {
      x: 500,
      y: 500,
    });
    await clock.advance(10);
    assert.equal(isPointInBounds({ x: 600, y: 600 }, BAR_BOUNDS), false);
    pointerDown = true;
    await clock.advance(100);
    const out = await p;
    assert.equal(out.allowed, false);
    assert.equal(out.by, "takeover");
    assert.equal(takeovers, 1);
  }

  // 2c: switching active app cancels card and triggers takeover.
  {
    const clock = createFakeClock();
    let activeApp = "Slack";
    let takeovers = 0;
    const confirms = new ConfirmManager({ clock });
    const gate = createActionGate({
      clock,
      getTree: () => ({ app: "Slack", window: "#general - Slack" }),
      hitTest: async () => ({
        app: "Slack",
        hit: { r: "button", t: "Send", x: 500, y: 500 },
      }),
      getActiveApp: () => activeApp,
      getCursor: async () => ({ x: 500, y: 500 }),
      getBarBounds: () => BAR_BOUNDS,
      isBarFocused: () => false,
      requestConfirm: (v) => confirms.request(v),
      cancelConfirms: (r) => confirms.cancelAll(r),
      onTakeover: () => takeovers++,
    });

    const p = gate.gateStep({ action: "click", x: 500, y: 500 }, BOUNDS, {
      x: 500,
      y: 500,
    });
    await clock.advance(10);
    activeApp = "Notepad";
    await clock.advance(100);
    const out = await p;
    assert.equal(out.allowed, false);
    assert.equal(out.by, "takeover");
    assert.equal(takeovers, 1);
  }

  // 2d: windowsPointerDown checks left, right, and middle buttons.
  assert.equal(
    windowsPointerDown(() => 0),
    false,
  );
  assert.equal(
    windowsPointerDown((vk) => (vk === 0x01 ? -32768 : 0)),
    true,
  );
  assert.equal(
    windowsPointerDown((vk) => (vk === 0x02 ? -32768 : 0)),
    true,
  );
  assert.equal(
    windowsPointerDown((vk) => (vk === 0x04 ? -32768 : 0)),
    true,
  );
});

test("finding 4: cancelled, blocked, or target-changed step stops the whole batch and lists skipped steps", async () => {
  const clock = createFakeClock();
  const executed = [];
  const notes = [];
  const gate = createActionGate({
    clock,
    getTree: () => ({ app: "Finder", window: "Trash" }),
    hitTest: async () => ({
      app: "Finder",
      hit: { r: "button", t: "Empty Trash", x: 100, y: 100 },
    }),
    getActiveApp: () => "Finder",
    getCursor: async () => ({ x: 100, y: 100 }),
    requestConfirm: async () => ({ allowed: false, by: "user" }),
  });

  const res = await gate.runBatch(
    [
      { action: "click", x: 100, y: 100 },
      { action: "type", text: "should not run" },
      { action: "press", text: "enter" },
    ],
    {
      bounds: BOUNDS,
      notes,
      runStep: async (s) => {
        executed.push(s.action);
        return true;
      },
    },
  );
  assert.equal(res.stopped, true);
  assert.equal(executed.length, 0);
  assert.match(notes[0], /skipped remaining step/i);
  assert.match(notes[0], /type\("should not run"\)/);
  assert.match(notes[0], /press\("enter"\)/);

  // Also stops on a blocked terminal command.
  const notes2 = [];
  const res2 = await gate.runBatch(
    [
      { action: "terminal", text: "rm -rf /" },
      { action: "say", text: "done" },
    ],
    {
      bounds: BOUNDS,
      notes: notes2,
      runStep: async (s) => {
        executed.push(s.action);
        return true;
      },
    },
  );
  assert.equal(res2.stopped, true);
  assert.equal(res2.stoppedBy, "block");
  assert.equal(executed.length, 0);
  assert.match(notes2[0], /say\("done"\)/);
});

test("finding 5: press/type submit or delete reads fresh UI tree before gating and cancels if fresh read fails after approval", async () => {
  assert.equal(needsFreshUiTree({ action: "type", text: "hello" }), false);
  assert.equal(needsFreshUiTree({ action: "type", text: "hello\n" }), true);
  assert.equal(needsFreshUiTree({ action: "press", text: "enter" }), true);
  assert.equal(
    needsFreshUiTree({ action: "press", text: "shift+enter" }),
    false,
  );
  assert.equal(
    needsFreshUiTree({ action: "press", text: "shift+delete" }),
    true,
  );
  assert.equal(needsFreshUiTree({ action: "press", text: "a" }), false);

  // Stale cached tree says Notepad; fresh UI tree says Slack composer.
  const clock = createFakeClock();
  let tree = {
    app: "Notepad",
    window: "Untitled - Notepad",
    focused: { r: "edit", t: "" },
  };
  let readCount = 0;
  let freshToReturn = {
    app: "Slack",
    window: "#general - Slack",
    focused: { r: "textarea", t: "Message #general" },
  };
  const confirms = new ConfirmManager({ clock });

  const gate = createActionGate({
    clock,
    platform: "win32",
    getTree: () => tree,
    setTree: (t) => {
      tree = t;
    },
    readTree: async () => {
      readCount++;
      return freshToReturn;
    },
    getActiveApp: () => "Slack",
    getCursor: async () => ({ x: 500, y: 500 }),
    requestConfirm: (v) => confirms.request(v),
    cancelConfirms: (r) => confirms.cancelAll(r),
  });

  // Ordinary typing does NOT call readTree.
  const plain = await gate.gateStep({ action: "type", text: "hello" }, BOUNDS, {
    x: 500,
    y: 500,
  });
  assert.equal(plain.allowed, true);
  assert.equal(readCount, 0);

  // Pressing Enter triggers fresh read, sees Slack composer, requests confirm.
  const p = gate.gateStep({ action: "press", text: "enter" }, BOUNDS, {
    x: 500,
    y: 500,
  });
  await clock.advance(10);
  assert.equal(readCount, 1);
  assert.equal(confirms.size, 1);

  // Fresh read FAILS after approval -> must cancel!
  freshToReturn = null;
  const id = [...confirms.pending.keys()][0];
  confirms.handleResponse(id, "allow");
  const out = await p;
  assert.equal(readCount, 2);
  assert.equal(out.allowed, false);
  assert.equal(out.by, "read-failed");
  assert.match(out.message, /could not re-read fresh UI state/i);
});

test("finding 7 (batch): typing a dangerous command then pressing Enter in a terminal catches it via line buffer", async () => {
  const clock = createFakeClock();
  const executed = [];
  const notes = [];
  const termTree = {
    app: "WindowsTerminal",
    window: "PowerShell",
    focused: { r: "edit", t: "PowerShell" },
  };
  const gate = createActionGate({
    clock,
    platform: "win32",
    getTree: () => termTree,
    readTree: async () => termTree,
    getActiveApp: () => "WindowsTerminal",
    getCursor: async () => ({ x: 500, y: 500 }),
    requestConfirm: async () => ({ allowed: false, by: "user" }),
  });

  const res = await gate.runBatch(
    [
      { action: "type", text: "Remove-Item " },
      { action: "type", text: "-Recurse -Force ./dist" },
      { action: "press", text: "enter" },
    ],
    {
      bounds: BOUNDS,
      notes,
      runStep: async (s) => {
        executed.push(s);
        return true;
      },
    },
  );
  assert.equal(res.stopped, true);
  assert.equal(res.stoppedAt, 2);
  assert.equal(executed.length, 2);
  assert.match(notes[0], /Remove-Item -Recurse -Force \.\/dist/);

  // Buffer is preserved after cancel so a bare Enter retry is still caught.
  const retryNotes = [];
  const retry = await gate.runBatch([{ action: "press", text: "enter" }], {
    bounds: BOUNDS,
    notes: retryNotes,
    runStep: async () => true,
  });
  assert.equal(retry.stopped, true);
  assert.match(retryNotes[0], /Remove-Item/);
});

test("finding 1/9 state: ConfirmManager abort does not clobber paused state back to working", async () => {
  const clock = createFakeClock();
  const states = [];
  const holds = [];
  const confirms = new ConfirmManager({
    clock,
    onState: (s) => states.push(s),
    onPendingChange: (n) => holds.push(n),
  });
  const takeover = new TakeoverController({
    clock,
    onState: (s) => states.push(s),
    onPause: () => confirms.cancelAll("takeover"),
  });

  const p = confirms.request({
    kind: "delete",
    title: "Confirm",
    detail: "Delete file",
    requiresApproval: true,
    seconds: 0,
  });
  takeover.pause({ goal: "cleanup" });
  const outcome = await p;
  assert.deepEqual(outcome, { allowed: false, by: "takeover" });
  assert.equal(states.at(-1), "paused");
  assert.deepEqual(holds, [1, 0]);
});
