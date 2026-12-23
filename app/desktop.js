const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { idOf, pickByLabel, rowName } = require("./targets");
const { aboutSite, inChat } = require("./sites");
const { boxNote } = require("./outcome");

const exec = promisify(execFile);

const overlayActions = [
  "label",
  "box",
  "circle",
  "line",
  "arrow",
  "draw",
  "widget",
];

function isPersistentMark(s) {
  return (
    s.persist === true ||
    s.ttl === 0 ||
    ((s.action === "draw" || s.action === "widget") && s.ttl == null) ||
    (typeof s.id === "string" && s.id.length > 0 && s.ttl == null)
  );
}

function toScreenPoint(bounds, p) {
  return {
    x:
      bounds.x +
      Math.min(bounds.width - 1, Math.round((p.x * bounds.width) / 1000)),
    y:
      bounds.y +
      Math.min(bounds.height - 1, Math.round((p.y * bounds.height) / 1000)),
  };
}

function scrollCenterPoint(bounds, cursor) {
  if (!bounds || !cursor || !bounds.width || !bounds.height) return null;
  const nx = ((cursor.x - bounds.x) * 1000) / bounds.width;
  const ny = ((cursor.y - bounds.y) * 1000) / bounds.height;
  // If cursor sits on a browser sidebar (e.g. Zen right sidebar x>820),
  // top toolbar/menu bar (y<140), or dock (y>920), move into the main viewport.
  if (nx < 80 || nx > 820 || ny < 140 || ny > 920) {
    return toScreenPoint(bounds, { x: 450, y: 500 });
  }
  return null;
}

function windowRect(s, workArea) {
  const { x, y, width: w, height: h } = workArea;
  const preset = s.preset || s.text;
  const hw = Math.round(w / 2);
  const hh = Math.round(h / 2);
  const map = {
    left: { x, y, width: hw, height: h },
    right: { x: x + hw, y, width: w - hw, height: h },
    top: { x, y, width: w, height: hh },
    bottom: { x, y: y + hh, width: w, height: h - hh },
    top_left: { x, y, width: hw, height: hh },
    top_right: { x: x + hw, y, width: w - hw, height: hh },
    bottom_left: { x, y: y + hh, width: hw, height: h - hh },
    bottom_right: { x: x + hw, y: y + hh, width: w - hw, height: h - hh },
    maximize: { x, y, width: w, height: h },
    center: {
      x: Math.round(x + w * 0.125),
      y: Math.round(y + h * 0.125),
      width: Math.round(w * 0.75),
      height: Math.round(h * 0.75),
    },
  };
  if (preset && Object.hasOwn(map, preset)) return map[preset];
  if (s.x != null && s.y != null && s.w != null && s.h != null) {
    return {
      x: Math.round(x + (s.x * w) / 1000),
      y: Math.round(y + (s.y * h) / 1000),
      width: Math.max(80, Math.round((s.w * w) / 1000)),
      height: Math.max(80, Math.round((s.h * h) / 1000)),
    };
  }
  return null;
}

function defaultMacAppDirs() {
  return [
    "/Applications",
    "/System/Applications",
    "/System/Applications/Utilities",
    path.join(os.homedir(), "Applications"),
  ];
}

const appAliases = {
  vscode: "visual studio code",
  "vs code": "visual studio code",
  code: "visual studio code",
  ae: "after effects",
  ps: "photoshop",
  pr: "premiere pro",
  premiere: "premiere pro",
  illustrator: "adobe illustrator",
  "zen browser": "zen",
  browser: "zen",
};

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function versionBoost(stem) {
  const m = /\b(20\d{2})\b/.exec(stem);
  return m ? Number(m[1]) / 100000 : 0;
}

function readBundleNames(bundlePath) {
  const plist = path.join(bundlePath, "Contents", "Info.plist");
  try {
    const raw = fs.readFileSync(plist, "utf8");
    const names = [];
    for (const key of ["CFBundleDisplayName", "CFBundleName"]) {
      const m = new RegExp(
        `<key>${key}</key>\\s*<string>([^<]{1,80})</string>`,
      ).exec(raw);
      if (m) names.push(m[1].trim().toLowerCase());
    }
    return names;
  } catch {
    return [];
  }
}

function scoreAppMatch(stem, query, extraNames = []) {
  const candidates = [stem, ...extraNames].filter(Boolean);
  const qNorm = query.trim().toLowerCase();
  const qWords = tokenize(qNorm).filter((w) => w !== "app" && w !== "browser");
  let best = -1;
  for (const cand of candidates) {
    let score = -1;
    if (cand === qNorm) score = 100;
    else if (cand.startsWith(qNorm + " ")) score = 82;
    else if (cand.startsWith(qNorm)) score = 68;
    else if (cand.includes(" " + qNorm + " ") || cand.endsWith(" " + qNorm))
      score = 54;
    else if (cand.includes(qNorm)) score = 32;
    else if (qWords.length) {
      const cWords = tokenize(cand);
      if (qWords.every((w) => cWords.includes(w))) {
        score = 62 - (cWords.length - qWords.length);
      } else if (cWords.length && cWords.every((w) => qWords.includes(w))) {
        score = 58 - (qWords.length - cWords.length);
      }
    }
    if (score > best) best = score;
  }
  return best >= 0 ? best + versionBoost(stem) : -1;
}

function collectAppBundles(dirs = defaultMacAppDirs(), depthLimit = 2) {
  const bundles = [];
  const scan = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name.toLowerCase().endsWith(".app")) {
        bundles.push({ stem: entry.name.slice(0, -4).toLowerCase(), full });
      } else if (depth < depthLimit && !entry.name.startsWith(".")) {
        scan(full, depth + 1);
      }
    }
  };
  for (const d of dirs) scan(d, 0);
  return bundles;
}

function findMacApp(name, dirs = defaultMacAppDirs(), extraBundles = []) {
  const raw = name.trim().toLowerCase();
  if (!raw) return null;
  const queries = [raw];
  if (Object.hasOwn(appAliases, raw)) queries.push(appAliases[raw]);
  const stripped = raw.replace(/\s+(?:app|browser)$/i, "").trim();
  if (stripped && !queries.includes(stripped)) queries.push(stripped);

  const bundles = [...collectAppBundles(dirs, 2), ...extraBundles];
  let best = null;
  let bestScore = -1;
  for (const b of bundles) {
    let score = -1;
    for (const q of queries) {
      const s = scoreAppMatch(b.stem, q);
      if (s > score) score = s;
    }
    if (score < 0 && b.full) {
      const plistNames = readBundleNames(b.full);
      if (plistNames.length) {
        for (const q of queries) {
          const s = scoreAppMatch(b.stem, q, plistNames);
          if (s > score) score = s;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = b.full;
    }
  }
  return best;
}

async function mdfindMacApp(name) {
  try {
    const { stdout } = await exec(
      "/usr/bin/mdfind",
      ["kMDItemContentType == 'com.apple.application-bundle'"],
      { timeout: 3000, maxBuffer: 4 * 1024 * 1024 },
    );
    const paths = stdout
      .split(/\r?\n/)
      .map((p) => p.trim())
      .filter(
        (p) =>
          p.endsWith(".app") &&
          !p.includes("/.Trash/") &&
          !p.includes("/Library/Application Support/"),
      )
      .map((full) => ({
        stem: path.basename(full, ".app").toLowerCase(),
        full,
      }));
    return findMacApp(name, [], paths);
  } catch {
    return null;
  }
}

const jxaWindow = `
function run(argv) {
  var mode = argv[0];
  var targetApp = (argv[5] || "").toLowerCase();
  var se = Application("System Events");
  var proc = null;
  if (targetApp) {
    var all = se.applicationProcesses();
    for (var p = 0; p < all.length; p++) {
      var pname = "";
      try { pname = all[p].name().toLowerCase(); } catch (e) {}
      if (pname === targetApp || pname.indexOf(targetApp) !== -1) {
        proc = all[p];
        break;
      }
    }
    if (!proc) return "App not running: " + argv[5];
  } else {
    var procs = se.applicationProcesses.whose({ frontmost: true })();
    if (!procs.length) return "No active window";
    proc = procs[0];
  }
  if (mode === "hide") {
    proc.visible = false;
    return "Hid " + proc.name();
  }
  var wins = proc.windows();
  if (!wins.length) return "No window to resize";
  var w = null;
  for (var i = 0; i < wins.length; i++) {
    try {
      var title = "";
      try { title = wins[i].name(); } catch (e) {}
      if (title === "Opensky" || title === "Opensky Overlay") continue;
      var sub = wins[i].attributes.byName("AXSubrole").value();
      var resizable = mode === "minimize" || mode === "close" || wins[i].attributes.byName("AXSize").settable();
      if (sub === "AXStandardWindow" && resizable) {
        w = wins[i];
        break;
      }
    } catch (e) {}
  }
  if (!w) return "No window to resize";
  if (mode === "minimize") {
    try { w.attributes.byName("AXMinimized").value = true; }
    catch (e) { w.miniaturized = true; }
    return "Minimized " + proc.name();
  }
  if (mode === "close") {
    try {
      var btn = w.buttons.whose({ subrole: "AXCloseButton" })();
      if (btn.length) {
        btn[0].click();
        return "Closed " + proc.name();
      }
    } catch (e) {}
    return "Could not close " + proc.name() + " window.";
  }
  w.position = [Number(argv[1]), Number(argv[2])];
  w.size = [Number(argv[3]), Number(argv[4])];
  w.position = [Number(argv[1]), Number(argv[2])];
  return "Arranged " + proc.name();
}
`.trim();

async function runMacWindow(s, workArea) {
  const preset = s.preset || s.text;
  const appName = s.app || "";
  let args;
  if (preset === "focus") {
    if (!appName) return "Name the app to bring forward.";
    try {
      await exec("/usr/bin/open", ["-a", appName], { timeout: 3000 });
      return "Switched to " + appName;
    } catch {
      return "App not found: " + appName;
    }
  }
  if (preset === "hide" || preset === "minimize" || preset === "close") {
    args = [preset, "0", "0", "0", "0", appName];
  } else {
    const rect = windowRect(s, workArea);
    if (!rect) return "Unsupported window action";
    args = [
      "bounds",
      String(rect.x),
      String(rect.y),
      String(rect.width),
      String(rect.height),
      appName,
    ];
  }
  const { stdout } = await exec("/usr/bin/osascript", [
    "-l",
    "JavaScript",
    "-e",
    jxaWindow,
    ...args,
  ]);
  return (stdout || "").trim() || "Arranged window";
}

function axTreeBinary() {
  if (process.platform !== "darwin") return null;
  const prod = process.resourcesPath
    ? path.join(process.resourcesPath, "ax-tree")
    : "";
  if (prod && fs.existsSync(prod)) return prod;
  const dev = path.join(__dirname, "..", "packaging", "mac", "ax-tree");
  return fs.existsSync(dev) ? dev : null;
}

async function readUiTree(bounds, targetApp = "") {
  const bin = axTreeBinary();
  if (!bin || !bounds) return null;
  const args = [
    String(bounds.x || 0),
    String(bounds.y || 0),
    String(bounds.width || 1440),
    String(bounds.height || 900),
  ];
  if (targetApp) args.push(String(targetApp));
  try {
    const { stdout } = await exec(bin, args, {
      timeout: 900,
      maxBuffer: 2 * 1024 * 1024,
    });
    const parsed = JSON.parse((stdout || "").trim());
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function hitTestUi(bounds, point) {
  const bin = axTreeBinary();
  if (!bin || !bounds || !point) return null;
  const args = [
    "--at",
    String(bounds.x || 0),
    String(bounds.y || 0),
    String(bounds.width || 1440),
    String(bounds.height || 900),
    String(Math.round(point.x)),
    String(Math.round(point.y)),
  ];
  try {
    const { stdout } = await exec(bin, args, {
      timeout: 350,
      maxBuffer: 256 * 1024,
    });
    const parsed = JSON.parse((stdout || "").trim());
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function formatHitNote(step, hitResult, tree = null) {
  if (!step) return "";
  const at =
    step.x != null && step.y != null ? `(${step.x},${step.y})` : "(cursor)";
  if (!hitResult) return "";
  const app = hitResult.app ? `[${hitResult.app}] ` : "";
  const h = hitResult.hit;
  const row =
    h &&
    rowName(
      tree,
      tree?.elements?.find((e) => e.rid === h.rid),
    );
  const elDesc = h
    ? `${h.r} "${h.t}"${row ? ` in the row "${row}"` : ""} (center ${h.x},${h.y})`
    : "unlabeled surface";
  return `${step.action}${at} hit ${app}${elDesc}`;
}

// What a click did, in enough detail for the model to notice a wrong one and
// not to repeat a right one.
function clickNote(step, gate, tree) {
  const note = formatHitNote(step, gate.hit, tree);
  if (gate.how === "moved")
    return note + " (followed it after the screen scrolled)";
  if (gate.how === "shape")
    return `Clicked drawn shape #${step.shape} at (${Math.round(step.x)},${Math.round(step.y)}). The new screen shows the result. Do not click again unless it clearly did not work.`;
  if (gate.how === "text")
    return `Clicked the words "${step.match}", found by reading the picture. The app does not describe this area, so the new screen shows the result. Do not click again unless it clearly did not work.`;
  const bare =
    gate.hit &&
    !gate.ctx?.element &&
    !gate.hit.hit?.t &&
    gate.how !== "element";
  if (bare)
    return `Clicked ${gate.how === "icon" ? "the icon at" : "at"} (${Math.round(step.x)},${Math.round(step.y)}) as asked. The app does not describe this area, so the new screen shows the result. Do not click again unless it clearly did not work.`;
  if (gate.how === "changed")
    return (
      note +
      " (this part of the screen changed after you looked, so check the result)"
    );
  return note;
}

const NON_EDITABLE_ROLES = new Set([
  "button",
  "link",
  "tab",
  "menuitem",
  "checkbox",
  "radio",
  "listitem",
  "treeitem",
  "toolbar",
  "scrollbar",
]);
const TERMINAL_APP_RE =
  /^(?:xterm|wt|windowsterminal|cmd|powershell|pwsh|wezterm|alacritty|kitty|iterm2?|terminal|konsole|gnometerminal|bash|zsh)$/;

function normAppName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\.exe$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function appsMatch(a, b) {
  const na = normAppName(a);
  const nb = normAppName(b);
  if (!na || !nb) return true;
  return na === nb || na.includes(nb) || nb.includes(na);
}

// Runtime safety guard: blocks typing (and any trailing Enter) when a click
// missed into a non-editable control, Opensky itself, or a different app than
// the one that currently holds keyboard focus.
function checkTypeSafety(lastClickHit, activeApp = "") {
  const clickApp = lastClickHit?.app || "";
  const fgApp =
    typeof activeApp === "string"
      ? activeApp
      : activeApp?.app || activeApp?.name || "";
  if (normAppName(clickApp) === "opensky" || normAppName(fgApp) === "opensky") {
    return "Blocked typing: target or focused window is Opensky itself.";
  }
  if (clickApp && fgApp && !appsMatch(clickApp, fgApp)) {
    return `Blocked typing: clicked [${clickApp}] but focused window is [${fgApp}]. Re-focus the intended window before typing.`;
  }
  const role = String(lastClickHit?.hit?.r || "").toLowerCase();
  const isTerminal =
    TERMINAL_APP_RE.test(normAppName(clickApp)) ||
    TERMINAL_APP_RE.test(normAppName(fgApp));
  if (role && NON_EDITABLE_ROLES.has(role) && !isTerminal) {
    const label = lastClickHit?.hit?.t ? ` "${lastClickHit.hit.t}"` : "";
    return `Blocked typing: last click hit non-editable ${role}${label} in [${clickApp || fgApp || "unknown"}]. Click an input, editor, or terminal first.`;
  }
  return null;
}

function formatStateDiff(beforeTree, afterTree) {
  if (!beforeTree || !afterTree) return "";
  const notes = [];
  if (beforeTree.app && afterTree.app && beforeTree.app !== afterTree.app) {
    notes.push(`App switched: ${beforeTree.app} -> ${afterTree.app}`);
  }
  if (
    beforeTree.window &&
    afterTree.window &&
    beforeTree.window !== afterTree.window
  ) {
    notes.push(
      `Window changed: "${beforeTree.window.slice(0, 45)}" -> "${afterTree.window.slice(0, 45)}"`,
    );
  }
  if (beforeTree.url && afterTree.url && beforeTree.url !== afterTree.url) {
    notes.push(`URL changed: ${afterTree.url.slice(0, 80)}`);
  }
  const bTabs = beforeTree.tabs?.length || 0;
  const aTabs = afterTree.tabs?.length || 0;
  if (bTabs > 0 && aTabs > 0 && beforeTree.app === afterTree.app) {
    if (aTabs > bTabs) {
      notes.push(`Tabs: ${bTabs} -> ${aTabs} (new tab opened)`);
    } else if (aTabs < bTabs) {
      notes.push(`Tabs: ${bTabs} -> ${aTabs} (tab closed)`);
    } else if (
      beforeTree.window !== afterTree.window ||
      beforeTree.url !== afterTree.url
    ) {
      notes.push(`Tabs: ${bTabs} -> ${aTabs} (SAME tab navigated, NO new tab)`);
    }
  }
  return notes.join(" | ");
}

function summarizeStep(s) {
  if (!s || !s.action) return "";
  switch (s.action) {
    case "open":
      return `open(${JSON.stringify(s.text)}${s.app ? ` in ${s.app}` : ""})`;
    case "press":
      return `press(${JSON.stringify(s.text)}${s.repeat > 1 ? ` x${s.repeat}` : ""})`;
    case "type":
      return `type(${JSON.stringify(String(s.text).slice(0, 40))})`;
    case "copy_text":
      return `copy_text(${JSON.stringify(String(s.text ?? "").slice(0, 40))})`;
    case "paste":
      return "paste";
    case "click":
    case "double_click":
    case "right_click":
      return s.target != null
        ? `${s.action}(#${s.target}${s.x != null ? ` @ ${s.x},${s.y}` : ""})`
        : s.match != null
          ? `${s.action}(${JSON.stringify(String(s.match).slice(0, 48))})`
          : `${s.action}(${s.x ?? "?"},${s.y ?? "?"})`;
    case "scroll":
      return `scroll(${s.dy < 0 ? "up" : "down"} ${Math.abs(s.dy || 0)})`;
    case "drag":
      return `drag(${s.x},${s.y}->${s.x2},${s.y2}${s.modifiers?.length ? ` +${s.modifiers.join("+")}` : ""})`;
    case "window":
      return `window(${s.preset || "custom"}${s.app ? ` on ${s.app}` : ""})`;
    case "zoom_inspect":
      return `zoom_inspect(${s.x},${s.y},${s.w}x${s.h})`;
    case "widget":
      return `widget(${s.id || s.title || "card"})`;
    case "draw":
      return `draw(${s.id || "scene"}, ${s.shapes?.length || 0} shapes)`;
    case "terminal":
      return `terminal(${JSON.stringify(String(s.text ?? "").slice(0, 48))})`;
    case "say":
      return `say(${JSON.stringify(String(s.text ?? "").slice(0, 48))})`;
    default:
      return s.action;
  }
}

const keyNames = {
  primary: process.platform === "darwin" ? "⌘" : "Ctrl",
  meta: process.platform === "darwin" ? "⌘" : "Win",
  ctrl: "Ctrl",
  pageup: "Page Up",
  pagedown: "Page Down",
  volumeup: "Volume Up",
  volumedown: "Volume Down",
  volumemute: "Mute",
  playpause: "Play/Pause",
};
// What a person should read while a step runs. Empty when it says nothing.
function describeStep(s) {
  const quoted = (t) => `“${String(t).trim()}”`;
  const title = (t) => String(t).replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  const what = s.match ? ` ${quoted(s.match)}` : "";
  switch (s?.action) {
    case "open":
      return `Opening ${/^https?:/i.test(s.text) ? String(s.text).replace(/^https?:\/\/(www\.)?|\/$/g, "") : title(s.text)}`;
    case "type":
      return `Typing ${quoted(s.text)}`;
    case "press":
      return `Pressing ${String(s.text)
        .split("+")
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
        .map(
          (k) => keyNames[k] || (k.length === 1 ? k.toUpperCase() : title(k)),
        )
        .join(" + ")}${s.repeat > 1 ? ` × ${s.repeat}` : ""}`;
    case "click":
      return `Clicking${what}`;
    case "double_click":
      return `Double-clicking${what}`;
    case "right_click":
      return `Right-clicking${what}`;
    case "scroll":
      return s.dy < 0 ? "Scrolling up" : "Scrolling down";
    case "drag":
    case "drag_path":
      return "Dragging";
    case "window": {
      const app = s.app ? title(s.app) : "the window";
      const verb = {
        focus: "Switching to",
        close: "Closing",
        minimize: "Minimizing",
        hide: "Minimizing",
        maximize: "Maximizing",
      }[s.preset];
      return `${verb || "Moving"} ${app}`;
    }
    case "terminal":
      return "Running a command";
    case "record":
      return "Recording the screen";
    case "copy_text":
      return "Copying text";
    case "paste":
      return "Pasting";
    case "copy_region":
      return "Copying the picture";
    default:
      return "";
  }
}

function resolveTarget(tree, target) {
  if (!tree?.elements?.length || !Number.isInteger(target) || target < 1)
    return null;
  const el = tree.elements.find((_, i) => idOf(tree, i) === target);
  if (!el || !Number.isFinite(el.x) || !Number.isFinite(el.y)) return null;
  return el;
}

const resolveTargetByText = pickByLabel;

// Which elements to show the model one by one. Tabs have their own list, so
// fifty of them can't push the page itself out.
function listed(tree, limit = 85) {
  const crowded = tree.elements.filter((e) => e.r === "tab").length > 12;
  const picked = [];
  for (let i = 0; i < tree.elements.length && picked.length < limit; i++)
    if (
      tree.elements[i].r !== "taskbar" &&
      (!crowded || tree.elements[i].r !== "tab")
    )
      picked.push(i);
  return picked;
}

function buildFrameMarks(tree, limit = 85) {
  if (!tree?.elements?.length) return [];
  const marks = [];
  const included = new Set(listed(tree, limit));
  for (const i of included) {
    const e = tree.elements[i];
    if (e.offscreen || e.occluded) continue;
    marks.push({
      id: idOf(tree, i),
      x: e.x,
      y: e.y,
      w: e.w || 20,
      h: e.h || 20,
    });
  }
  for (let i = 0; i < tree.elements.length; i++) {
    const e = tree.elements[i];
    if (
      !included.has(i) &&
      !e.occluded &&
      ["textarea", "input", "search", "combobox", "taskbar"].includes(e.r)
    ) {
      marks.push({
        id: idOf(tree, i),
        x: e.x,
        y: e.y,
        w: e.w || 20,
        h: e.h || 20,
      });
    }
  }
  return marks;
}

// What a scroll really did, from where the same things are now.
function scrolledBy(before, after) {
  const key = (t, x) => `${t}|${Math.round(x / 4)}`;
  const places = (tree) => {
    const at = new Map();
    const add = (t, x, y) => {
      if (!t) return;
      const k = key(t, x);
      at.set(k, at.has(k) ? null : y);
    };
    for (const e of tree?.elements || []) if (!e.offscreen) add(e.t, e.x, e.y);
    for (const [t, x, y] of tree?.texts || []) add(t, x, y);
    return at;
  };
  const old = places(before);
  const moves = [];
  let kept = 0;
  let known = 0;
  for (const [k, y] of places(after)) {
    known++;
    if (y == null || old.get(k) == null) continue;
    kept++;
    const d = old.get(k) - y;
    if (Math.abs(d) > 3) moves.push(d);
  }
  if (moves.length) {
    const ups = moves.filter((d) => d < 0).length;
    return ups * 2 > moves.length ? "up" : "down";
  }
  // Nothing in common any more: it moved further than one screen.
  return kept && kept >= known * 0.9 ? "none" : "";
}
function scrollNote(before, after, dy) {
  if (!before || !after || before.window !== after.window) return "";
  const went = scrolledBy(before, after);
  const wanted = dy < 0 ? "up" : "down";
  if (went === "none")
    return `Nothing moved. Either this is the ${wanted === "up" ? "top" : "end"}, or the pointer is over a part that does not scroll. Give x,y in the middle of the list to scroll.`;
  return went ? `The content scrolled ${went}` : "";
}

function formatUiContext(tree, history = [], drawn = "") {
  const lines = [];
  if (tree && (tree.app || tree.window)) {
    const winPart = tree.window ? ` | Focused window: "${tree.window}"` : "";
    const urlPart = tree.url ? ` | URL: ${tree.url}` : "";
    lines.push(`Active app: ${tree.app || "Unknown"}${winPart}${urlPart}`);
    const tabs = (tree.elements || [])
      .map((e, i) => ({ e, id: idOf(tree, i) }))
      .filter(({ e }) => e.r === "tab");
    if (tabs.length > 12) {
      lines.push(
        `Tabs (${tabs.length}; click one with target:<id> or match:"<title>", also when it is scrolled out of view): ${tabs
          .slice(0, 100)
          .map(
            ({ e, id }) =>
              `#${id} "${e.t.slice(0, 48)}"${e.selected ? " (current)" : ""}`,
          )
          .join(" | ")}`,
      );
    } else if (tree.tabs?.length) {
      lines.push(
        `Visible browser tabs (${tree.tabs.length}): ${tree.tabs
          .slice(0, 12)
          .map((t) => `"${t}"`)
          .join(", ")}`,
      );
    }
    const others = (tree.windows || []).filter((w) => w && w !== tree.window);
    if (others.length) {
      lines.push(
        `Other open windows of ${tree.app}: ${others
          .slice(0, 5)
          .map((w) => `"${w}"`)
          .join(", ")}`,
      );
    }
    const open = (tree.openWindows || []).filter((w) => !w.front);
    if (open.length)
      lines.push(
        `Other windows open now, front to back (bring one forward with window preset:"focus" app:"<app or title>"): ${open
          .slice(0, 14)
          .map(
            (w) => `${w.app} "${w.title}"${w.minimized ? " (minimized)" : ""}`,
          )
          .join(" | ")}`,
      );
    if (tree.focused?.r) {
      lines.push(
        `Focused UI element: ${tree.focused.r} "${tree.focused.t}" (${tree.focused.x},${tree.focused.y})${boxNote(tree) ? ". " + boxNote(tree) : ""}`,
      );
    }
  }
  if (history.length) {
    lines.push("Recent actions (oldest to newest):");
    for (const [idx, h] of history.slice(-18).entries()) {
      const req = h.request
        ? `User: "${String(h.request).slice(0, 80)}" -> `
        : "";
      const out = h.result ? ` => ${String(h.result).slice(0, 120)}` : "";
      const ctx = h.app
        ? ` [${h.app}${h.window ? `: ${h.window.slice(0, 40)}` : ""}]`
        : "";
      lines.push(`${idx + 1}. ${req}${h.summary}${out}${ctx}`);
    }
  }
  if (tree?.elements?.length) {
    const inputRoles = new Set(["textarea", "input", "search", "combobox"]);
    const inputs = [];
    const layoutControls = [];
    for (let i = 0; i < tree.elements.length; i++) {
      const e = tree.elements[i];
      if (inputRoles.has(e.r)) {
        inputs.push(
          `#${idOf(tree, i)} ${e.r} "${e.t}" (${Math.round(e.x)},${Math.round(e.y)})`,
        );
      }
      if (/sidebar|compact mode|panel|navigation|toggle/i.test(e.t || "")) {
        layoutControls.push(
          `#${idOf(tree, i)} ${e.r} "${e.t}" (${Math.round(e.x)},${Math.round(e.y)})`,
        );
      }
    }
    if (inputs.length) {
      lines.push(
        `Text inputs & message boxes (ALWAYS prefer target:<id> to click/type): ${inputs.slice(0, 12).join(" | ")}`,
      );
    }
    if (layoutControls.length) {
      lines.push(
        `Sidebar & layout controls: ${layoutControls.slice(0, 8).join(" | ")}`,
      );
    }
    if ((tree.offscreenAbove || 0) > 0 || (tree.offscreenBelow || 0) > 0) {
      lines.push(
        `Off-screen scrollable items: ${tree.offscreenAbove || 0} above, ${tree.offscreenBelow || 0} below (scroll inside that pane or use search to reveal).`,
      );
    }
    const bar = tree.elements
      .map((e, i) => ({ e, id: idOf(tree, i) }))
      .filter(({ e }) => e.r === "taskbar" && !e.occluded);
    if (bar.length)
      lines.push(
        `Windows taskbar (click with target:<id>; "running window" means it is open): ${bar
          .slice(0, 40)
          .map(({ e, id }) => `#${id} "${e.t.slice(0, 60)}"`)
          .join(" | ")}`,
      );
    else if (tree.taskbarHidden)
      lines.push(
        "The Windows taskbar hides itself and is not on screen now, so there are no app icons to click. Use open or window focus to bring an app forward.",
      );
    const shown = listed(tree);
    const beside = (e) => {
      const row = rowName(tree, e);
      return row ? ` in the row "${row.slice(0, 50)}"` : "";
    };
    const formatted = shown
      .map((i) => ({ e: tree.elements[i], i }))
      .map(
        ({ e, i }) =>
          `#${idOf(tree, i)} ${e.r} "${e.t}"${beside(e)} (${Math.round(e.x)},${Math.round(e.y)})${e.disabled ? " disabled" : ""}${e.occluded ? " covered by another window" : ""}${e.does ? ` [${e.does}]` : ""}`,
      )
      .join("\n");
    lines.push(
      'Clickable UI elements in focused window (prefer match:"<label>" or target:<id>; one item per line). Only what is visible now is listed. match also finds things further down the page by their label or row, so try it before saying something does not exist:',
    );
    lines.push(formatted);
    const more =
      tree.elements.length -
      shown.length -
      tree.elements.filter((e) => e.r === "taskbar").length -
      (shown.some((i) => tree.elements[i].r === "tab")
        ? 0
        : tree.elements.filter((e) => e.r === "tab").length);
    if (more > 0)
      lines.push(
        `${more} more elements are on screen but not listed. match:"<label>" searches all of them, so use it before scrolling or guessing.`,
      );
    // A message is text, not a button, so it would not be in the list above.
    if (tree.texts?.length && inChat(tree))
      lines.push(
        `Text in this chat, top to bottom (point at a message with its words as match, or with x,y): ${[
          ...tree.texts,
        ]
          .filter(([t]) => String(t).trim().length > 1)
          .sort((a, b) => a[2] - b[2])
          .slice(-45)
          .map(
            ([t, x, y]) =>
              `"${String(t).slice(0, 90)}" (${Math.round(x)},${Math.round(y)})`,
          )
          .join(" | ")}`,
      );
    if (tree.partial)
      lines.push(
        "This window is too large to read completely. If a label is missing, zoom_inspect or search inside the app.",
      );
  }
  const about = aboutSite(tree);
  if (about) lines.push(about);
  if (drawn) lines.push(drawn);
  if (!lines.length) return "";
  return "[Desktop Context]\n" + lines.join("\n");
}

function micVpioBinary() {
  if (process.platform !== "darwin") return null;
  const prod = process.resourcesPath
    ? path.join(process.resourcesPath, "mic-vpio")
    : "";
  if (prod && fs.existsSync(prod)) return prod;
  const dev = path.join(__dirname, "..", "packaging", "mac", "mic-vpio");
  return fs.existsSync(dev) ? dev : null;
}

function startNativeMic(rate, onChunk, onError) {
  const bin = micVpioBinary();
  if (!bin) return Promise.reject(Error("Native VPIO mic unavailable"));
  const sampleRate = rate === 16000 ? 16000 : 24000;
  const frameBytes = (sampleRate / 50) * 2;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [String(sampleRate)], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let ready = false;
    let stopped = false;
    let errText = "";
    let buf = Buffer.alloc(0);
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try {
        child.kill("SIGTERM");
      } catch {}
    };
    const timer = setTimeout(() => {
      if (!ready) {
        stop();
        reject(Error("VPIO mic timed out: " + (errText.trim() || "no READY")));
      }
    }, 4500);
    child.stderr.on("data", (d) => {
      errText += d.toString();
      if (!ready && errText.includes("READY")) {
        ready = true;
        clearTimeout(timer);
        resolve({ stop, rate: sampleRate });
      }
    });
    child.stdout.on("data", (chunk) => {
      if (stopped) return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= frameBytes) {
        const frame = buf.subarray(0, frameBytes);
        buf = buf.subarray(frameBytes);
        onChunk(frame);
      }
    });
    child.once("error", (e) => {
      clearTimeout(timer);
      if (!ready) reject(e);
      else if (!stopped) onError?.(e.message);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (!ready) {
        reject(
          Error(
            "VPIO mic exited (" +
              code +
              "): " +
              (errText.trim() || "unknown error"),
          ),
        );
      } else if (!stopped && code) {
        onError?.("VPIO mic stopped (" + code + ")");
      }
    });
  });
}

module.exports = {
  overlayActions,
  isPersistentMark,
  toScreenPoint,
  scrollCenterPoint,
  windowRect,
  findMacApp,
  mdfindMacApp,
  runMacWindow,
  axTreeBinary,
  micVpioBinary,
  startNativeMic,
  readUiTree,
  hitTestUi,
  formatHitNote,
  clickNote,
  checkTypeSafety,
  formatStateDiff,
  resolveTarget,
  resolveTargetByText,
  buildFrameMarks,
  summarizeStep,
  describeStep,
  formatUiContext,
  scrollNote,
};
