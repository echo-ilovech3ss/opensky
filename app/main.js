const { idOf, pictureHas } = require("./targets");
const { readLabel } = require("./pointing");
const { Closeup, askAgain } = require("./closeup");
const closeups = new Closeup();
const { ShapeBook, known } = require("./drawn");
const drawn = new ShapeBook();
let framesShown = false;
// Icons that exist only as pixels. Needs the capture that frames started.
async function findShapes() {
  if (process.platform !== "win32" || !framesShown) return;
  const found = await media("shapes", known(lastUiTree)).catch(() => null);
  if (found) drawn.update(found);
}
const {
  app,
  BrowserWindow,
  globalShortcut,
  dialog,
  Notification,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  shell,
  Menu,
  Tray,
} = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const {
  LocalCommands,
  folders,
  isSwitch,
  programs,
  validate,
} = require("./commands");
const {
  overlayActions,
  isPersistentMark,
  toScreenPoint,
  findMacApp,
  mdfindMacApp,
  runMacWindow,
  readUiTree,
  hitTestUi,
  clickNote,
  checkTypeSafety,
  formatStateDiff,
  resolveTarget,
  resolveTargetByText,
  buildFrameMarks,
  startNativeMic,
  summarizeStep,
  formatUiContext,
  scrollNote,
} = require("./desktop");
const Live = require("./realtime");
const focuscode = require("./focuscode");
const { Gemini } = require("./gemini");
const { MemoryStore } = require("./memory");
const {
  readWinUiTree,
  selectWinUi,
  revealWinUi,
  readWinText,
  hitTestWinUi,
  runWinWindow,
  warmWinUi,
  closeWinUi,
  findWinApp,
  openWinApp,
  readStartApps,
} = require("./win-ui");
const { isFullAccess, runTerminal } = require("./shell-tool");
const {
  interpolateArc,
  interpolateDrag,
  catmullRomPoints,
  mouseSpeed,
  pointerPace,
} = require("./motion");
const {
  ShortcutManager,
  EscapeWatcher,
  KeepFocus,
  focusMode,
  taskbarTasks,
  settingsFlag,
} = require("./session-controls");
const { applyTheme } = require("./overlay-theme");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { ready, discover, localSetup } = require("./local-services");
const { Subscription, Server } = require("./codex");
const { OpenRouter, catalog } = require("./openrouter");
const {
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  codexModels,
  liveModels,
  defaults,
} = require("./providers");
const { Updates } = require("./updates");
const { permissions, requestMicrophone } = require("./permissions");
const { Visibility } = require("./visibility");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  createSyntheticInputTracker,
} = require("./input-guard");
const { ConfirmManager } = require("./safeguards");
const { createActionGate } = require("./action-gate");
const { enrich, createGuard } = require("./sites");
const { createMessageGuard } = require("./messages");
const { outcome, closeGuard } = require("./outcome");
const { TakeoverController, TAKEOVER_MESSAGE } = require("./takeover");
const { language, translate } = require("./i18n");
let locale = "en";
const tr = (text) => translate(locale, text);
let visibility;
const provider = () => config.provider || availableKey(config) || "chatgpt";
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      codexModels((await client.request("model/list")).data);
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
ipcMain.handle("account", (_, login) => account(login));
const shortcuts = new LocalCommands();
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
if (driver.hypr) app.commandLine.appendSwitch("ozone-platform", "x11");
const mac = process.platform === "darwin";
let bar,
  overlay,
  tray,
  live,
  voice = false,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  idleTimer,
  clearMarks,
  steeredAt = 0;
const pinnedMarks = new Set();
const actionHistory = [];
let lastUiTree = null;
let lastUiTreeAt = 0;
let uiTreeRefreshing = null;
let beforeActionTree = null;
let pendingZoomImage = null;
let nativeMic = null;
let compactVoice = false;
let memory = null;
function getMemory() {
  if (!memory) {
    memory = new MemoryStore(path.join(app.getPath("userData"), "memory.json"));
    if (memory.restored) logEvent("memory-restored", memory.stats());
    if (memory.damaged) logEvent("memory-damaged", "Kept a copy to rescue.");
  }
  return memory;
}
// The page reports how much room the flower, task and card need.
function setCompactBar(enabled, moved = false) {
  if (!bar || bar.isDestroyed()) return;
  if (enabled && compactVoice && !moved) return;
  const keep = compactVoice && bar.getBounds();
  compactVoice = !!enabled;
  const a = primary().workArea;
  // macOS can retain the old fixed width unless resizing is enabled while
  // applying the new bounds. Restore the non-resizable panel afterwards.
  if (mac) bar.setResizable(true);
  try {
    bar.setMinimumSize(96, 48);
    if (compactVoice) {
      const w = keep ? keep.width : 156;
      const h = keep ? keep.height : 93;
      bar.setBounds({
        x: Math.round(a.x + (a.width - w) / 2),
        y: Math.round(a.y + 4),
        width: w,
        height: h,
      });
    } else {
      position(94);
    }
  } finally {
    if (mac) bar.setResizable(false);
  }
}
function stopNativeMic() {
  nativeMic?.stop();
  nativeMic = null;
}
function logEvent(kind, detail = "") {
  if (!configPath) return;
  try {
    const file = path.join(path.dirname(configPath), "opensky.log");
    try {
      if (fs.statSync(file).size > 512 * 1024) {
        fs.renameSync(file, `${file}.1`);
      }
    } catch {}
    const body =
      typeof detail === "string"
        ? detail
        : JSON.stringify(detail).slice(0, 600);
    fs.appendFileSync(file, `${new Date().toISOString()} [${kind}] ${body}\n`);
  } catch {}
}
function recordHistory(request, steps, result = "") {
  const summary = (steps || []).map(summarizeStep).filter(Boolean).join(", ");
  if (!summary) return;
  actionHistory.push({
    request: request || "",
    summary,
    result: result || "",
    app: lastUiTree?.app || "",
    window: lastUiTree?.window || "",
  });
  if (actionHistory.length > 40)
    actionHistory.splice(0, actionHistory.length - 40);
}
// UI Automation works in physical pixels, and Electron in scaled ones.
const physicalRect = (rect) => screen.dipToScreenRect(null, rect);
const winTree = (bounds, app) => readWinUiTree(physicalRect(bounds), app);
const winHit = (bounds, point) =>
  hitTestWinUi(physicalRect(bounds), screen.dipToScreenPoint(point));
let seenTrees = [];
// What Gemini was asked, for the checks before a click or a message.
const askedFor = () => {
  const said = [
    live?.turn?.request || live?.task?.goal,
    ...(live?.task?.steering || []).map((s) => s.text),
  ];
  return said.filter(Boolean).slice(-3);
};
const guardClick = createGuard({ getRequest: () => askedFor().join(". ") });
const messages = createMessageGuard({ getRequest: askedFor });
let lastScroll = 0;
let lastSteps = [];
function noteTree(tree) {
  enrich(tree);
  lastUiTree = tree;
  lastUiTreeAt = Date.now();
  seenTrees = [...seenTrees.slice(-3), { tree, at: lastUiTreeAt }];
}
// The model needs a moment to answer, so it means the screen from before that.
const treeModelSaw = () =>
  (seenTrees.findLast((s) => Date.now() - s.at > 350) || seenTrees[0])?.tree;
async function desktopContext() {
  const prev = beforeActionTree;
  beforeActionTree = null;
  if (mac && systemPreferences.isTrustedAccessibilityClient(false)) {
    const tree = await readUiTree(primary().bounds);
    if (tree) {
      noteTree(tree);
    }
  } else if (process.platform === "win32") {
    const tree = await winTree(primary().bounds);
    if (tree) {
      noteTree(tree);
    }
    // Lists follow a scroll with a delay, and so do text boxes and tabs.
    if (
      prev &&
      ((lastScroll &&
        !scrollNote(prev, lastUiTree, lastScroll).startsWith("The")) ||
        !outcome(prev, lastUiTree, lastSteps).ok)
    ) {
      await delay(350);
      const again = await winTree(primary().bounds);
      if (again) noteTree(again);
    }
    await findShapes();
  }
  const diff = [
    prev && lastUiTree ? formatStateDiff(prev, lastUiTree) : "",
    prev && lastScroll ? scrollNote(prev, lastUiTree, lastScroll) : "",
    prev ? outcome(prev, lastUiTree, lastSteps).text : "",
  ]
    .filter(Boolean)
    .join("; ");
  lastScroll = 0;
  const base = formatUiContext(lastUiTree, actionHistory, drawn.describe());
  if (diff && base) return `Observed change: ${diff}\n` + base;
  return base;
}
function syncHistory() {
  return [
    getMemory().context(),
    formatUiContext(lastUiTree, actionHistory, drawn.describe()),
  ]
    .filter(Boolean)
    .join("\n\n");
}
let config = {},
  configPath;
const ui = (name, data) =>
  bar && !bar.isDestroyed() && bar.webContents.send("ui", name, data);
const setSessionState = (state) => ui("sessionState", state);
const syntheticInput = createSyntheticInputTracker();
const confirms = new ConfirmManager({
  sendUi: (name, data) => {
    // The bar is usually parked while Opensky works. Show the card without
    // taking focus, so a key meant for another app can't answer it.
    if (name === "confirm") {
      visibility.parked = false;
      if (!bar.isVisible()) bar.showInactive();
      bar.moveTop();
    }
    ui(name, data);
  },
  isUiAvailable: () =>
    !!bar && !bar.isDestroyed() && !bar.webContents.isCrashed?.(),
  onState: (state) => {
    if (!takeover.paused) setSessionState(state);
  },
  onPendingChange: (count) => {
    live?.holdDeadline?.(count > 0);
  },
  log: logEvent,
});
const takeover = new TakeoverController({
  getPointerMode: () => config.pointerMode,
  getCursor: async () => cursor(),
  isTyping: () => syntheticInput.isUserTyping(driver.typing),
  isBarFocused: () => !!bar && !bar.isDestroyed() && bar.isFocused(),
  onState: (state) => setSessionState(state),
  onPause: ({ reason }) => {
    confirms.cancelAll("takeover");
    disarm();
    busy = false;
    status(reason || TAKEOVER_MESSAGE);
    ui("busy", false);
  },
  onResume: () => {
    if (!live || typeof live.setPaused !== "function") return;
    if (live.turn || live.working?.()) {
      busy = true;
      ui("busy", true);
      setSessionState("working");
      return;
    }
    busy = true;
    ui("busy", true);
    setSessionState("working");
    status("Resuming…");
    Promise.resolve(live.setPaused(false)).then(
      (resumed) => {
        if (!resumed) {
          if (live?.turn || live?.working?.()) {
            busy = true;
            ui("busy", true);
            setSessionState("working");
            return;
          }
          busy = false;
          ui("busy", false);
          setSessionState("idle");
        }
      },
      (err) => stop(err?.message || "Could not resume task."),
    );
  },
  onCancel: (reason) => {
    if (reason !== "new-request" && !live?.turn && !busy) {
      setSessionState("idle");
    }
  },
});
function handleTakeover(current = null) {
  if (live && typeof live.setPaused === "function") {
    const goal = live.task?.goal || live.turn?.request || "";
    takeover.pause({ reason: TAKEOVER_MESSAGE, goal, cursor: current });
    live.setPaused(true);
    return true;
  }
  live?.interrupt();
  finish(TAKEOVER_MESSAGE);
  return false;
}
function takeoverError() {
  const err = Error(TAKEOVER_MESSAGE);
  err.code = "TAKEOVER";
  return err;
}
function activeAppHint() {
  if (typeof driver.activeApp === "function") return driver.activeApp() || "";
  if (typeof driver.active?.() === "string") return driver.active() || "";
  return lastUiTree?.app || "";
}
function activeTitleHint() {
  if (typeof driver.activeTitle === "function")
    return driver.activeTitle() || "";
  return lastUiTree?.window || "";
}
const actionGate = createActionGate({
  platform: process.platform,
  getTree: () => lastUiTree,
  setTree: (tree) => {
    noteTree(tree);
  },
  readTree: (bounds) =>
    mac
      ? readUiTree(bounds)
      : process.platform === "win32"
        ? winTree(bounds)
        : Promise.resolve(null),
  getSeenTree: treeModelSaw,
  guardClick,
  guardClose: (step, tree) => closeGuard(step, tree, askedFor()),
  messages,
  closeup: async (step, how) => {
    const region = closeups.before(step, how);
    if (!region) return "";
    const data = await media("zoom", {
      ...region,
      shapes: drawn.marks(),
    }).catch(() => "");
    if (!data?.startsWith("data:image/jpeg;base64,")) return "";
    pendingZoomImage = data.split(",")[1];
    return askAgain(region);
  },
  findShape: async (id) => {
    await findShapes();
    return drawn.use(id);
  },
  reveal: revealWinUi,
  readText: (bounds) => readWinText(physicalRect(bounds)),
  aim: async (point) => (driver.hypr ? null : media("aim", point)),
  hitTest: async (bounds, point) => {
    // Move our own bar off the target, or we would inspect and click it.
    if (visibility.dodge(point, primary().workArea)) await delay(35);
    return mac ? hitTestUi(bounds, point) : winHit(bounds, point);
  },
  getActiveApp: activeAppHint,
  getActiveTitle: activeTitleHint,
  getCursor: async () => cursor(),
  getBarBounds: () => (bar && !bar.isDestroyed() ? bar.getBounds() : null),
  isBarFocused: () => !!bar && !bar.isDestroyed() && bar.isFocused(),
  isTyping: () => syntheticInput.isUserTyping(driver.typing),
  isPointerDown: () => !!driver.pointerDown?.(),
  releaseFocus: () => release(),
  requestConfirm: (verdict) => confirms.request(verdict),
  cancelConfirms: (reason) => confirms.cancelAll(reason),
  isPaused: () => takeover.paused,
  onTakeover: (pt) => handleTakeover(pt),
  getSupportsFreshUi: () =>
    mac
      ? systemPreferences.isTrustedAccessibilityClient(false)
      : process.platform === "win32",
  log: logEvent,
});
ipcMain.on("confirm", (_, id, choice) => confirms.handleResponse(id, choice));
const status = (text) => ui("status", text);
const keepFocus = new KeepFocus({ mode: () => focusMode(config.keepFocus) });
// Pressing the shortcut again exits an active session from any app.
const openShortcut = new ShortcutManager(globalShortcut, () => {
  if (busy || voice || takeover.paused || bar.isFocused()) {
    stop();
    bar.hide();
  } else show();
});
const shortcutText = () =>
  openShortcut.label() ||
  tr(process.platform === "win32" ? "Taskbar or tray" : "Tray only");
function writeConfig(next) {
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
}
ipcMain.handle("openShortcut", (_, value) => {
  writeConfig({ ...config, openShortcut: openShortcut.change(value) });
  return shortcutText();
});
ipcMain.handle("recordShortcut", (_, recording) => {
  if (recording === true) openShortcut.pause();
  else openShortcut.resume();
});
ipcMain.handle("resetMemory", () => {
  // A live session already has the old memories in its context.
  stop();
  getMemory().clear();
  actionHistory.length = 0;
});
ipcMain.on("draft", (_, hasDraft) => keepFocus.typed(hasDraft === true));
let theme = null;
function setTheme(next) {
  theme = next;
  if (!overlay || overlay.isDestroyed()) return;
  overlay.webContents.send("theme", theme || {});
}
const primary = () => screen.getPrimaryDisplay();
const apiKey = () => readKey(provider(), config, safeStorage);
const permissionState = () =>
  permissions(process.platform, systemPreferences, driver.hypr);
const updates = new Updates({
  app,
  dialog,
  shell,
  Notification,
  busy: () => busy || voice,
  beforeRestart: () => stop(),
  progress: (text) => {
    tray?.setToolTip(text || (voice ? listeningTip() : "Opensky"));
    ui("updateProgress", text);
  },
});
ipcMain.handle("checkUpdates", () => updates.check());
// Like update checks, pointer tolerance is available without a provider.
ipcMain.handle("pointerMode", (_, mode) => {
  if (mode !== pointerMode(mode)) throw Error("Unknown pointer tolerance.");
  const next = { ...config, pointerMode: mode };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
});
ipcMain.handle("automaticUpdates", (_, enabled) => {
  const next = { ...config, automaticUpdates: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  updates.schedule(next.automaticUpdates);
});
function useVirtualCursor() {
  if (typeof config.virtualCursor === "boolean") return config.virtualCursor;
  return process.platform === "win32";
}
function showAiCursor(bounds, pt, opts = {}) {
  if (!overlay || overlay.isDestroyed() || !bounds?.width || !bounds?.height)
    return;
  if (!overlay.isVisible()) overlay.setBounds(primary().bounds);
  overlay.showInactive();
  const nx = Math.max(
    0,
    Math.min(1000, ((pt.x - bounds.x) * 1000) / bounds.width),
  );
  const ny = Math.max(
    0,
    Math.min(1000, ((pt.y - bounds.y) * 1000) / bounds.height),
  );
  overlay.webContents.send("aiCursor", { x: nx, y: ny, ...opts });
}
ipcMain.handle("fullAccess", (_, enabled) => {
  const next = { ...config, fullAccess: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  logEvent("full-access-toggle", { enabled: next.fullAccess });
});
ipcMain.handle("virtualCursor", (_, enabled) => {
  const next = { ...config, virtualCursor: enabled === true };
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  if (!next.virtualCursor && overlay && !overlay.isDestroyed()) {
    overlay.webContents.send("aiCursor", { action: "hide" });
  }
  logEvent("virtual-cursor-toggle", { enabled: next.virtualCursor });
});
function settings() {
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    automaticUpdates: !!config.automaticUpdates,
    provider: provider(),
    locale,
    fallbackProvider: availableKey(config) || "gemini",
    defaults,
    models: modelSettings(config),
    liveModels,
    credentials: credentials(config),
    customBaseUrl: config.customBaseUrl || "",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    focusAvailable: mac && fs.existsSync(focuscode.binary),
    focusCode: !!config.focusCode,
    fullAccess: isFullAccess(config),
    virtualCursor: useVirtualCursor(),
    thinkingLevel: config.thinkingLevel || "",
    proactiveVideo: !!config.proactiveVideo,
    mouseSpeed: mouseSpeed(config),
    micId: config.micId || "",
    speakerId: config.speakerId || "",
    modelSpeed: config.modelSpeed === "fastest" ? "fastest" : "default",
    keepFocus: focusMode(config.keepFocus),
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut: shortcutText(),
    autoListen: !!config.autoListen,
    localVoice: !!config.localVoice,
    onboarded: !!config.onboarded,
    platform: process.platform,
    hypr: !!driver.hypr,
    permissions: permissionState(),
  };
}
ipcMain.handle("gatewayModels", async (_, id) => {
  const [models, speech] = await Promise.all([
    id === "vercel" ? gatewayModels().catch(() => []) : [],
    ready("whisper").then(
      () => true,
      () => false,
    ),
  ]);
  return { models, speech };
});
let routerList;
ipcMain.handle("routerModels", async () => {
  routerList = await catalog();
  return routerList;
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
ipcMain.handle("permissions", async (_, action) => {
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  if (action === "mic" && mac)
    await requestMicrophone(systemPreferences, openMicrophone);
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/saadkamal/opensky/blob/main/docs/linux.md",
    );
  return permissionState();
});
ipcMain.handle("testScreen", async () => {
  if (driver.hypr) {
    const output = await driver.monitor();
    if (!(await driver.screenshot(output.name)).length)
      throw Error("No screen image from grim.");
    return true;
  }
  return false;
});
function position(height) {
  const a = primary().workArea;
  bar.setBounds({
    x: Math.round(a.x + (a.width - 480) / 2),
    y: a.y + 12,
    width: 480,
    height,
  });
}
function show() {
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) previous = driver.active?.();
  bar.show();
  bar.focus();
  ui("focus");
}
async function release() {
  if (!bar.isFocused()) return;
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    return;
  }
  bar.blur();
  if (mac && bar.isFocused()) {
    bar.hide();
    bar.showInactive();
  }
  if (previous) driver.focus?.(previous);
}
function escapeTwice() {
  stop();
  bar.hide();
}
const escapeWatcher = driver.escapePressed
  ? new EscapeWatcher({
      pressed: driver.escapePressed,
      ignored: () => bar.isFocused() || syntheticInput.isSuppressed(),
      onDouble: escapeTwice,
    })
  : null;
function watchEscape() {
  if (escapeWatcher) return escapeWatcher.start();
  // Without a way to observe keys, these platforms have to register Escape,
  // so the first press doesn't reach the active app.
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      const now = Date.now();
      if (now - escapeTime < 1000) escapeTwice();
      else {
        status(tr("Press Esc again to stop"));
        ui("hint", tr("Press Esc again to stop"));
      }
      escapeTime = now;
    });
}
function unwatchEscape() {
  escapeWatcher?.stop();
  globalShortcut.unregister("Escape");
}
function cancel(clearAll = false) {
  disarm();
  epoch++;
  wakeWait?.();
  ui("cancel");
  if (!overlay.isDestroyed()) {
    if (clearAll || !pinnedMarks.size) {
      pinnedMarks.clear();
      clearTimeout(clearMarks);
      overlay.hide();
      overlay.webContents.send("clear", { all: true });
    } else {
      overlay.webContents.send("clear", { ephemeral: true });
    }
  }
}
// Words from Opensky appear as a note on screen. A "note" stays until it is
// answered or replaced, and spoken words leave once they have been read.
const noteKey = "opensky:note";
function showCaption(text, phase = "speaking", at = {}) {
  const clean = (text || "").trim();
  const empty = !clean || phase === "clear";
  ui("caption", { phase: empty || phase === "note" ? "" : phase });
  if (!overlay || overlay.isDestroyed()) return;
  pinnedMarks.delete(noteKey);
  if (empty) {
    overlay.webContents.send("caption", { text: "", phase: "clear" });
    return;
  }
  if (!overlay.isVisible()) overlay.setBounds(primary().bounds);
  overlay.showInactive();
  if (phase === "note") {
    pinnedMarks.add(noteKey);
    clearTimeout(clearMarks);
  }
  overlay.webContents.send("caption", { text: clean, phase, ...at });
}
// Ends a long wait early, when the user speaks or stops the task.
let wakeWait = null;
async function pauseFor(step, token, bounds) {
  const total = Math.min(60, step.seconds || (step.until ? 30 : 0.4)) * 1000;
  const until = step.until?.trim();
  const from = Date.now();
  const left = () => total - (Date.now() - from);
  let woken = false;
  const seen = async () => {
    if (process.platform === "win32")
      return pictureHas(
        await readWinText(physicalRect(bounds)).catch(() => []),
        until,
      );
    return !!(await readLabel(await media("frame"), until));
  };
  try {
    while (token === epoch && !woken) {
      if (until && (await seen()))
        return `"${until}" is on screen after ${Math.round((Date.now() - from) / 1000)} s.`;
      if (left() <= 0) break;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, Math.min(left(), until ? 1500 : 1e5));
        wakeWait = () => {
          woken = true;
          clearTimeout(timer);
          resolve();
        };
      });
    }
  } finally {
    wakeWait = null;
  }
  if (woken) return "Stopped waiting because the user said something.";
  if (until && token === epoch)
    return `"${until}" was not on screen after ${Math.round(total / 1000)} s. Check the screen, then wait again if it is still running.`;
  return "";
}
function stop(message = "") {
  takeover.cancel("stop");
  confirms.cancelAll("stop");
  actionGate.resetTerminal();
  syntheticInput.reset();
  shortcuts.reset();
  clearTimeout(idleTimer);
  stopNativeMic();
  showCaption("", "clear");
  ui("link", "");
  cancel(true);
  live?.close();
  live = null;
  voice = busy = false;
  if (compactVoice) setCompactBar(false);
  ui("compact", false);
  visibility?.restore();
  tray?.setToolTip("Opensky");
  unwatchEscape();
  setTheme(null);
  setSessionState("idle");
  ui("reset");
  status(message);
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? tr("Opensky · Sharing screen and microphone")
    : tr("Opensky · Listening");
}
// The part of the screen the bar may blur behind itself. Older Windows shows
// the bar as a black box in that picture, and macOS and Linux may show the bar
// itself, so those keep plain pills.
function updateGlass() {
  if (
    process.platform !== "win32" ||
    Number(os.release().split(".")[2]) < 19041
  )
    return;
  ui("glass", bar.isVisible() ? primary().bounds : null);
}
function finish(message) {
  visibility?.restore();
  tray?.setToolTip(voice ? listeningTip() : "Opensky");
  disarm();
  busy = false;
  status(message);
  ui("link", "");
  if (compactVoice && !voice) {
    // A typed request is over, so its answer opens under the bar.
    setCompactBar(false);
    ui("compact", false);
  }
  if (message && voice && !/^(Done|Listening…|Paused|Working)/.test(message))
    showCaption(message, "done");
  else ui("caption", { phase: "" });
  ui("busy", false);
  setSessionState(takeover.paused ? "paused" : voice ? "listening" : "idle");
  if (!voice) {
    unwatchEscape();
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 300000);
  }
}
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  driver.hypr ? driver.cursor() : screen.getCursorScreenPoint();
let monitor;
function disarm() {
  clearInterval(monitor);
  monitor = null;
}
function arm() {
  disarm();
  let moved = watchMovement(config.pointerMode);
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let current;
      try {
        current = await cursor();
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      // A focused bar during a Gemini task is new input for that task,
      // not a takeover. Drop the old pointer baseline while it is open.
      if (
        live?.working?.() &&
        (bar.isFocused() || Date.now() - steeredAt < 220)
      ) {
        moved = watchMovement(config.pointerMode);
        return;
      }
      if (
        moved(current) ||
        syntheticInput.isUserTyping(driver.typing) ||
        bar.isFocused()
      ) {
        handleTakeover(current);
      }
    },
    driver.hypr ? 140 : 45,
  ));
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function media(kind, arg) {
  if (driver.hypr && kind !== "record") {
    const output = await driver.monitor();
    let img = nativeImage.createFromBuffer(
      await driver.screenshot(output.name),
    );
    if (img.isEmpty()) throw Error("No screen image from grim.");
    const { width, height } = img.getSize();
    if (kind === "crop") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", { id, kind, arg });
  });
}
function mark(s) {
  if (!overlay.isVisible()) overlay.setBounds(primary().bounds);
  overlay.showInactive();
  const persist = isPersistentMark(s);
  const key = s.id || `${s.action}:${Date.now()}:${Math.random()}`;
  const payload = { ...s, _key: key, _persist: persist };
  overlay.webContents.send("mark", payload);
  if (persist) {
    pinnedMarks.add(key);
    clearTimeout(clearMarks);
  } else if (!pinnedMarks.size) {
    const ttl = s.ttl ?? 12000;
    clearTimeout(clearMarks);
    if (ttl > 0) {
      clearMarks = setTimeout(() => {
        if (!pinnedMarks.size && !overlay.isDestroyed()) {
          overlay.hide();
          overlay.webContents.send("clear", { all: true });
        }
      }, ttl);
    }
  }
}
function clearOverlay(id) {
  if (overlay.isDestroyed()) return;
  if (id) {
    pinnedMarks.delete(id);
    overlay.webContents.send("clear", { id });
    if (!pinnedMarks.size) {
      clearTimeout(clearMarks);
    }
  } else {
    pinnedMarks.clear();
    clearTimeout(clearMarks);
    showCaption("", "clear");
    overlay.hide();
    overlay.webContents.send("clear", { all: true });
  }
}
async function openMacApp(name, url = null) {
  const openExec = promisify(execFile);
  const resolved = findMacApp(name) || (await mdfindMacApp(name));
  if (resolved) {
    await openExec("/usr/bin/open", url ? ["-a", resolved, url] : [resolved]);
    return url
      ? "Opened " + url + " in " + path.basename(resolved, ".app")
      : "Opened " + path.basename(resolved, ".app");
  }
  try {
    await openExec("/usr/bin/open", url ? ["-a", name, url] : ["-a", name]);
    return url ? "Opened " + url + " in " + name : "Opened " + name;
  } catch {
    return "Could not find " + name + ". Check if it is installed.";
  }
}
async function openProgram(name, targetApp = null) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) return "Could not open the " + name + " folder.";
    return "";
  }
  if (/^https?:\/\//i.test(name)) {
    const url = new URL(name).toString();
    if (mac && targetApp) {
      const alias = programs[targetApp] || programs[targetApp.toLowerCase()];
      const appName = alias ? alias[0] : targetApp;
      return openMacApp(appName, url);
    }
    if (process.platform === "win32" && targetApp) {
      const said = await openWindowsUrl(url, targetApp);
      if (said) return said;
    }
    await shell.openExternal(url);
    return "Opened " + url;
  }
  if (linux) return driver.launch(name);
  const alias = programs[name] || programs[name.toLowerCase()];
  if (mac) {
    if (!alias) return openMacApp(name);
    await promisify(execFile)("/usr/bin/open", ["-a", alias[0]]);
    return "";
  }
  if (process.platform === "win32") {
    let fallback = alias?.[1] || null;
    // An address no app handles only makes Windows show an error.
    if (
      fallback &&
      /^[a-z.]+:$/.test(fallback) &&
      !app.getApplicationNameForProtocol(fallback + "//")
    )
      fallback = null;
    // "the browser" is whichever one this computer opens links with.
    if (/^browser$/i.test(name))
      name = app.getApplicationNameForProtocol("https://") || name;
    const said = await openWinApp(name, { start: startWindows, fallback });
    if (said) return said;
  }
  return (
    "Could not find an app called " +
    name +
    " on this computer. Check the name, or look for it in the Start menu."
  );
}
// Starts a shortcut, program, Store app or address, separate from Opensky.
async function startWindows(target, args = []) {
  if (/^[a-z.]+:$/i.test(target)) return shell.openExternal(target);
  if (/\.lnk$/i.test(target) && !args.length) {
    const error = await shell.openPath(target);
    if (error) throw Error(error);
    return;
  }
  if (target.startsWith("shell:")) [target, args] = ["explorer.exe", [target]];
  await new Promise((resolve, reject) => {
    const child = require("node:child_process").spawn(target, args, {
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
// A web address in the browser the user named, not only the default one.
async function openWindowsUrl(url, name) {
  try {
    const shortcut = findWinApp(name);
    const exe = shortcut && shell.readShortcutLink(shortcut).target;
    if (!/\.exe$/i.test(exe || "")) return "";
    await startWindows(exe, [url]);
    return "Opened " + url + " in " + path.basename(shortcut, ".lnk");
  } catch {
    return "";
  }
}
async function act(steps, localOnly = false) {
  try {
    const result = await runAct(steps, localOnly);
    if (
      !localOnly &&
      keepFocus.shouldReturn() &&
      live?.working?.() &&
      bar.isVisible()
    )
      bar.focus();
    return result;
  } catch (err) {
    if (err?.code === "TAKEOVER" && !localOnly && live?.setPaused) {
      handleTakeover(await cursor().catch(() => null));
      return "Paused · You took control. Waiting for the user to finish before resuming with a fresh screenshot.";
    }
    throw err;
  }
}
// Where Opensky's own pointer was left, so the next request starts there.
let aiPlace = null;
let lastSwitch = null;
async function runAct(steps, localOnly = false) {
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const bounds = driver.hypr ? await driver.monitor() : primary().bounds;
  const mode = pointerMode(config.pointerMode);
  const speed = mouseSpeed(config);
  const pace = pointerPace(config);
  let last = await cursor(),
    virtualPt = aiPlace || last,
    result = "";
  const notes = [];
  let lastClickHit = null;
  let typeBlocked = false;
  if (!localOnly) {
    pendingZoomImage = null;
    beforeActionTree = lastUiTree;
    lastScroll = 0;
    lastSteps = steps;
  }
  const vCursor = useVirtualCursor();
  // Opensky's own pointer does the travelling. For the press itself it borrows
  // the real one for a moment and puts it back, because many Windows apps
  // ignore clicks that did not come from a mouse.
  const borrow = vCursor && process.platform === "win32" && !!driver.clickAt;
  const giveBack = async (saved, left) => {
    const now = driver.getCursorPos();
    // The user already moved on. Leave the pointer where they want it.
    if (saved && now && Math.hypot(now.x - left.x, now.y - left.y) < 3)
      driver.move(saved);
    last = await cursor();
  };
  const check = async () => {
    let steered = false;
    while (
      token === epoch &&
      live?.working?.() &&
      (bar.isFocused() || Date.now() - steeredAt < 220)
    ) {
      steered = true;
      if (bar.isFocused() && keepFocus.shouldYield()) await release();
      await delay(40);
    }
    const current = await cursor();
    if (token !== epoch) throw Error("Cancelled");
    if (steered) last = current;
    if (bar.isFocused()) throw takeoverError();
    if (
      movedDuringAction(mode, last, current) ||
      syntheticInput.isUserTyping(driver.typing)
    )
      throw takeoverError();
    return current;
  };
  await actionGate.runBatch(validate(steps), {
    bounds,
    localOnly,
    isTokenValid: () => token === epoch,
    getLast: () => last,
    setLast: (pt) => {
      if (pt) last = pt;
    },
    check,
    shouldCheck: (s) =>
      ![
        ...overlayActions,
        "clear",
        "theme",
        "open",
        "record",
        "terminal",
        "say",
        "wait",
        "ui_tree",
        "zoom_inspect",
        "copy_text",
      ].includes(s.action),
    notes,
    runStep: async (s, gate, observed) => {
      const a = s.action;
      const pointerInput = a.includes("click") || a === "scroll";
      const preHit = gate.hit || null;
      status(a.replaceAll("_", " ") + "…");
      if (a === "terminal") {
        const out = await runTerminal(s.text, {
          cwd: s.cwd || undefined,
          timeoutMs: s.timeoutMs,
          fullAccess: isFullAccess(config),
          log: logEvent,
        });
        notes.push(out);
        return true;
      }
      if (a === "say") {
        const msg = String(s.text || "")
          .trim()
          .slice(0, 400);
        if (msg) {
          showCaption(msg, "note", { x: s.x, y: s.y });
          logEvent("say", msg);
          notes.push(`On screen until the user answers: "${msg}"`);
        }
        return true;
      }
      if (overlayActions.includes(a)) {
        mark(s);
        return true;
      }
      if (a === "clear") {
        clearOverlay(s.id);
        return true;
      }
      if (a === "theme") {
        const next = applyTheme(theme, s);
        setTheme(next.theme);
        notes.push(next.note);
        return true;
      }
      if (a === "zoom_inspect") {
        const data = await media("zoom", { ...s, shapes: drawn.marks() });
        closeups.looked(s);
        const prefix = "data:image/jpeg;base64,";
        if (data?.startsWith(prefix)) {
          pendingZoomImage = data.slice(prefix.length);
          notes.push(
            `Zoomed closeup for x=${s.x}..${s.x + s.w}, y=${s.y}..${s.y + s.h} (grid labels are exact global 0-1000 screen coordinates).`,
          );
        } else {
          notes.push("Zoom capture unavailable.");
        }
        return true;
      }
      if (a === "copy_text") {
        const text = String(s.text);
        clipboard.writeText(text);
        notes.push(`Copied ${text.length} chars to clipboard.`);
        result = "Copied text to clipboard";
        return true;
      }
      if (a === "copy_region") {
        const data = await media("crop", s);
        await check();
        const prefix = "data:image/png;base64,";
        if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
        const image = new Blob(
          [Buffer.from(data.slice(prefix.length), "base64")],
          {
            type: "image/png",
          },
        );
        await clipboard.write([new ClipboardItem({ "image/png": image })]);
        result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
        return true;
      }
      if (a === "record") {
        const data = await media("record", s.seconds);
        if (token !== epoch) return false;
        const file = path.join(
          app.getPath("videos"),
          "Opensky-" + Date.now() + ".webm",
        );
        await fs.promises.writeFile(file, Buffer.from(data));
        result = "Saved " + file;
        return true;
      }
      if (a === "open") {
        const opened = await openProgram(s.text, s.app);
        if (opened) result = opened;
        if (!localOnly) await delay(300);
        return true;
      }
      if (a === "wait") {
        const note = await pauseFor(s, token, bounds);
        if (note) notes.push(note);
        return true;
      }
      if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
        throw Error("Allow Accessibility in Settings to control apps.");
      if (a === "window") {
        if (mac) {
          try {
            result = await runMacWindow(s, primary().workArea);
          } catch {
            result = "Could not resize front window.";
          }
        } else if (process.platform === "win32") {
          result = await runWinWindow(s, primary().workArea, physicalRect);
        } else {
          result = "Window tiling is supported on macOS and Windows.";
        }
        if (!localOnly) await delay(80);
        return true;
      }
      if (a === "ui_tree") {
        if (mac) {
          const tree = await readUiTree(primary().bounds, s.app || "");
          if (tree) {
            noteTree(tree);
            result = formatUiContext(tree, actionHistory, drawn.describe());
          } else {
            result = "No UI elements detected.";
          }
        } else if (process.platform === "win32") {
          const tree = await winTree(primary().bounds, s.app || "");
          if (tree) {
            noteTree(tree);
            result = formatUiContext(tree, actionHistory, drawn.describe());
          } else {
            result = "No UI elements detected.";
          }
        } else {
          result = "UI tree inspection is supported on macOS and Windows.";
        }
        return true;
      }
      if (a === "drag" || a === "drag_path") {
        const rawPoints =
          a === "drag"
            ? [
                { x: s.x, y: s.y },
                { x: s.x2, y: s.y2 },
              ]
            : s.points;
        const basePts = rawPoints.map((pt) => toScreenPoint(bounds, pt));
        const pts = a === "drag_path" ? catmullRomPoints(basePts, 6) : basePts;
        const button = s.button === "right" ? "right" : "left";
        const mapPoint = (pt) =>
          mac || driver.hypr ? pt : screen.dipToScreenPoint(pt);
        const p0 = pts[0];
        const moveFrames = pace.approach;
        const startPt = borrow ? virtualPt : last;
        const savedPhysical = borrow ? driver.getCursorPos() : null;
        for (const pt of interpolateDrag(startPt, p0, moveFrames)) {
          await check();
          if (!localOnly) showAiCursor(bounds, pt, { label: "Opensky" });
          virtualPt = pt;
          if (!borrow) {
            last = pt;
            await driver.move(mapPoint(pt));
          }
          await delay(pace.approachStep);
        }
        if (visibility.park(p0)) await delay(30);
        await check();
        if (borrow) {
          last = p0;
          await driver.move(mapPoint(p0));
          await delay(24);
        }
        const sendDown = (pt, mask) =>
          driver.mouseDown(mapPoint(pt), button, mask);
        const sendDrag = (pt, mask) =>
          driver.mouseDrag(mapPoint(pt), button, mask);
        const sendUp = (pt, mask) => driver.mouseUp(mapPoint(pt), button, mask);
        if (driver.holdModifiers && driver.mouseDown) {
          const execDrag = async (mask = 0) => {
            let dragPt = p0;
            last = p0;
            if (!localOnly)
              showAiCursor(bounds, dragPt, {
                dragging: true,
                trailReset: true,
                label: "Dragging",
              });
            sendDown(dragPt, mask);
            try {
              await delay(14);
              for (let k = 1; k < pts.length; k++) {
                const from = pts[k - 1];
                const to = pts[k];
                const dist = Math.hypot(to.x - from.x, to.y - from.y);
                const segFrames =
                  a === "drag"
                    ? s.frames ||
                      (speed === "slow"
                        ? 38
                        : Math.max(16, Math.min(48, Math.ceil(dist / 10))))
                    : Math.max(2, Math.min(6, Math.ceil(dist / 14)));
                for (const pt of interpolateDrag(from, to, segFrames)) {
                  await check();
                  dragPt = pt;
                  if (!localOnly)
                    showAiCursor(bounds, dragPt, {
                      dragging: true,
                      label: "Dragging",
                    });
                  virtualPt = last = pt;
                  sendDrag(dragPt, mask);
                  await delay(pace.dragStep);
                }
              }
            } finally {
              sendUp(dragPt, mask);
              if (!localOnly)
                showAiCursor(bounds, dragPt, { label: "Opensky" });
              if (savedPhysical) {
                await delay(24);
                await giveBack(savedPhysical, mapPoint(dragPt)).catch(() => {});
              }
            }
          };
          await syntheticInput.withModifier(() =>
            driver.holdModifiers(s.modifiers || [], execDrag),
          );
        }
        if (!localOnly) await delay(pace.afterDrag);
        return true;
      }
      const click = a.includes("click");
      const el = click ? gate.ctx?.element : null;
      // Tabs switch exactly, however many there are and however narrow. The
      // pointer is only needed when an app does not offer that.
      const switchTab = async () => {
        const done = !!el.selected || (await selectWinUi(el.rid));
        if (done)
          notes.push(
            el.selected
              ? `Tab "${el.t}" was already open.`
              : `Switched to tab "${el.t}".`,
          );
        return done;
      };
      const isTab =
        borrow && !localOnly && a === "click" && el?.r === "tab" && !!el.rid;
      if (isTab && el.offscreen) {
        lastClickHit = null;
        if (await switchTab()) return true;
        notes.push(
          `Could not switch to tab "${el.t}" because it is scrolled out of view. Scroll the tab strip or use the app's tab search.`,
        );
        return false;
      }
      // The gate has already aimed these on Windows.
      const aimed = click && process.platform === "win32" && !localOnly;
      if (s.match && !aimed && (a === "move" || pointerInput)) {
        const matched = resolveTargetByText(lastUiTree, s.match, s);
        if (matched) {
          s.x = matched.x;
          s.y = matched.y;
          s.target = matched.id;
        } else if (s.target == null && (s.x == null || s.y == null)) {
          notes.push(
            `No visible UI element matched "${s.match}". Call ui_tree, scroll to reveal it, or highlight with confirm-target and ask the user.`,
          );
          return false;
        }
      }
      if (s.target != null && !aimed && (a === "move" || pointerInput)) {
        const resolved = resolveTarget(lastUiTree, s.target);
        if (resolved) {
          s.x = resolved.x;
          s.y = resolved.y;
        } else if (s.x == null || s.y == null) {
          notes.push(
            `Target #${s.target} not found in current UI elements. Do NOT guess a random coordinate — call ui_tree, zoom_inspect, or highlight your best candidate with a yellow box/circle (id:'confirm-target') and ask the user to confirm.`,
          );
          return false;
        }
      }
      let targetPt = borrow ? virtualPt : last;
      if (s.x != null && (a === "move" || pointerInput)) {
        const p = toScreenPoint(bounds, s);
        const start = borrow ? virtualPt : last;
        const frames = vCursor ? pace.virtual : pace.travel;
        const path = vCursor
          ? interpolateArc(start, p, frames)
          : interpolateDrag(start, p, frames);
        for (const pt of path) {
          await check();
          targetPt = pt;
          if (!localOnly) showAiCursor(bounds, pt, { label: "Opensky" });
          virtualPt = pt;
          if (!borrow) {
            last = pt;
            await driver.move(
              mac || driver.hypr ? pt : screen.dipToScreenPoint(pt),
            );
          }
          if (frames > 1) await delay(pace.step);
        }
        // Hovering only means something with the real pointer.
        if (borrow && a === "move") {
          last = p;
          driver.move(screen.dipToScreenPoint(p));
        }
        if (frames === 1 && !a.includes("click")) await delay(25);
        if (a.includes("click")) await delay(16);
        if (
          !borrow &&
          (a.includes("click") ||
            (a === "scroll" && process.platform === "win32"))
        )
          observed = await check();
      }
      if (borrow && click && visibility.dodge(targetPt, primary().workArea))
        await delay(35);
      if (pointerInput && !borrow) {
        const moved = !localOnly
          ? visibility.dodge(last, primary().workArea)
          : visibility.park(last);
        if (moved) {
          await delay(35);
          observed = await check();
        }
        if (process.platform === "win32")
          alignWindowsPointer(last, observed, screen, driver.move, mode);
      }
      if (a.includes("click")) {
        let hit = null;
        typeBlocked = false;
        if (!localOnly && (mac || process.platform === "win32")) {
          hit =
            preHit ||
            (mac
              ? await hitTestUi(bounds, targetPt)
              : await winHit(bounds, targetPt));
          lastClickHit = hit;
          const note = clickNote(s, { ...gate, hit }, lastUiTree);
          if (note) notes.push(note);
          if (
            s.target == null &&
            hit?.hit &&
            ["statictext", "group", "image"].includes(hit.hit.r) &&
            lastUiTree?.elements?.length
          ) {
            const inputs = lastUiTree.elements
              .map((e, i) => ({ e, id: idOf(lastUiTree, i) }))
              .filter(({ e }) =>
                ["textarea", "input", "search", "combobox"].includes(e.r),
              )
              .slice(0, 4)
              .map(({ e, id }) => `#${id} ${e.r} "${e.t}" (${e.x},${e.y})`);
            if (inputs.length) {
              notes.push(
                `Tip: click(${s.x},${s.y}) hit ${hit.hit.r} instead of an input. Visible text inputs: ${inputs.join(" | ")}. Use target:<id> instead of guessing.`,
              );
            }
          }
        }
        if (!localOnly)
          showAiCursor(bounds, targetPt, { clicking: true, label: "Opensky" });
        if (isTab && (await switchTab())) {
          // Done without the pointer.
        } else if (borrow) {
          await check();
          const spot = screen.dipToScreenPoint(targetPt);
          const saved = driver.getCursorPos();
          await driver.clickAt(
            spot,
            a === "right_click" ? "right" : "left",
            a === "double_click" ? 2 : 1,
          );
          // Some apps ask where the pointer is while they handle the click.
          await delay(40);
          await giveBack(saved, spot);
        } else {
          await driver.click(
            last,
            a === "right_click" ? "right" : "left",
            a === "double_click" ? 2 : 1,
          );
        }
        await delay(45);
      }
      if (a === "scroll" && !localOnly) lastScroll = s.dy;
      if (a === "scroll") {
        // Scroll directly where the pointer already is (sidebars, lists, editors,
        // split panes) unless Gemini passed an explicit x,y or target.
        if (borrow) {
          // Scroll what the user asked about, not whatever is under their hand.
          const front = lastUiTree?.rect;
          const here = driver.getCursorPos();
          const inside = (p) =>
            !front ||
            (p.x >= front.x &&
              p.y >= front.y &&
              p.x < front.x + front.w &&
              p.y < front.y + front.h);
          const aim = screen.dipToScreenPoint(targetPt);
          const spot =
            s.x != null || (aiPlace && inside(aim))
              ? aim
              : inside(here)
                ? here
                : {
                    x: Math.round(front.x + front.w / 2),
                    y: Math.round(front.y + front.h / 2),
                  };
          await check();
          driver.move(spot);
          await delay(16);
          driver.scroll(s.dy);
          await delay(30);
          await giveBack(here, spot);
        } else await driver.scroll(s.dy);
      }
      if (pointerInput || a === "move") aiPlace = virtualPt;
      if (a === "press") {
        if (
          typeBlocked &&
          /^(?:enter|return)$/i.test(String(s.text || "").trim())
        ) {
          notes.push(
            "Skipped Enter because the preceding type action was blocked by the focus guard.",
          );
          typeBlocked = false;
          return false;
        }
        typeBlocked = false;
        let times = s.repeat || 1;
        // The same in separate calls: each one goes a window further back.
        if (!localOnly && isSwitch(s)) {
          const again =
            lastSwitch &&
            lastSwitch.token === token &&
            Date.now() - lastSwitch.at < 4000;
          if (again && times === 1) times = Math.min(12, lastSwitch.times + 1);
          lastSwitch = { at: Date.now(), times, token };
        } else lastSwitch = null;
        // Otherwise our global stop shortcut intercepts Escape before it
        // reaches the active app (e.g. leaving a text box in Excalidraw).
        const sendEscape =
          s.text.trim().toLowerCase() === "escape" &&
          globalShortcut.isRegistered("Escape");
        if (sendEscape) globalShortcut.unregister("Escape");
        try {
          // Letting go of Alt/Cmd between presses only swaps the same two windows.
          const switching = (
            mac
              ? /^(primary|ctrl)\s*\+\s*(?:shift\s*\+\s*)?tab$/i
              : /^(alt|ctrl)\s*\+\s*(?:shift\s*\+\s*)?tab$/i
          ).exec(s.text.trim());
          if (switching && times > 1) {
            const back = /shift/i.test(s.text) ? ["shift"] : [];
            await syntheticInput.withKey(() =>
              driver.holdModifiers([switching[1], ...back], async (mask) => {
                for (let r = 0; r < times; r++) {
                  if (token !== epoch) throw Error("Cancelled");
                  driver.press("tab", mask);
                  await delay(70);
                }
              }),
            );
          }
          for (let r = switching && times > 1 ? times : 0; r < times; r++) {
            if (token !== epoch) throw Error("Cancelled");
            try {
              await syntheticInput.withKey(() => driver.press(s.text));
            } catch (e) {
              if (/Unsupported shortcut/.test(e.message)) {
                result = `Unsupported shortcut "${s.text}". Use primary, shift, ctrl, alt, meta, enter, tab, escape, space, up/down/left/right, f1-f12, or a-z/0-9.`;
                break;
              }
              throw e;
            }
            if (r + 1 < times) await delay(pace.repeat);
          }
        } finally {
          if (sendEscape && token === epoch && (busy || voice)) watchEscape();
        }
      }
      if (a === "paste") {
        if (
          !localOnly &&
          (mac || process.platform === "win32") &&
          lastClickHit
        ) {
          const activeApp =
            typeof driver.activeApp === "function"
              ? driver.activeApp()
              : typeof driver.active?.() === "string"
                ? driver.active()
                : "";
          const blocked = checkTypeSafety(lastClickHit, activeApp);
          if (blocked) {
            logEvent("type-blocked", {
              reason: blocked,
              app: lastClickHit.app,
              role: lastClickHit.hit?.r,
            });
            notes.push(blocked);
            typeBlocked = true;
            return false;
          }
        }
        typeBlocked = false;
        await syntheticInput.withKey(() => driver.press("primary+v"));
        notes.push("Pasted from clipboard.");
        result = "Pasted from clipboard";
        return true;
      }
      if (a === "type") {
        if (
          !localOnly &&
          (mac || process.platform === "win32") &&
          lastClickHit
        ) {
          const activeApp =
            typeof driver.activeApp === "function"
              ? driver.activeApp()
              : typeof driver.active?.() === "string"
                ? driver.active()
                : "";
          const blocked = checkTypeSafety(lastClickHit, activeApp);
          if (blocked) {
            logEvent("type-blocked", {
              reason: blocked,
              app: lastClickHit.app,
              role: lastClickHit.hit?.r,
            });
            notes.push(blocked);
            typeBlocked = true;
            return false;
          }
        }
        typeBlocked = false;
        for (const chunk of linux ? [s.text] : s.text.match(/.{1,60}/gsu)) {
          await check();
          await syntheticInput.withKey(() => driver.type(chunk));
          await delay(12);
        }
      }
      // Switching keys and the taskbar say nothing about what came forward.
      if (
        !localOnly &&
        process.platform === "win32" &&
        ((a === "press" &&
          /(?:^|\+)\s*(?:alt|meta|win|windows|super)\s*(?:\+|$)|^(?:primary|ctrl)\s*\+\s*(?:shift\s*\+\s*)?[wnq]$/i.test(
            s.text.trim(),
          )) ||
          (click && gate.ctx?.element?.r === "taskbar"))
      ) {
        await delay(260);
        await check();
        const front = driver.activeApp();
        const title = driver.activeTitle().slice(0, 80);
        notes.push(
          !front || title === "Program Manager"
            ? "The desktop is in front now"
            : `In front now: ${front} "${title}"`,
        );
      }
      if (!localOnly) {
        const navKey =
          a === "press" &&
          /^(?:primary\+[\[\]rtwl]|primary\+shift\+t|enter|return)$/i.test(
            String(s.text || "").trim(),
          );
        await delay(
          Math.max(
            pace.settle,
            navKey ? 380 : a === "press" || a === "move" ? 18 : 45,
          ),
        );
      }
      return true;
    },
  });
  const combined = notes.length
    ? result
      ? [...notes, result].join(" | ")
      : notes.join(" | ")
    : result;
  if (!localOnly) {
    logEvent("tool-exec", {
      steps: steps.map(summarizeStep),
      result: combined.slice(0, 260),
      app: lastUiTree?.app || "",
      window: (lastUiTree?.window || "").slice(0, 80),
    });
  }
  return combined;
}
function configured() {
  return Boolean(config.provider || availableKey(config));
}
function connect() {
  if (!configured())
    throw Error(
      "Choose a connection in Settings and save before sharing your screen.",
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (mode === "vercel" && !key)
    throw Error("Add your Vercel AI Gateway API key in Settings.");
  if (mode === "openrouter" && !key)
    throw Error("Add your OpenRouter API key in Settings.");
  if (mode === "api" && !key)
    throw Error(
      "Add an OpenAI API key in Settings for voice and screen requests.",
    );
  const Client = {
    chatgpt: Subscription,
    api: Live,
    gemini: Gemini,
    routerlive: Gemini,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: OpenRouter,
    vercel: Vercel,
    custom: CustomGateway,
  }[mode];
  let settled;
  function prepare() {
    if (compactVoice || confirms.size || keepFocus.shouldReturn()) return;
    if (visibility.park()) {
      tray.setToolTip(voice ? listeningTip() : tr("Opensky · Working"));
      settled = delay(55);
    }
  }
  return (live = new Client(key, {
    prepare,
    provider: mode,
    fullAccess: isFullAccess(config),
    thinkingLevel: config.thinkingLevel || "",
    modelSpeed: config.modelSpeed === "fastest" ? "fastest" : "default",
    proactiveVideo: !!config.proactiveVideo,
    focusPlan:
      mode === "gemini" &&
      mac &&
      fs.existsSync(focuscode.binary) &&
      config.focusCode === true
        ? focuscode.planDesktop
        : undefined,
    model: modelSettings(config)[mode],
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    speed: config.speed,
    selected: (model) => ui("model", model),
    audioEnabled: !!config.routerAudio,
    localVoice: mode === "chatgpt" && !!config.localVoice,
    language: languageCode(config.language),
    preferences: [
      languageInstructions(config.language, app.getLocale()),
      config.preferences,
    ]
      .filter(Boolean)
      .join("\n"),
    cancel,
    shortcuts,
    act,
    wake: () => wakeWait?.(),
    setTitle: (title) => ui("title", title),
    takeZoomImage: () => {
      const img = pendingZoomImage;
      pendingZoomImage = null;
      return img;
    },
    context: desktopContext,
    memory: getMemory(),
    getHistory: syncHistory,
    recordHistory,
    onResumeCancelled: (reason) => takeover.cancel(reason || "new-request"),
    clearOverlay: (id) => clearOverlay(id),
    log: logEvent,
    speak: (chunks) => ui("audioOut", chunks),
    stopAudio: () => ui("audioStop"),
    done: finish,
    preview: () => {
      if (!compactVoice && !busy) visibility?.restore();
    },
    error: (message) => {
      logEvent("client-error", message);
      stop(message);
      if (
        mode === "chatgpt" &&
        /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
          message,
        )
      )
        ui("reconnect");
    },
    status: (text) => {
      busy = true;
      ui("busy", true);
      watchEscape();
      if (!confirms.size && !takeover.paused)
        setSessionState(text === "Thinking…" ? "thinking" : "working");
      status(text);
      ui("link", text === "Reconnecting…" ? tr(text) : "");
      // A new request answers the note that was waiting on screen.
      if (text === "Thinking…") showCaption("", "clear");
      else if (text && !/^[^.!?]{1,60}…$|seconds\.$/.test(text))
        showCaption(text, "speaking");
    },
    frame: async (background = false) => {
      const token = epoch;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) prepare();
      await settled;
      if (token !== epoch) return "";
      if (
        (mode === "gemini" || mode === "routerlive") &&
        (mac
          ? systemPreferences.isTrustedAccessibilityClient(false)
          : process.platform === "win32") &&
        (!lastUiTree || Date.now() - lastUiTreeAt > 1500)
      ) {
        if (!uiTreeRefreshing) {
          const reader = mac ? readUiTree : winTree;
          uiTreeRefreshing = reader(primary().bounds)
            .then((tree) => {
              if (tree) {
                noteTree(tree);
              }
            })
            .catch(() => {})
            .finally(() => {
              uiTreeRefreshing = null;
            });
        }
        await uiTreeRefreshing;
      }
      if (token !== epoch) return "";
      const marks =
        (mode === "gemini" || mode === "routerlive") &&
        lastUiTree?.elements?.length
          ? buildFrameMarks(lastUiTree, 85)
          : [];
      if (mode !== "gemini" && mode !== "routerlive") return media("frame");
      framesShown = true;
      await findShapes();
      if (token !== epoch) return "";
      return media("frame", { marks, shapes: drawn.marks() });
    },
    arm,
  }));
}
ipcMain.handle("settings", settings);
ipcMain.handle("localModels", (_, id) => discover(id));
ipcMain.handle("localSetup", () => localSetup());
ipcMain.handle("localGuide", () =>
  shell.openExternal(
    "https://github.com/saadkamal/opensky/blob/main/docs/local.md",
  ),
);
ipcMain.handle("getKey", (_, id) => {
  if (id === "vercel")
    return shell.openExternal(
      "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
    );
  if (id === "gemini")
    return shell.openExternal("https://aistudio.google.com/apikey");
  if (id === "routerlive" || id === "openrouter")
    return shell.openExternal("https://openrouter.ai/settings/keys");
  if (id === "api")
    return shell.openExternal("https://platform.openai.com/api-keys");
});
ipcMain.handle("save", (_, prefs) => {
  const next = saveConfig(config, prefs, safeStorage);
  if (prefs.provider === "openrouter") {
    const entry = routerList?.find((m) => m.id === prefs.model);
    next.routerAudio = entry?.audio ?? prefs.model === defaults.openrouter;
    if (!next.routerAudio) next.autoListen = false;
  }
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  stop();
  return settings();
});
ipcMain.on("resize", (_, h) => {
  if (bar.isDestroyed()) return;
  if (compactVoice) return;
  const height = Math.max(82, Math.min(670, Math.ceil(h)));
  const bounds = bar.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
  if (bounds.height !== height || bounds.y !== y)
    bar.setBounds({ ...bounds, y, width: 480, height });
});
function placeCompact(rect) {
  const area = screen.getDisplayMatching(rect).workArea;
  const within = (v, low, size, room) =>
    Math.round(Math.max(low, Math.min(v, low + room - size)));
  if (mac) bar.setResizable(true);
  try {
    bar.setBounds({
      ...rect,
      x: within(rect.x, area.x, rect.width, area.width),
      y: within(rect.y, area.y, rect.height, area.height),
    });
  } finally {
    if (mac) bar.setResizable(false);
  }
}
ipcMain.on("compactSize", (_, w, h) => {
  if (bar.isDestroyed() || !compactVoice) return;
  if (!Number.isFinite(w) || !Number.isFinite(h)) return;
  const width = Math.max(96, Math.min(420, Math.ceil(w)));
  const height = Math.max(48, Math.min(420, Math.ceil(h)));
  const b = bar.getBounds();
  if (b.width === width && b.height === height) return;
  // Grow and shrink around the flower, wherever it was dragged.
  placeCompact({ x: b.x + (b.width - width) / 2, y: b.y, width, height });
});
let dragFrom = null;
ipcMain.on("drag", (_, dx, dy) => {
  if (bar.isDestroyed() || !compactVoice) return;
  if (dx === "start") {
    dragFrom = bar.getBounds();
    return;
  }
  if (!dragFrom || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  placeCompact({
    ...bar.getBounds(),
    x: dragFrom.x + dx,
    y: dragFrom.y + dy,
  });
});
// Back to the flower, with the keyboard returned to the app in use.
ipcMain.on("fold", () => release().catch(() => {}));
ipcMain.on("stop", () => stop());
ipcMain.on("hide", () => {
  stop();
  bar.hide();
});
ipcMain.on("audio", (_, bytes) => {
  if (voice) live?.audio(bytes);
});
ipcMain.handle("voice", async (_, automatic = false) => {
  const requested = epoch;
  if (
    (["studio", "ollama", "vercel", "custom"].includes(provider()) ||
      (provider() === "chatgpt" && config.localVoice)) &&
    !whisperLanguage(config.language)
  )
    throw Error(
      "Whisper cannot transcribe this language. Use text or change your connection or language.",
    );
  if (provider() === "api" && !apiKey())
    throw Error("Add an OpenAI API key in Settings first.");
  if (mac)
    await requestMicrophone(
      systemPreferences,
      automatic ? null : openMicrophone,
    );
  if (requested !== epoch) return;
  let client;
  try {
    client = connect();
  } catch (e) {
    if (provider() === "chatgpt") ui("reconnect");
    throw e;
  }
  if (requested !== epoch) return;
  setCompactBar(true);
  ui("compact", true);
  if (client.voiceReady) {
    watchEscape();
    ui("busy", true);
    status(
      provider() === "chatgpt" && !config.localVoice
        ? tr("Connecting to ChatGPT…")
        : liveModels[provider()]
          ? tr("Connecting to Gemini Live…")
          : provider() === "openrouter"
            ? tr("Preparing OpenRouter…")
            : provider() === "minicpm"
              ? tr("Loading MiniCPM Live…")
              : tr("Checking local Whisper…"),
    );
    await desktopContext().catch(() => {});
    if (requested !== epoch) return;
    await client.voiceReady();
  }
  if (requested !== epoch) return;
  await release();
  if (requested !== epoch) return;
  const rate = client.rate || 24000;
  let usingNativeMic = false;
  if (
    mac &&
    !config.micId &&
    (app.isPackaged || process.env.OPENSKY_NATIVE_MIC === "1")
  ) {
    stopNativeMic();
    try {
      nativeMic = await startNativeMic(
        rate,
        (chunk) => {
          if (voice) live?.audio(chunk);
        },
        (err) => logEvent("mic-vpio-err", err),
      );
      if (requested !== epoch) {
        stopNativeMic();
        return;
      }
      usingNativeMic = true;
      logEvent("voice-start", { mode: "vpio", rate });
    } catch (e) {
      logEvent("mic-vpio-fallback", e.message);
      stopNativeMic();
    }
  }
  voice = true;
  setCompactBar(true);
  ui("busy", false);
  tray.setToolTip(listeningTip());
  watchEscape();
  setSessionState("listening");
  status(tr("Listening…"));
  return {
    capture: !driver.hypr,
    rate,
    nativeMic: usingNativeMic,
    micId: config.micId || "",
    speakerId: config.speakerId || "",
  };
});
// Prepare the local CLI during typing. No microphone, frames or prompt are sent.
ipcMain.on("warm", () => {
  if (!configured() || provider() !== "chatgpt" || live || busy || voice)
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
        if (
          /Sign in with ChatGPT|available ChatGPT vision model|Codex CLI/.test(
            message,
          )
        )
          ui("reconnect");
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch (e) {
    if (/Codex CLI/.test(e.message)) ui("reconnect");
  }
});
ipcMain.on("command", async (_, input) => {
  if (!input.trim()) return;
  takeover.cancel("new-request");
  confirms.cancelAll("new-request");
  // Typed input during a Gemini task steers the task instead of cancelling it.
  if (live?.steer?.(input)) {
    steeredAt = Date.now();
    await release();
    return;
  }
  const step = shortcuts.match(input, config.language);
  if (!step && !configured()) {
    ui("setup", input);
    return;
  }
  if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    await release();
    if (token !== epoch) return;

    if (step) {
      if (!["label", "open", "record", "copy_region"].includes(step.action))
        await delay(35);
      if (token !== epoch) return;
      const result = await act([step], true);
      if (token === epoch) {
        recordHistory(input, [step], result || "");
        shortcuts.completed(step);
        finish(result || tr("Done"));
      }
    } else {
      const client = connect();
      if (liveModels[provider()] && !linux) {
        setCompactBar(true);
        ui("compact", true);
        if (!bar.isVisible()) bar.showInactive();
      }
      await client.ask(input).catch((e) => client.fail(e.message));
    }
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
});
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Our bar and pointer must not hide the screen from the model.
  if (!linux) win.setContentProtection(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function showSettings() {
  show();
  ui("openSettings");
}
// The bar hides while Opensky works, and Windows drops the taskbar button of a
// hidden window. A minimized, empty window keeps one button there instead.
function taskbarButton() {
  const button = new BrowserWindow({
    title: "Opensky",
    icon: path.join(__dirname, "../assets/icon.png"),
    width: 1,
    height: 1,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
  });
  button.minimize();
  button.on("restore", () => {
    button.minimize();
    show();
  });
  button.on("closed", () => app.quit());
  app.setUserTasks(
    taskbarTasks(process.execPath, app.getAppPath(), app.isPackaged),
  );
}
// Groups the taskbar button, pinned icon and jump list under one app.
if (process.platform === "win32") app.setAppUserModelId("app.opensky.desktop");
if (!app.requestSingleInstanceLock() || process.argv.includes("--stop"))
  app.quit();
else
  app.whenReady().then(() => {
    locale = language(app.getPreferredSystemLanguages()[0] || app.getLocale());
    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object") config = saved;
      } catch {
        console.warn("Could not read preferences. Using defaults.");
      }
    }
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (req.frame !== bar.webContents.mainFrame) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          const video =
            sources.find((s) => s.display_id === String(primary().id)) ||
            (sources.length === 1 ? sources[0] : null);
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    overlay = windowFor("overlay", { focusable: false, ...primary().bounds });
    overlay.setIgnoreMouseEvents(true);
    bar = windowFor("bar", {
      width: 480,
      height: 94,
      ...(mac ? { type: "panel" } : {}),
    });
    visibility = new Visibility(bar);
    position(94);
    bar.on("show", updateGlass);
    bar.on("hide", updateGlass);
    bar.webContents.on("did-finish-load", updateGlass);
    if (process.platform === "win32")
      setInterval(() => {
        if (!bar.isDestroyed() && !bar.isFocused()) previous = driver.active();
      }, 200).unref();
    openShortcut.start(config.openShortcut);
    if (process.platform === "win32") {
      taskbarButton();
      warmWinUi();
      readStartApps().catch(() => {});
    }
    if (process.argv.includes(settingsFlag))
      bar.webContents.once("did-finish-load", () => ui("openSettings"));
    tray = new Tray(
      nativeImage
        .createFromPath(path.join(__dirname, "../assets/tray.png"))
        .resize({ width: 18, height: 18 }),
    );
    tray.setToolTip("Opensky");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: tr("Show Opensky"), click: show },
        { label: tr("Settings"), click: showSettings },
        { label: tr("Stop"), click: () => stop() },
        { label: tr("Check for Updates…"), click: () => updates.check() },
        { type: "separator" },
        { label: tr("Quit Opensky"), click: () => app.quit() },
      ]),
    );
    tray.on("click", show);
    updates.schedule(config.automaticUpdates);
    app.on("activate", show);
    app.on("second-instance", (_, argv) => {
      if (argv.includes("--stop")) {
        stop();
        bar.hide();
      } else if (argv.includes(settingsFlag)) showSettings();
      else show();
    });
    screen.on("display-metrics-changed", () => {
      updateGlass();
      if (compactVoice) setCompactBar(true, true);
      else position(bar.getBounds().height);
    });
    bar.once("ready-to-show", show);
    bar.webContents.on("render-process-gone", () => {
      confirms.cancelAll("missing-ui");
      takeover.dispose();
    });
    bar.on("closed", () => {
      takeover.dispose();
      confirms.cancelAll("missing-ui");
      disarm();
      stopNativeMic();
      clearTimeout(clearMarks);
      live?.close();
      auth?.close();
      app.quit();
    });
  });
app.on("will-quit", () => {
  closeWinUi();
  escapeWatcher?.stop();
  stopNativeMic();
  live?.close();
  auth?.close();
  globalShortcut.unregisterAll();
});
