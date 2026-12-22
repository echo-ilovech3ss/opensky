const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeAccelerator,
  defaultShortcut,
  ShortcutManager,
  EscapeWatcher,
  KeepFocus,
  taskbarTasks,
} = require("../app/session-controls");
const { mouseSpeed, pointerPace } = require("../app/motion");
const { saveConfig } = require("../app/providers");
const { applyTheme, contrast } = require("../app/overlay-theme");
const { validate } = require("../app/commands");
const { evaluateStep } = require("../app/safeguards");
const { translate } = require("../app/i18n");

function registry(taken = []) {
  const held = new Set();
  return {
    held,
    register(key) {
      if (taken.includes(key) || held.has(key)) return false;
      held.add(key);
      return true;
    },
    unregister: (key) => held.delete(key),
    isRegistered: (key) => held.has(key),
  };
}

test("shortcuts need a modifier and never take over editing keys", () => {
  assert.equal(
    normalizeAccelerator("Shift+Control+Space"),
    "Control+Shift+Space",
  );
  assert.equal(normalizeAccelerator("F8"), "F8");
  for (const bad of [
    "Space",
    "Shift+A",
    "Control+C",
    "Alt+F4",
    "Control+",
    "Control+Nope",
    "CommandOrControl+K",
    null,
    { toString: () => "F8" },
  ])
    assert.equal(normalizeAccelerator(bad), "", String(bad));
  assert.equal(defaultShortcut("win32"), "Control+Shift+Space");
  assert.equal(defaultShortcut("darwin"), "Control+Space");
  assert.equal(defaultShortcut("linux"), "Control+Space");
});

test("a failed change keeps the working shortcut", () => {
  const keys = registry(["Control+Alt+K"]);
  const manager = new ShortcutManager(keys, () => {}, "win32");
  assert.equal(manager.start("broken"), "Control+Shift+Space");
  assert.equal(manager.label(), "Ctrl + Shift + Space");
  assert.throws(() => manager.change("Control+Alt+K"), /Another app/);
  assert.throws(() => manager.change("K"), /Use Ctrl/);
  assert.deepEqual([...keys.held], ["Control+Shift+Space"]);
  assert.equal(manager.change("Alt+J"), "Alt+J");
  assert.deepEqual([...keys.held], ["Alt+J"]);
  manager.pause();
  assert.equal(keys.held.size, 0);
  manager.resume();
  assert.deepEqual([...keys.held], ["Alt+J"]);
  // Another app already owns the default.
  const busy = registry(["Control+Shift+Space"]);
  assert.equal(
    new ShortcutManager(busy, () => {}, "win32").start(),
    "Control+Space",
  );
});

function escape() {
  const state = { now: 0, down: false, ignored: false, stops: 0 };
  let poll;
  const watcher = new EscapeWatcher({
    pressed: () => state.down,
    ignored: () => state.ignored,
    onDouble: () => state.stops++,
    now: () => state.now,
    every: (fn) => ((poll = fn), 1),
    clear: () => (poll = null),
  });
  const tap = (at) => {
    state.now = at;
    state.down = true;
    poll();
    poll();
    state.down = false;
    poll();
  };
  return { state, watcher, tap, running: () => !!poll };
}

test("two Escape presses within a second stop, and one never does", () => {
  const { state, watcher, tap, running } = escape();
  watcher.start();
  tap(0);
  tap(1500);
  assert.equal(state.stops, 0);
  tap(2400);
  assert.equal(state.stops, 1);
  tap(2500);
  assert.equal(state.stops, 1, "a third press starts a new pair");
  watcher.stop();
  assert.equal(running(), false);
});

test("Escape in the text box, injected, or held down does not count", () => {
  const { state, watcher, tap } = escape();
  // Still held from before the session started.
  state.down = true;
  watcher.start();
  tap(0);
  tap(100);
  assert.equal(state.stops, 0);
  state.ignored = true;
  tap(200);
  assert.equal(state.stops, 0);
  state.ignored = false;
  tap(300);
  assert.equal(state.stops, 1);
});

test("keep focus waits for typing and returns only when it should", () => {
  let mode = "automatic",
    now = 0;
  const focus = new KeepFocus({ mode: () => mode, now: () => now });
  assert.equal(focus.shouldReturn(), false);
  focus.typed(true);
  assert.equal(focus.shouldYield(), false, "still typing");
  now = 1200;
  assert.equal(focus.shouldYield(), true);
  assert.equal(focus.shouldReturn(), true, "a draft is waiting");
  focus.typed(false);
  assert.equal(focus.shouldReturn(), false);
  mode = "on";
  assert.equal(focus.shouldReturn(), true);
  mode = "off";
  now = 9000;
  assert.equal(focus.shouldYield(), false);
  assert.equal(focus.shouldReturn(), false);
});

test("the taskbar entry opens settings in packaged and source builds", () => {
  assert.equal(
    taskbarTasks("a.exe", "C:/x y", true)[0].arguments,
    "--settings",
  );
  assert.equal(
    taskbarTasks("a.exe", "C:/x y", false)[0].arguments,
    '"C:/x y" --settings',
  );
});

test("mouse speed replaces the old slow setting and changes real timing", () => {
  assert.equal(mouseSpeed({ slow: true }), "slow");
  assert.equal(mouseSpeed({}), "fast");
  assert.equal(mouseSpeed({ slow: true, mouseSpeed: "instant" }), "instant");
  assert.equal(mouseSpeed({ mouseSpeed: "constructor" }), "fast");
  const time = (name) => {
    const pace = pointerPace({ mouseSpeed: name });
    return pace.virtual * pace.step + pace.approach * pace.approachStep;
  };
  assert(time("slow") > time("normal"));
  assert(time("normal") > time("fast"));
  assert(time("fast") > time("instant"));
});

test("new settings are saved, validated and kept by older callers", () => {
  const prefs = { provider: "chatgpt", model: "mock", preferences: "" };
  const saved = saveConfig(
    { slow: true },
    {
      ...prefs,
      mouseSpeed: "normal",
      modelSpeed: "fastest",
      keepFocus: "off",
    },
    {},
    {},
  );
  assert.equal(saved.mouseSpeed, "normal");
  assert.equal(saved.slow, false);
  const kept = saveConfig(saved, prefs, {}, {});
  assert.equal(kept.mouseSpeed, "normal");
  assert.equal(kept.modelSpeed, "fastest");
  assert.equal(kept.keepFocus, "off");
  const bad = saveConfig(
    {},
    { ...prefs, mouseSpeed: "warp", modelSpeed: "x", keepFocus: "x" },
    {},
    {},
  );
  assert.equal(bad.mouseSpeed, "fast");
  assert.equal(bad.modelSpeed, "default");
  assert.equal(bad.keepFocus, "automatic");
});

test("theme accepts colors or reset, warns on contrast and never prompts", () => {
  const step = { action: "theme", color: "yellow", bg: "#000" };
  assert.deepEqual(validate([step]), [step]);
  validate([{ action: "theme", text: "reset" }]);
  for (const bad of [
    { action: "theme" },
    { action: "theme", text: "red" },
    { action: "theme", color: "url(x)" },
    { action: "theme", bg: "red;position:fixed" },
  ])
    assert.throws(() => validate([bad]));
  assert.equal(evaluateStep(step).decision, "allow");
  assert.equal(Math.round(contrast("white", "black")), 21);
  assert.equal(contrast("transparent", "black"), null);
  const first = applyTheme(null, step);
  assert.doesNotMatch(first.note, /hard to read/);
  // A later change keeps the other color.
  const next = applyTheme(first.theme, { action: "theme", color: "#111" });
  assert.deepEqual(next.theme, { color: "#111", bg: "#000" });
  assert.match(next.note, /hard to read/);
  assert.equal(
    applyTheme(next.theme, { action: "theme", text: "reset" }).theme,
    null,
  );
});

test("the countdown is translated with its number", () => {
  assert.match(
    translate("ko", "Continues in {seconds} s", { seconds: 4 }),
    /4초/,
  );
});
