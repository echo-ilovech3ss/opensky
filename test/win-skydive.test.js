const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { validate } = require("../app/commands");
const { isFullAccess, runTerminal } = require("../app/shell-tool");
const { findWinApp, parseJsonObject } = require("../app/win-ui");
const { google } = require("../app/gemini-wire");
const { saveConfig } = require("../app/providers");

test("terminal command validates command/text, cwd, and timeoutMs", () => {
  const [a] = validate([
    { action: "terminal", text: "echo hi", cwd: ".", timeoutMs: 5000 },
  ]);
  assert.equal(a.action, "terminal");
  assert.equal(a.text, "echo hi");

  const [b] = validate([{ action: "terminal", command: "whoami" }]);
  assert.equal(b.text, "whoami");

  assert.throws(
    () => validate([{ action: "terminal", text: "echo", timeoutMs: 100 }]),
    /Invalid duration/,
  );
  assert.throws(() => validate([{ action: "terminal" }]), /Invalid text/);
});

test("shell-tool blocks by default and runs with audit log when Full Access Override is ON", async () => {
  assert.equal(isFullAccess({}, {}), false);
  assert.equal(isFullAccess({ fullAccess: true }, {}), true);
  assert.equal(isFullAccess({}, { OPENSKY_FULL_ACCESS: "1" }), true);

  const logs = [];
  const log = (kind, detail) => logs.push({ kind, detail });

  const blocked = await runTerminal("echo secret-test", {
    fullAccess: false,
    log,
  });
  assert.match(blocked, /Terminal blocked/);
  assert.equal(logs[0].kind, "terminal-blocked");

  const ok = await runTerminal(
    process.platform === "win32"
      ? "Write-Output 'OPENSKY_OK'"
      : "echo OPENSKY_OK",
    { fullAccess: true, log, timeoutMs: 8000 },
  );
  assert.match(ok, /exit=0/);
  assert.match(ok, /OPENSKY_OK/);
  assert.ok(logs.some((l) => l.kind === "full-access-terminal"));
  assert.ok(logs.some((l) => l.kind === "full-access-terminal-done"));
});

test("shell-tool respects AbortSignal cancellation", async () => {
  const ac = new AbortController();
  const cmd =
    process.platform === "win32" ? "Start-Sleep -Seconds 10" : "sleep 10";
  setTimeout(() => ac.abort(), 150);
  const out = await runTerminal(cmd, {
    fullAccess: true,
    signal: ac.signal,
    timeoutMs: 10000,
  });
  assert.match(out, /aborted/);
});

test("findWinApp resolves installed-style shortcuts and ignores uninstallers", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-winapp-"));
  try {
    fs.writeFileSync(path.join(tmp, "Visual Studio Code.lnk"), "");
    fs.writeFileSync(path.join(tmp, "Uninstall Visual Studio Code.lnk"), "");
    fs.writeFileSync(path.join(tmp, "Zen.lnk"), "");
    assert.equal(
      path.basename(findWinApp("vscode", [tmp])),
      "Visual Studio Code.lnk",
    );
    assert.equal(path.basename(findWinApp("zen browser", [tmp])), "Zen.lnk");
    assert.equal(findWinApp("nonexistent-xyz-app", [tmp]), null);
    assert.equal(parseJsonObject("null"), null);
    assert.deepEqual(parseJsonObject('{"app":"zen"}'), { app: "zen" });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("gemini-wire reflects Full Access Override state and platform hints", () => {
  const offWire = google(
    "AIzaFakeKeyForTest",
    "gemini-4-live",
    "",
    false,
    false,
  );
  const offPrompt = offWire.setup(null, "").setup.systemInstruction.parts[0]
    .text;
  assert.match(offPrompt, /Full Access Override: OFF/);

  const onWire = google("AIzaFakeKeyForTest", "gemini-4-live", "", false, true);
  const onPrompt = onWire.setup(null, "").setup.systemInstruction.parts[0].text;
  assert.match(onPrompt, /Full Access Override: ON/);
  if (process.platform === "win32") {
    assert.match(onPrompt, /F11/);
    assert.match(onPrompt, /taskbar/i);
  }
});

test("saveConfig persists fullAccess flag cleanly", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s, "utf8"),
    decryptString: (b) => b.toString("utf8"),
  };
  const saved = saveConfig(
    {},
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      preferences: "",
      fullAccess: true,
    },
    storage,
    {},
  );
  assert.equal(saved.fullAccess, true);
});

test("MemoryStore v2 supports key-based updates, dedup, ranked recall, and forget by key", () => {
  const { MemoryStore } = require("../app/memory");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-mem-v2-"));
  const file = path.join(tmp, "memory.json");
  try {
    const m = new MemoryStore(file);
    m.remember("Use Zen Browser", "site", "default_browser");
    const upd = m.remember("Use Firefox Browser", "site", "default_browser");
    assert.equal(upd.updated, true);
    assert.equal(m.stats().facts, 1);

    // Near-duplicate dedup within same tag
    m.remember("Prefer terminal commands during Rocket League", "gaming");
    const dup = m.remember(
      "Prefer terminal commands during Rocket League matches",
      "gaming",
    );
    assert.equal(dup.updated, true);
    assert.equal(m.stats().facts, 2);

    // Reload from disk and verify ranked recall + forget by key
    const r = new MemoryStore(file);
    const hits = r.recall("Rocket League terminal");
    assert.equal(hits.facts.length, 1);
    assert.match(hits.facts[0].text, /Rocket League/);

    const forgot = r.forget("default_browser");
    assert.equal(forgot.removed, 1);
    assert.equal(r.stats().facts, 1);

    // Forget also scrubs matching recent tasks so deleted secrets never leak back.
    r.remember("Temp secret TokenXYZ99", "secret", "temp_tok");
    r.recordTask("Remember temp_tok TokenXYZ99", "Saved TokenXYZ99");
    const scrubbed = r.forget("temp_tok");
    assert.equal(scrubbed.removed, 1);
    assert.equal(scrubbed.tasksRemoved, 1);
    assert.equal(/TokenXYZ99/.test(r.context()), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("motion helpers produce smooth eased drag and Catmull-Rom curve points", () => {
  const {
    easeInOutCubic,
    interpolateDrag,
    catmullRomPoints,
  } = require("../app/motion");
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(1), 1);
  assert.ok(easeInOutCubic(0.1) < 0.1);
  assert.ok(easeInOutCubic(0.9) > 0.9);
  const seg = interpolateDrag({ x: 0, y: 0 }, { x: 100, y: 200 }, 20);
  assert.equal(seg.length, 20);
  assert.deepEqual(seg.at(-1), { x: 100, y: 200 });
  const curved = catmullRomPoints(
    [
      { x: 0, y: 0 },
      { x: 50, y: 80 },
      { x: 100, y: 20 },
    ],
    4,
  );
  assert.equal(curved.length, 9);
  assert.deepEqual(curved[0], { x: 0, y: 0 });
  assert.deepEqual(curved.at(-1), { x: 100, y: 20 });
});
