// Windows UI Automation (UIA), window management and app discovery. The helper
// in app/win-uia.cs does the reading, so Windows gets the same grounding, hit
// testing and window tiling that macOS gets from ax-tree and JXA.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { windowRect } = require("./desktop");
const { arrangeTree } = require("./targets");

function parseJsonObject(stdout) {
  const raw = String(stdout || "").trim();
  if (!raw || raw === "null") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// The helper compiles once and then answers in milliseconds. PowerShell reads
// its source and every request from stdin, so nothing chosen by the model is
// ever part of a command.
class UiaHelper {
  constructor({ launch = launchHelper, startTimeout = 12000 } = {}) {
    this.launch = launch;
    this.startTimeout = startTimeout;
    this.next = 1;
    this.waiting = new Map();
    this.failures = 0;
  }
  start() {
    if (this.ready) return this.ready;
    if (this.failures >= 4) return Promise.reject(Error("UI reader is off."));
    const child = (this.child = this.launch());
    let text = "";
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.drop(child, "did not start"),
        this.startTimeout,
      );
      this.settleStart = (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
    });
    this.ready.catch(() => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      text += chunk;
      let end;
      while ((end = text.indexOf("\n")) >= 0) {
        const message = parseJsonObject(text.slice(0, end));
        text = text.slice(end + 1);
        if (!message) continue;
        if (message.ready) {
          this.settleStart?.();
          continue;
        }
        const entry = this.waiting.get(message.id);
        if (!entry) continue;
        this.waiting.delete(message.id);
        clearTimeout(entry.timer);
        this.failures = 0;
        if (message.error) entry.reject(Error(message.error));
        else entry.resolve(message.result ?? null);
      }
    });
    child.stdin.on("error", () => {});
    child.on("error", (e) => this.drop(child, e.message));
    child.on("exit", () => this.drop(child, "stopped"));
    return this.ready;
  }
  drop(child, reason) {
    if (this.child !== child) return;
    this.failures++;
    this.child = this.ready = null;
    const error = Error("UI reader " + reason);
    this.settleStart?.(error);
    for (const entry of this.waiting.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.waiting.clear();
    try {
      child.kill();
    } catch {}
  }
  async ask(request, timeout) {
    await this.start();
    const child = this.child;
    if (!child) throw Error("UI reader stopped");
    const id = this.next++;
    return new Promise((resolve, reject) => {
      // A frozen app can block UI Automation forever. Replace the helper.
      const timer = setTimeout(() => {
        this.drop(child, "timed out");
        this.start().catch(() => {});
      }, timeout);
      this.waiting.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ ...request, id }) + "\n");
    });
  }
  close() {
    const child = this.child;
    if (!child) return;
    this.drop(child, "closed");
    this.failures = 0;
  }
}

function launchHelper() {
  const code = fs.readFileSync(path.join(__dirname, "win-uia.cs"), "utf8");
  const child = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      "Add-Type -AssemblyName System.Runtime.WindowsRuntime;$c=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()));" +
        "Add-Type -TypeDefinition $c -ReferencedAssemblies UIAutomationClient,UIAutomationTypes,WindowsBase,System.Web.Extensions,System.Drawing,System.Runtime.WindowsRuntime;" +
        "[SkyUia]::Run()",
    ],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  );
  child.stdin.write(Buffer.from(code).toString("base64") + "\n");
  child.unref();
  for (const pipe of [child.stdin, child.stdout]) pipe.unref?.();
  return child;
}

const helper = new UiaHelper();
const warmWinUi = () =>
  process.platform === "win32"
    ? helper.start().catch(() => {})
    : Promise.resolve();
const closeWinUi = () => helper.close();
const area = (bounds) => ({
  x: Math.round(bounds.x || 0),
  y: Math.round(bounds.y || 0),
  w: Math.round(bounds.width || 1920),
  h: Math.round(bounds.height || 1080),
  self: process.pid,
});

// Bounds and points are physical pixels. Results use 0 to 1000.
async function readWinUiTree(bounds, targetApp = "", options = {}) {
  if (process.platform !== "win32" || !bounds) return null;
  try {
    const tree = await helper.ask(
      {
        op: "tree",
        ...area(bounds),
        app: String(targetApp || ""),
        hwnd: options.hwnd || 0,
        // Our own windows only count when one is asked for by handle.
        ...(options.hwnd ? { self: 0 } : {}),
        budget: 1500,
      },
      options.timeout || 3500,
    );
    return tree && arrangeTree(tree);
  } catch {
    return null;
  }
}

async function hitTestWinUi(bounds, point) {
  if (process.platform !== "win32" || !bounds || !point) return null;
  try {
    return await helper.ask(
      {
        op: "hit",
        ...area(bounds),
        px: Math.round(point.x),
        py: Math.round(point.y),
      },
      1200,
    );
  } catch {
    return null;
  }
}

const quietly = async (request, timeout, fallback) => {
  if (process.platform !== "win32") return fallback;
  try {
    return (await helper.ask(request, timeout)) ?? fallback;
  } catch {
    return fallback;
  }
};
// Switches to one exact tab without moving the pointer. False if it can't.
const selectWinUi = (rid) => quietly({ op: "select", rid }, 2000, false);
// Scrolls an item that exists further down into view. Returns how many exist.
const revealWinUi = (label, hwnd = 0) =>
  quietly({ op: "reveal", label: String(label), hwnd }, 3000, 0);
// Lines of [word, left, top, width, height] read from the picture itself.
const readWinText = (bounds) =>
  quietly({ op: "read", ...area(bounds) }, 5000, []);

async function runWinWindow(s, workArea, toPhysical = (rect) => rect) {
  if (process.platform !== "win32")
    return "Window tiling is not supported on this platform.";
  const preset = s.preset || s.text || "";
  let mode = "bounds";
  let rect = { x: 0, y: 0, width: 800, height: 600 };
  if (["hide", "minimize", "maximize", "focus", "close"].includes(preset))
    mode = preset;
  else {
    rect = windowRect(s, workArea);
    if (!rect) return "Unsupported window action";
    rect = toPhysical(rect);
  }
  try {
    let said = "";
    // "Zen Browser" and "VS Code" are not what those windows call themselves.
    for (const app of s.app ? appQueries(s.app) : [""]) {
      said = await helper.ask(
        { op: "window", mode, ...area(rect), app, strict: s.strict ? 1 : 0 },
        4000,
      );
      if (!/^App not running/.test(said || ""))
        return said || "Arranged window";
    }
    return `App not running: ${s.app}. Start it with open.`;
  } catch {
    return "Could not arrange window.";
  }
}

const winAppAliases = {
  vscode: "visual studio code",
  "vs code": "visual studio code",
  code: "visual studio code",
  terminal: "windows terminal",
  powershell: "powershell",
  cmd: "command prompt",
  explorer: "file explorer",
  files: "file explorer",
  zen: "zen",
  "zen browser": "zen",
  chrome: "google chrome",
  edge: "microsoft edge",
  notepad: "notepad",
  calculator: "calculator",
  calc: "calculator",
  settings: "ms-settings:",
  discord: "discord",
  spotify: "spotify",
  ae: "after effects",
  ps: "photoshop",
  pr: "premiere pro",
  premiere: "premiere pro",
  illustrator: "adobe illustrator",
};

function defaultWinShortcutDirs() {
  return [
    path.join(
      process.env.ProgramData || "C:\\ProgramData",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    ),
    path.join(
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    ),
  ];
}

// Other names for the same app, the likeliest first.
function appQueries(name) {
  const raw = String(name || "")
    .trim()
    .toLowerCase();
  if (!raw) return [];
  const known = Object.hasOwn(winAppAliases, raw) ? winAppAliases[raw] : "";
  const stripped = raw.replace(/\s+(?:app|browser|window)$/i, "").trim();
  return [...new Set([known.endsWith(":") ? "" : known, raw, stripped])].filter(
    Boolean,
  );
}

// Everything in the Start menu, with Store apps, which have no shortcut file.
let startApps = [];
let startAppsAt = 0;
let startAppsReading = null;
function readStartApps() {
  if (process.platform !== "win32") return Promise.resolve([]);
  if (startApps.length && Date.now() - startAppsAt < 300000)
    return Promise.resolve(startApps);
  startAppsReading ||= new Promise((resolve) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
      ],
      { windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 },
      (error, out) => {
        startAppsReading = null;
        try {
          startApps = [JSON.parse(out)]
            .flat()
            // Some entries are only links to a website.
            .filter((a) => a?.Name && a.AppID && !/^https?:/i.test(a.AppID))
            .map((a) => ({
              stem: String(a.Name).toLowerCase(),
              full: "shell:AppsFolder\\" + a.AppID,
              name: String(a.Name),
            }));
          startAppsAt = Date.now();
        } catch {}
        resolve(startApps);
      },
    );
  });
  return startAppsReading;
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Brings the app forward when it is open, and starts it when it is not.
// start(path) launches a shortcut, program or address. Returns "" when Windows
// has no such app, so the caller can try something else.
async function openWinApp(
  name,
  {
    start,
    fallback = null,
    dirs,
    apps = readStartApps,
    arrange = runWinWindow,
    wait = pause,
    tries = 16,
  },
) {
  const front = (app) => arrange({ preset: "focus", app, strict: true }, null);
  const missing = (said) => /^App not running|^Could not/.test(said || "");
  const open = await front(name);
  if (!missing(open))
    return /^Switched/.test(open)
      ? `${open}. It was already open. For another window, press primary+n`
      : open;
  const found =
    findWinAppMatch(name, dirs, await apps().catch(() => [])) || null;
  const target =
    found && (found.score >= 68 || !fallback) ? found.full : fallback;
  if (!target) return "";
  await start(target);
  const label =
    target === found?.full
      ? found.name || path.basename(target, path.extname(target))
      : name;
  for (let i = 0; i < tries; i++) {
    await wait(250);
    for (const app of new Set([name, label.toLowerCase()])) {
      const said = await front(app);
      if (/^Switched/.test(said)) return said.replace(/^Switched to/, "Opened");
    }
  }
  return `Started ${label}. Its window is not there yet, so wait and look. Do not open it again.`;
}

let cachedShortcuts = null;
let cachedShortcutsAt = 0;

function collectWinShortcuts(dirs = defaultWinShortcutDirs()) {
  const now = Date.now();
  if (dirs.length === 2 && cachedShortcuts && now - cachedShortcutsAt < 60000) {
    return cachedShortcuts;
  }
  const items = [];
  const scan = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) scan(full, depth + 1);
      else if (e.isFile() && /\.(lnk|exe)$/i.test(e.name)) {
        items.push({
          stem: path.basename(e.name, path.extname(e.name)).toLowerCase(),
          full,
        });
      }
    }
  };
  for (const d of dirs) scan(d, 0);
  if (dirs.length === 2) {
    cachedShortcuts = items;
    cachedShortcutsAt = now;
  }
  return items;
}

function findWinAppMatch(name, dirs = defaultWinShortcutDirs(), more = []) {
  const queries = appQueries(name);
  if (!queries.length) return null;
  let best = null;
  for (const item of [...collectWinShortcuts(dirs), ...more]) {
    if (/uninstall|help|readme|manual|update/i.test(item.stem)) continue;
    for (const q of queries) {
      let score = -1;
      if (item.stem === q) score = 100;
      else if (item.stem.startsWith(q + " ")) score = 82;
      else if (item.stem.startsWith(q)) score = 68;
      else if (item.stem.includes(" " + q) || item.stem.endsWith(q)) score = 54;
      else if (item.stem.includes(q)) score = 32;
      if (score > (best?.score ?? 0)) best = { ...item, score };
    }
  }
  return best;
}
const findWinApp = (name, dirs) => findWinAppMatch(name, dirs)?.full || null;

module.exports = {
  UiaHelper,
  warmWinUi,
  closeWinUi,
  readWinUiTree,
  hitTestWinUi,
  selectWinUi,
  revealWinUi,
  readWinText,
  runWinWindow,
  findWinApp,
  findWinAppMatch,
  openWinApp,
  readStartApps,
  collectWinShortcuts,
  winAppAliases,
  parseJsonObject,
};
