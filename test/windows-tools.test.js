const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openWinApp } = require("../app/win-ui");
const { describeStep, formatUiContext } = require("../app/desktop");
const { programs, validate } = require("../app/commands");
const { arrangeTree, landedOn } = require("../app/targets");
const { languageInstructions } = require("../app/languages");
const { evaluateStep } = require("../app/safeguards");

const none = "App not running: x. Start it with open.";
function setup({ open = [], appears = null, apps = [], after = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  fs.writeFileSync(path.join(dir, "Zen.lnk"), "");
  fs.writeFileSync(path.join(dir, "Zen Private Browsing.lnk"), "");
  const started = [];
  let waits = 0;
  return {
    started,
    open: (name, more = {}) =>
      openWinApp(name, {
        start: async (target) => started.push(target),
        dirs: [dir],
        apps: async () => apps,
        wait: async () => waits++,
        tries: 4,
        arrange: async ({ preset, app, strict }) => {
          assert.equal(preset, "focus");
          assert.equal(strict, true);
          if (started.length && appears && waits >= after) open.push(appears);
          return open.includes(app.replace(/ browser$/, ""))
            ? `Switched to ${app}: "A page"`
            : none;
        },
        ...more,
      }).finally(() => fs.rmSync(dir, { recursive: true, force: true })),
  };
}

test("opening an app that is already open brings it forward instead", async () => {
  const s = setup({ open: ["zen"] });
  assert.match(await s.open("zen browser"), /^Switched to .*already open/);
  assert.deepEqual(s.started, []);
});

test("opening an app starts its shortcut and reports the window it got", async () => {
  const s = setup({ appears: "zen", after: 2 });
  assert.match(await s.open("zen"), /^Opened zen/);
  assert.equal(s.started.length, 1);
  assert.equal(path.basename(s.started[0]), "Zen.lnk");
});

test("Store apps, slow apps and unknown apps give an honest answer", async () => {
  const apps = [
    {
      stem: "calculator",
      name: "Calculator",
      full: "shell:AppsFolder\\Calc!App",
    },
  ];
  const calc = setup({ apps });
  assert.match(
    await calc.open("calculator", { fallback: "calc.exe" }),
    /^Started Calculator\. Its window is not there yet/,
  );
  assert.deepEqual(calc.started, ["shell:AppsFolder\\Calc!App"]);
  const missing = setup();
  assert.equal(await missing.open("qqqq"), "");
  assert.deepEqual(missing.started, []);
});

test("no built-in Windows entry is a bare word that opens a folder", () => {
  for (const [name, [, target]] of Object.entries(programs))
    if (target) assert.match(target, /\.exe$|:$|^https:/, name);
});

test("the bubble says what happens in plain words", () => {
  const long = "word ".repeat(60).trim();
  assert.equal(
    describeStep({ action: "type", text: long }),
    `Typing “${long}”`,
  );
  assert.equal(describeStep({ action: "open", text: "zen" }), "Opening Zen");
  assert.equal(
    describeStep({ action: "window", preset: "focus", app: "T3 Code" }),
    "Switching to T3 Code",
  );
  assert.equal(
    describeStep({ action: "press", text: "alt+tab", repeat: 2 }),
    "Pressing Alt + Tab × 2",
  );
  assert.equal(describeStep({ action: "click", x: 1, y: 2 }), "Clicking");
});

test("the taskbar has its own list and stays out of the page's list", () => {
  const tree = arrangeTree({
    app: "zen",
    window: "Zen",
    elements: [
      {
        r: "taskbar",
        t: "Zen - 1 running window",
        x: 550,
        y: 981,
        w: 20,
        h: 30,
        rid: "t.1",
      },
      { r: "button", t: "Save", x: 100, y: 100, w: 20, h: 20, rid: "t.2" },
    ],
  });
  const text = formatUiContext(tree);
  assert.match(text, /Windows taskbar .*"Zen - 1 running window"/);
  assert.equal(text.match(/1 running window"/g).length, 1);
  assert.match(text, /button "Save"/);
});

test("a nameless layer over a text box does not block clicking it", () => {
  const box = {
    r: "input",
    t: "Message",
    x: 500,
    y: 700,
    w: 300,
    h: 60,
    rid: "1",
  };
  const tree = { app: "T3 Code", elements: [box] };
  const layer = { r: "group", t: "", x: 500, y: 700, w: 400, h: 90, rid: "2" };
  assert.equal(landedOn(box, { app: "T3 Code", hit: layer }, tree), true);
  assert.equal(landedOn(box, { app: "zen", hit: layer }, tree), false);
  const button = { ...layer, r: "button", t: "Close" };
  assert.equal(landedOn(box, { app: "T3 Code", hit: button }, tree), false);
});

test("an accent does not change the reply language", () => {
  const rule = languageInstructions("auto", "en-US");
  assert.match(rule, /never by the accent/);
  assert.match(rule, /Until you are sure, use American English/);
});

test("the Windows key is not taken for Ctrl in the safety rules", () => {
  const ctx = {
    platform: "win32",
    activeApp: "slack",
    tree: { app: "slack", focused: { r: "input", t: "Message" }, elements: [] },
  };
  const press = (text) => evaluateStep({ action: "press", text }, ctx).decision;
  assert.equal(press("meta+d"), "allow");
  assert.equal(press("primary+enter"), "confirm");
});

test("Alt+Tab twice means two windows back, not there and back again", () => {
  const press = (text, more) => ({ action: "press", text, ...more });
  const [one, ...rest] = validate([
    press("alt+Tab", { modifiers: ["alt"], repeat: 1 }),
    press("alt+tab"),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(one.repeat, 2);
  assert.equal(validate([press("tab"), press("tab")]).length, 2);
  assert.equal(
    validate([press("alt+tab"), press("enter"), press("alt+tab")]).length,
    3,
  );
});

test("copy_text validates, describes, and is allowed without coordinates", () => {
  const [step] = validate([{ action: "copy_text", text: "i_am_sam299" }]);
  assert.deepEqual(step, { action: "copy_text", text: "i_am_sam299" });
  assert.throws(() => validate([{ action: "copy_text" }]), /Invalid text/);
  assert.throws(
    () => validate([{ action: "copy_text", text: "" }]),
    /Invalid text/,
  );
  assert.equal(describeStep(step), "Copying text");
  assert.equal(evaluateStep(step, { platform: "win32" }).decision, "allow");
  const [paste] = validate([{ action: "paste" }]);
  assert.deepEqual(paste, { action: "paste" });
  assert.equal(describeStep(paste), "Pasting");
  assert.equal(evaluateStep(paste, { platform: "win32" }).decision, "allow");
  assert.equal(evaluateStep(paste, { platform: "darwin" }).decision, "allow");
  assert.equal(validate([{ action: "window", preset: "close" }]).length, 1);
});

test("saveConfig persists trimmed micId and speakerId and preserves them when omitted", () => {
  const { saveConfig, defaults } = require("../app/providers");
  const base = { provider: "gemini", models: {} };
  const fakeStorage = {
    isEncryptionAvailable: () => false,
  };
  const saved = saveConfig(
    base,
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      micId: "  mic-123  ",
      speakerId: "  spk-456  ",
    },
    fakeStorage,
    { GEMINI_API_KEY: "test-key" },
  );
  assert.equal(saved.micId, "mic-123");
  assert.equal(saved.speakerId, "spk-456");
  const kept = saveConfig(
    saved,
    { provider: "gemini", model: defaults.gemini, preferences: "" },
    fakeStorage,
    { GEMINI_API_KEY: "test-key" },
  );
  assert.equal(kept.micId, "mic-123");
  assert.equal(kept.speakerId, "spk-456");
  const cleared = saveConfig(
    kept,
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      micId: "",
      speakerId: "",
    },
    fakeStorage,
    { GEMINI_API_KEY: "test-key" },
  );
  assert.equal(cleared.micId, "");
  assert.equal(cleared.speakerId, "");
});
