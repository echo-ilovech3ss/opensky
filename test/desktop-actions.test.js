const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { validate } = require("../app/commands");
const {
  buildFrameMarks,
  findMacApp,
  formatHitNote,
  formatStateDiff,
  formatUiContext,
  isPersistentMark,
  resolveTarget,
  scrollCenterPoint,
  summarizeStep,
  toScreenPoint,
  windowRect,
} = require("../app/desktop");
const { Gemini } = require("../app/gemini");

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

test("validate accepts universal apps, https URLs, drags, window presets, and rich overlays", () => {
  validate([
    { action: "open", text: "Adobe Illustrator" },
    { action: "open", text: "Photo Booth" },
    { action: "open", text: "Zen Browser" },
    { action: "open", text: "T3 Code (Nightly)" },
    { action: "open", text: "https://excalidraw.com" },
    { action: "open", text: "https://youtube.com", app: "Zen" },
    { action: "window", preset: "top_left", app: "Zen" },
    { action: "ui_tree", app: "Zen" },
  ]);

  validate([
    {
      action: "drag",
      x: 200,
      y: 200,
      x2: 450,
      y2: 450,
      modifiers: ["shift"],
      frames: 16,
    },
    {
      action: "drag_path",
      points: [
        { x: 100, y: 100 },
        { x: 150, y: 140 },
        { x: 220, y: 120 },
      ],
    },
    { action: "press", text: "down", repeat: 4 },
    { action: "press", text: "primary+`" },
    { action: "press", text: "f12" },
    { action: "clear", id: "clock-hud" },
  ]);

  validate([
    {
      action: "label",
      x: 500,
      y: 120,
      emoji: "✊",
      size: "hero",
      variant: "banner",
      color: "#ef4444",
      bg: "transparent",
    },
    {
      action: "circle",
      x: 500,
      y: 500,
      r: 120,
      color: "#22c55e",
      strokeWidth: 4,
      text: "Dial",
    },
    {
      action: "arrow",
      x: 300,
      y: 700,
      x2: 650,
      y2: 280,
      color: "#f59e0b",
      text: "Check here",
    },
    {
      action: "draw",
      id: "swiss-clock",
      shapes: [
        { type: "circle", x: 500, y: 500, r: 150, color: "#fff", fill: "#111" },
        { type: "line", x: 500, y: 500, x2: 500, y2: 390, color: "#fff" },
        { type: "path", d: "M 500 500 L 580 500 Z", color: "#ef4444" },
        { type: "text", x: 500, y: 690, text: "12:15", size: 22 },
      ],
    },
    {
      action: "widget",
      id: "scoreboard",
      x: 820,
      y: 180,
      w: 240,
      title: "Swiss Clock",
      badge: "Step 2/4",
      text: "Ryan 2 • Luke 1",
      items: [
        { text: "Create square canvas", done: true },
        { text: "Shift-drag outer circle", done: false },
      ],
      shapes: [{ type: "circle", x: 500, y: 500, r: 300, color: "#fff" }],
    },
  ]);
});

test("validate rejects unsafe open targets, invalid shapes, CSS injection, and out-of-range drags", () => {
  for (const bad of [
    { action: "open", text: "../Documents" },
    { action: "open", text: "-rf" },
    { action: "open", text: "constructor" },
    { action: "open", text: "file:///etc/passwd" },
    { action: "open", text: "javascript:alert(1)" },
    { action: "drag", x: 100, y: 100, x2: 1200, y2: 200 },
    { action: "drag", x: 100, y: 100, x2: 200, y2: 200, modifiers: ["bogus"] },
    { action: "drag_path", points: [{ x: 10, y: 10 }] },
    { action: "press", text: "down", repeat: 99 },
    { action: "window", preset: "everywhere" },
    { action: "label", x: 500, y: 500, text: "Hi", color: "red;url(x)" },
    {
      action: "draw",
      shapes: [{ type: "path", d: "M 0 0; alert(1)" }],
    },
    { action: "clear", id: "../bad" },
    { action: "open", text: "https://youtube.com", app: "../bad" },
  ]) {
    assert.throws(() => validate([bad]), JSON.stringify(bad));
  }
  assert.throws(() =>
    validate(
      Array.from({ length: 12 }, () => ({ action: "open", text: "Zen" })),
    ),
  );
});

test("windowRect, toScreenPoint, and isPersistentMark compute expected layout and persistence", () => {
  const wa = { x: 0, y: 25, width: 1600, height: 975 };
  assert.deepEqual(windowRect({ preset: "left" }, wa), {
    x: 0,
    y: 25,
    width: 800,
    height: 975,
  });
  assert.deepEqual(windowRect({ preset: "bottom_right" }, wa), {
    x: 800,
    y: 513,
    width: 800,
    height: 487,
  });
  assert.deepEqual(windowRect({ x: 100, y: 100, w: 500, h: 400 }, wa), {
    x: 160,
    y: 123,
    width: 800,
    height: 390,
  });
  assert.deepEqual(
    toScreenPoint(
      { x: 100, y: 50, width: 1000, height: 500 },
      { x: 500, y: 500 },
    ),
    { x: 600, y: 300 },
  );
  assert.equal(
    isPersistentMark({ action: "label", x: 10, y: 10, text: "a" }),
    false,
  );
  assert.equal(
    isPersistentMark({ action: "widget", id: "hud", x: 10, y: 10 }),
    true,
  );
  assert.equal(
    isPersistentMark({ action: "draw", x: 0, y: 0, shapes: [] }),
    true,
  );
  assert.equal(
    isPersistentMark({ action: "label", id: "pin1", ttl: 3000 }),
    false,
  );
  assert.equal(isPersistentMark({ action: "box", persist: true }), true);
});

test("findMacApp discovers nested, aliased, and newest-version app bundles without shell execution", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-apps-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(
    path.join(root, "Adobe Illustrator 2025", "Adobe Illustrator.app"),
    {
      recursive: true,
    },
  );
  fs.mkdirSync(
    path.join(root, "Adobe Premiere Pro 2026", "Adobe Premiere Pro 2026.app"),
    {
      recursive: true,
    },
  );
  fs.mkdirSync(
    path.join(root, "Adobe Premiere Pro 2027", "Adobe Premiere Pro 2027.app"),
    {
      recursive: true,
    },
  );
  fs.mkdirSync(path.join(root, "Photo Booth.app"));
  fs.mkdirSync(path.join(root, "Zen.app"));
  fs.mkdirSync(path.join(root, "Visual Studio Code.app"));
  fs.mkdirSync(path.join(root, "T3 Code (Nightly).app"));
  assert.equal(
    findMacApp("Photo Booth", [root]),
    path.join(root, "Photo Booth.app"),
  );
  assert.equal(findMacApp("Zen Browser", [root]), path.join(root, "Zen.app"));
  assert.equal(
    findMacApp("VS Code", [root]),
    path.join(root, "Visual Studio Code.app"),
  );
  assert.equal(
    findMacApp("T3 Code", [root]),
    path.join(root, "T3 Code (Nightly).app"),
  );
  assert.equal(
    findMacApp("Premiere Pro", [root]),
    path.join(root, "Adobe Premiere Pro 2027", "Adobe Premiere Pro 2027.app"),
  );
  assert.equal(
    findMacApp("Illustrator", [root]),
    path.join(root, "Adobe Illustrator 2025", "Adobe Illustrator.app"),
  );
  assert.equal(findMacApp("NonExistentApp", [root]), null);
});

test("Gemini pointing request permits rich markers while still blocking clicks", async (t) => {
  const actions = [];
  const errors = [];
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
      error: (e) => errors.push(e),
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => actions.push(steps),
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  await bot.ask("Highlight the Play button.");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          id: "c1",
          name: "desktop",
          args: {
            steps: [{ action: "circle", x: 400, y: 300, r: 45, text: "Play" }],
          },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(actions.length, 1);
  assert.equal(actions[0][0].action, "circle");
  assert.deepEqual(errors, []);

  await bot.ask("Highlight the Play button.");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          id: "c2",
          name: "desktop",
          args: { steps: [{ action: "click", x: 400, y: 300 }] },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.match(errors[0], /pointing request/);
});

test("formatUiContext and Gemini preserve recent action history and live AX UI elements across turns and reconnects", async (t) => {
  const history = [];
  const tree = {
    app: "Zen",
    window: "YouTube - Zen",
    windows: ["YouTube - Zen", "Problem loading page - Little Zen"],
    elements: [
      { r: "button", t: "New Tab", x: 915, y: 212, w: 161, h: 31 },
      { r: "combobox", t: "Search...", x: 915, y: 87, w: 150, h: 31 },
    ],
  };
  const formatted = formatUiContext(tree, [
    {
      request: "Open YouTube in a new tab",
      summary: summarizeStep({ action: "press", text: "primary+t" }),
      result: "Executed",
      app: "Zen",
      window: "YouTube - Zen",
    },
  ]);
  assert.match(formatted, /Active app: Zen \| Focused window: "YouTube - Zen"/);
  assert.match(
    formatted,
    /Other open windows of Zen: "Problem loading page - Little Zen"/,
  );
  assert.match(formatted, /button "New Tab" \(915,212\)/);
  assert.match(formatted, /Open YouTube in a new tab/);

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
      error: () => {},
      frame: async () => "data:image/jpeg;base64,AA==",
      context: async () => formatUiContext(tree, history),
      getHistory: () => formatUiContext(tree, history),
      recordHistory: (request, steps, result) =>
        history.push({
          request,
          summary: steps.map(summarizeStep).join(", "),
          result,
          app: tree.app,
          window: tree.window,
        }),
      act: async () => "Clicked New Tab",
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws1 = bot.ws;
  ws1.open();
  ws1.message({ setupComplete: {} });
  await ready;

  assert.match(
    ws1.sent[0].setup.systemInstruction.parts[0].text,
    /button "New Tab" \(915,212\)/,
  );

  await bot.ask("Click New Tab");
  const askText = ws1.sent
    .at(-1)
    .clientContent.turns[0].parts.find((p) => p.text).text;
  assert.match(askText, /Click New Tab/);
  assert.match(askText, /\[Desktop Context\]/);

  ws1.message({
    toolCall: {
      functionCalls: [
        {
          id: "ax-1",
          name: "desktop",
          args: { steps: [{ action: "click", x: 915, y: 212 }] },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const toolOut =
    ws1.sent.at(-1).toolResponse.functionResponses[0].response.output;
  assert.match(toolOut, /Clicked New Tab/);
  assert.match(toolOut, /\[Desktop Context\]/);
  assert.match(toolOut, /click\(915,212\)/);

  // Simulate an interrupt + reconnect and verify recent action history survives in setup()
  bot.streaming = true;
  bot.speaking = true;
  bot.interrupt();
  const ws2 = bot.ws;
  assert.notEqual(ws2, ws1);
  ws2.open();
  assert.match(
    ws2.sent[0].setup.systemInstruction.parts[0].text,
    /Click New Tab.*click\(915,212\)/,
  );
});

test("Gemini forwards live PCM voice audio chunks, stops audio on barge-in, and validates font styles", async (t) => {
  validate([
    {
      action: "label",
      x: 500,
      y: 200,
      text: "Yes, I can hear you",
      font: "handwriting",
      size: "xl",
      variant: "banner",
      color: "#ef4444",
      bg: "transparent",
    },
    {
      action: "draw",
      shapes: [
        {
          type: "text",
          x: 500,
          y: 500,
          text: "Handwritten note",
          font: "handwriting",
        },
      ],
    },
  ]);
  assert.throws(() =>
    validate([{ action: "label", x: 100, y: 100, text: "Hi", font: "comic" }]),
  );

  const spoken = [];
  let stopped = 0;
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
      error: () => {},
      speak: (chunks) => spoken.push(...chunks),
      stopAudio: () => stopped++,
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => "",
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  await bot.ask("Say hello");
  const pcm = Buffer.alloc(640).toString("base64");
  ws.message({
    serverContent: {
      modelTurn: {
        parts: [
          { inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm } },
        ],
      },
      outputTranscription: { text: "Hello there!" },
    },
  });
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].rate, 24000);
  assert.equal(spoken[0].data, pcm);
  ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  assert.equal(stopped, 1);
});

test("validate normalizes common Gemini field aliases and Gemini self-corrects Invalid text without dropping the socket", async (t) => {
  const normalized = validate([
    { action: "open", app: "Zen" },
    { action: "press", key: "primary+t" },
    { action: "label", x: 500, y: 500, title: "Hello" },
    { action: "scroll", app: "Zen", x: 500, y: 500, dy: 500 },
  ]);
  assert.equal(normalized[0].text, "Zen");
  assert.equal(normalized[1].text, "primary+t");
  assert.equal(normalized[2].text, "Hello");

  const chords = validate([
    { action: "press", text: "w", modifiers: ["primary"] },
    { action: "press", key: "q", modifiers: ["command"] },
    { action: "press", text: "t", modifiers: ["cmd", "shift"] },
    { action: "press", text: "primary+w", modifiers: ["primary"] },
    { action: "press", text: "cmd w" },
  ]);
  assert.deepEqual(
    chords.map((c) => c.text),
    ["primary+w", "primary+q", "primary+shift+t", "primary+w", "primary+w"],
  );

  const errors = [];
  const actions = [];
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
      error: (e) => errors.push(e),
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => actions.push(steps),
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  await bot.ask("Type hello");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          id: "bad-text",
          name: "desktop",
          args: { steps: [{ action: "type", text: "" }] },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(actions, []);
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  assert.match(
    ws.sent.at(-1).toolResponse.functionResponses[0].response.output,
    /Validation error \(Invalid text\)/,
  );
});

test("zoom_inspect validates regions, attaches closeup JPEG in toolResponse, and hit-test/state diff report exact click targets", async (t) => {
  validate([{ action: "zoom_inspect", x: 100, y: 120, w: 300, h: 240 }]);
  assert.throws(() =>
    validate([{ action: "zoom_inspect", x: 900, y: 120, w: 300, h: 240 }]),
  );

  const hitNote = formatHitNote(
    { action: "click", x: 753, y: 119 },
    {
      app: "Google Chrome",
      hit: { r: "button", t: "Google Translate", x: 753, y: 119 },
    },
  );
  assert.equal(
    hitNote,
    'click(753,119) hit [Google Chrome] button "Google Translate" (center 753,119)',
  );

  const sameTabDiff = formatStateDiff(
    {
      app: "Google Chrome",
      window: "YouTube",
      url: "https://www.youtube.com/",
      tabs: ["YouTube"],
    },
    {
      app: "Google Chrome",
      window: "WhatsApp",
      url: "https://web.whatsapp.com/",
      tabs: ["WhatsApp"],
    },
  );
  assert.match(sameTabDiff, /SAME tab navigated, NO new tab/);
  assert.match(sameTabDiff, /URL changed: https:\/\/web\.whatsapp\.com\//);

  const newTabDiff = formatStateDiff(
    { app: "Zen", window: "YouTube", tabs: ["YouTube"] },
    { app: "Zen", window: "WhatsApp", tabs: ["YouTube", "WhatsApp"] },
  );
  assert.match(newTabDiff, /Tabs: 1 -> 2 \(new tab opened\)/);

  const ctx = formatUiContext({
    app: "Google Chrome",
    window: "WhatsApp",
    url: "https://web.whatsapp.com/",
    tabs: ["YouTube", "WhatsApp"],
    focused: { r: "textarea", t: "Search or start a new chat", x: 180, y: 165 },
    elements: [
      { r: "textarea", t: "Search or start a new chat", x: 180, y: 165 },
    ],
  });
  assert.match(ctx, /URL: https:\/\/web\.whatsapp\.com\//);
  assert.match(ctx, /Visible browser tabs \(2\): "YouTube", "WhatsApp"/);
  assert.match(
    ctx,
    /Focused UI element: textarea "Search or start a new chat" \(180,165\)/,
  );

  let zoom = null;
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
      error: () => {},
      frame: async () => "data:image/jpeg;base64,QUFB",
      takeZoomImage: () => {
        const z = zoom;
        zoom = null;
        return z;
      },
      act: async (steps) => {
        if (steps[0].action === "zoom_inspect") zoom = "Wk9PTQ==";
        return "Zoomed closeup";
      },
    },
    FakeSocket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  ws.message({ setupComplete: {} });
  await ready;

  await bot.ask("Click Search in WhatsApp");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          id: "z1",
          name: "desktop",
          args: {
            steps: [{ action: "zoom_inspect", x: 0, y: 100, w: 350, h: 250 }],
          },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const parts = ws.sent.at(-1).toolResponse.functionResponses[0].parts;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].inlineData.data, "QUFB");
  assert.equal(parts[1].inlineData.data, "Wk9PTQ==");
});

test("Set-of-Marks target numbering, element alias, resolveTarget, and buildFrameMarks work cleanly", () => {
  const steps = validate([
    { action: "click", target: 2 },
    { action: "move", element: 1 },
    { action: "double_click", target: 3 },
  ]);
  assert.equal(steps[0].target, 2);
  assert.equal(steps[1].target, 1);
  assert.equal(steps[2].target, 3);
  assert.throws(() => validate([{ action: "click", target: 0 }]));
  assert.throws(() => validate([{ action: "click", target: 3000 }]));

  const tree = {
    app: "Zen",
    window: "WhatsApp",
    elements: [
      { r: "button", t: "New Tab", x: 915, y: 212, w: 160, h: 30 },
      {
        r: "search",
        t: "Search or start a new chat",
        x: 180,
        y: 165,
        w: 220,
        h: 32,
      },
    ],
  };
  assert.equal(resolveTarget(tree, 2).t, "Search or start a new chat");
  assert.equal(resolveTarget(tree, 99), null);
  const marks = buildFrameMarks(tree);
  assert.deepEqual(marks, [
    { id: 1, x: 915, y: 212, w: 160, h: 30 },
    { id: 2, x: 180, y: 165, w: 220, h: 32 },
  ]);
  const ctx = formatUiContext(tree);
  assert.match(ctx, /#1 button "New Tab" \(915,212\)/);
  assert.match(ctx, /#2 search "Search or start a new chat" \(180,165\)/);
  assert.match(ctx, /Text inputs & message boxes.*#2 search/);
  assert.equal(
    summarizeStep({ action: "click", target: 2, x: 180, y: 165 }),
    "click(#2 @ 180,165)",
  );
  const bigTree = {
    app: "T3 Code",
    offscreenAbove: 4,
    offscreenBelow: 12,
    elements: [
      { r: "button", t: "Compact Mode", x: 842, y: 52, w: 24, h: 24 },
      { r: "button", t: "Other", x: 200, y: 200, w: 40, h: 24 },
      { r: "textarea", t: "Message chat", x: 674, y: 803, w: 500, h: 60 },
    ],
  };
  const bigMarks = buildFrameMarks(bigTree, 1);
  assert.deepEqual(
    bigMarks.map((m) => m.id),
    [1, 3],
  );
  const bigCtx = formatUiContext(bigTree);
  assert.match(bigCtx, /Sidebar & layout controls: #1 button "Compact Mode"/);
  assert.match(bigCtx, /Off-screen scrollable items: 4 above, 12 below/);
  assert.match(
    bigCtx,
    /Text inputs & message boxes.*#3 textarea "Message chat"/,
  );
});

test("resolveTargetByText matches exact, substring, and token overlap without off-by-one errors", () => {
  const { resolveTargetByText } = require("../app/desktop");
  const tree = {
    elements: [
      { r: "group", t: "Everything I Hate About T3 Code", x: 100, y: 100 },
      {
        r: "link",
        t: "Everything I Hate About T3 Code 51 minutes",
        x: 272,
        y: 363,
      },
      { r: "link", t: "Muse Glimmer 1.5 vs Qwen 4", x: 722, y: 382 },
      { r: "textarea", t: "Message EC2-hosted Skydive models", x: 642, y: 736 },
    ],
  };
  const steps = validate([
    { action: "click", match: "Everything I Hate About T3 Code" },
    { action: "move", match: "Message EC2" },
  ]);
  assert.equal(steps.length, 2);
  const hit = resolveTargetByText(tree, "Everything I Hate About T3 Code");
  assert.equal(hit.id, 2);
  assert.equal(hit.x, 272);
  const partial = resolveTargetByText(tree, "Message EC2");
  assert.equal(partial.id, 4);
  assert.equal(resolveTargetByText(tree, "nonexistent control"), null);
});

test("scrollCenterPoint moves off sidebars/toolbars and Gemini refreshes context before capturing Set-of-Marks frame", async (t) => {
  const bounds = { x: 0, y: 0, width: 1800, height: 1169 };
  // Cursor on Zen right sidebar (x=915/1000) moves to main content viewport
  assert.deepEqual(scrollCenterPoint(bounds, { x: 1647, y: 408 }), {
    x: 810,
    y: 585,
  });
  // Cursor on top toolbar (y=60/1000) moves to main content viewport
  assert.deepEqual(scrollCenterPoint(bounds, { x: 900, y: 70 }), {
    x: 810,
    y: 585,
  });
  // Cursor already inside main webpage viewport stays put
  assert.equal(scrollCenterPoint(bounds, { x: 800, y: 500 }), null);

  const order = [];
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
      error: () => {},
      context: async () => {
        order.push("context");
        return '[Desktop Context]\n#1 link "Video" (400,500)';
      },
      frame: async () => {
        order.push("frame");
        return "data:image/jpeg;base64,QUFB";
      },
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

  await bot.ask("Click Video");
  assert.deepEqual(order.slice(-2), ["context", "frame"]);

  order.length = 0;
  ws.message({
    toolCall: {
      functionCalls: [
        {
          id: "sync-1",
          name: "desktop",
          args: { steps: [{ action: "scroll", dy: 500 }] },
        },
      ],
    },
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order.slice(-2), ["context", "frame"]);
});
