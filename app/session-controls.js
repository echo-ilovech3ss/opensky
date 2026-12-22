// Shortcut, Escape, keep-focus and taskbar behaviour, kept apart from the
// Electron main process so each rule can be tested with a fake clock and keys.
const modifiers = ["Control", "Alt", "Shift", "Super"];
const namedKeys = new Set([
  "Space",
  "Tab",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
]);
// Taking these over system-wide would break ordinary editing or the desktop.
const reserved = new Set([
  "Alt+F4",
  "Alt+Tab",
  "Alt+Space",
  "Super+L",
  ...["A", "C", "F", "S", "T", "V", "W", "X", "Y", "Z"].flatMap((key) => [
    "Control+" + key,
    "Super+" + key,
  ]),
]);

function normalizeAccelerator(value) {
  if (typeof value !== "string" || value.length > 60) return "";
  const parts = value.split("+").map((part) => part.trim());
  const key = parts.pop();
  if (parts.some((part) => !modifiers.includes(part))) return "";
  const functionKey = /^F(?:[1-9]|1\d|2[0-4])$/.test(key);
  if (!functionKey && !namedKeys.has(key) && !/^[A-Z0-9]$/.test(key)) return "";
  const used = modifiers.filter((name) => parts.includes(name));
  // Shift alone would swallow ordinary typing in every app.
  if (!functionKey && !used.some((name) => name !== "Shift")) return "";
  const accelerator = [...used, key].join("+");
  return reserved.has(accelerator) ? "" : accelerator;
}

function defaultShortcut(platform = process.platform) {
  return platform === "win32" ? "Control+Shift+Space" : "Control+Space";
}

function shortcutLabel(accelerator, platform = process.platform) {
  const names = {
    Control: "Ctrl",
    Super: platform === "darwin" ? "Cmd" : "Win",
  };
  return accelerator
    .split("+")
    .map((part) => names[part] || part)
    .join(" + ");
}

// globalShortcut.register returns false when another app owns the shortcut.
class ShortcutManager {
  constructor(registry, onPress, platform = process.platform) {
    this.registry = registry;
    this.onPress = onPress;
    this.platform = platform;
    this.current = "";
  }
  register(accelerator) {
    try {
      return !!this.registry.register(accelerator, this.onPress);
    } catch {
      return false;
    }
  }
  start(saved) {
    const choices = [
      normalizeAccelerator(saved),
      defaultShortcut(this.platform),
      "Control+Space",
      "Alt+Space",
    ];
    this.current =
      [...new Set(choices)].find((item) => item && this.register(item)) || "";
    return this.current;
  }
  change(value) {
    const next = normalizeAccelerator(value);
    if (!next) throw Error("Use Ctrl, Alt or Win with another key.");
    const old = this.current;
    if (old) this.registry.unregister(old);
    if (this.register(next)) return (this.current = next);
    // Never leave the user without the shortcut that worked a moment ago.
    if (old && !this.register(old)) this.current = "";
    throw Error("Another app is using that shortcut. Try a different one.");
  }
  // The recorder has to see the keys, including the current shortcut.
  pause() {
    if (this.current) this.registry.unregister(this.current);
  }
  resume() {
    if (this.current && !this.registry.isRegistered(this.current))
      this.register(this.current);
  }
  label() {
    return this.current ? shortcutLabel(this.current, this.platform) : "";
  }
}

// Watches Escape without registering it, so one press still reaches the app
// the user is in. Two presses within a second stop the session.
class EscapeWatcher {
  constructor({
    pressed,
    ignored = () => false,
    onDouble,
    now = () => Date.now(),
    every = (fn, ms) => setInterval(fn, ms),
    clear = (id) => clearInterval(id),
    windowMs = 1000,
  }) {
    Object.assign(this, { pressed, ignored, onDouble, now, every, clear });
    this.windowMs = windowMs;
    this.timer = null;
  }
  start() {
    if (this.timer != null) return;
    this.first = -Infinity;
    // Discard a tap from before the session.
    this.down = !!this.pressed();
    this.timer = this.every(() => this.poll(), 30);
  }
  stop() {
    if (this.timer != null) this.clear(this.timer);
    this.timer = null;
  }
  poll() {
    const down = !!this.pressed();
    const rising = down && !this.down;
    this.down = down;
    if (!rising || this.ignored()) return;
    const at = this.now();
    if (at - this.first <= this.windowMs) {
      this.first = -Infinity;
      this.onDouble();
    } else this.first = at;
  }
}

const focusModes = ["automatic", "on", "off"];
function focusMode(value) {
  return focusModes.includes(value) ? value : "automatic";
}

// "Type to Opensky while it controls your apps". Automatic returns focus only
// to an unfinished draft, because taking focus closes menus in other apps.
class KeepFocus {
  constructor({ mode, now = () => Date.now(), idleMs = 1200 }) {
    Object.assign(this, { mode, now, idleMs });
    this.reset();
  }
  reset() {
    this.draft = false;
    this.typedAt = -Infinity;
  }
  typed(hasDraft) {
    this.draft = !!hasDraft;
    this.typedAt = this.now();
  }
  // The bar has focus and an action is waiting. Let the user finish typing.
  shouldYield() {
    return this.mode() !== "off" && this.now() - this.typedAt >= this.idleMs;
  }
  shouldReturn() {
    const mode = this.mode();
    return mode === "on" || (mode === "automatic" && this.draft);
  }
}

const settingsFlag = "--settings";
function taskbarTasks(execPath, appPath, packaged) {
  return [
    {
      program: execPath,
      arguments: packaged ? settingsFlag : `"${appPath}" ${settingsFlag}`,
      iconPath: execPath,
      iconIndex: 0,
      title: "Settings",
      description: "Open Opensky settings",
    },
  ];
}

module.exports = {
  normalizeAccelerator,
  defaultShortcut,
  shortcutLabel,
  ShortcutManager,
  EscapeWatcher,
  KeepFocus,
  focusMode,
  taskbarTasks,
  settingsFlag,
};
