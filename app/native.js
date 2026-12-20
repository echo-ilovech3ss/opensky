// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const { windowsTyping } = require("./input-guard");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
  ";": [41, 186],
  "'": [39, 222],
  "\\": [42, 220],
  "`": [50, 192],
  f1: [122, 112],
  f2: [120, 113],
  f3: [99, 114],
  f4: [118, 115],
  f5: [96, 116],
  f6: [97, 117],
  f7: [98, 118],
  f8: [100, 119],
  f9: [101, 120],
  f10: [109, 121],
  f11: [103, 122],
  f12: [111, 123],
};
const modifierMasks = {
  primary: 1 << 20,
  meta: 1 << 20,
  shift: 1 << 17,
  ctrl: 1 << 18,
  alt: 1 << 19,
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const emit = (e) => {
    post(0, e);
    release(e);
  };
  let syntheticKeyAt = -Infinity;
  const mouseEvent = (type, p, right = false, mask = 0, clickCount = null) => {
    const e = mouse(null, type, p, +right);
    if (mask) flags(e, mask);
    if (clickCount != null) field(e, 1, clickCount);
    emit(e);
  };
  return {
    typing() {
      const idleMs = idle(1, 10) * 1000;
      if (idleMs >= 32) return false;
      const elapsed = performance.now() - syntheticKeyAt;
      if (elapsed >= 0 && elapsed < 75 && idleMs >= elapsed - 8) return false;
      return true;
    },
    move: (p, mask = 0) => mouseEvent(5, p, false, mask),
    mouseDown: (p, button = "left", mask = 0) =>
      mouseEvent(button === "right" ? 3 : 1, p, button === "right", mask, 1),
    mouseDrag: (p, button = "left", mask = 0) =>
      mouseEvent(button === "right" ? 7 : 6, p, button === "right", mask),
    mouseUp: (p, button = "left", mask = 0) =>
      mouseEvent(button === "right" ? 4 : 2, p, button === "right", mask, 1),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2])
          mouseEvent(type, p, right, 0, i);
    },
    scroll(dy) {
      const total = Math.round(-dy);
      if (!total) return;
      const steps = Math.min(12, Math.max(1, Math.ceil(Math.abs(total) / 80)));
      const base = Math.trunc(total / steps);
      let rem = total - base * steps;
      for (let i = 0; i < steps; i++) {
        const delta = base + (rem ? Math.sign(rem) : 0);
        if (rem) rem -= Math.sign(rem);
        if (delta) emit(wheel(null, 0, 1, "int", delta));
      }
    },
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      if (down) syntheticKeyAt = performance.now();
      emit(e);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          if (down) syntheticKeyAt = performance.now();
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const held = lib.func("int16_t GetAsyncKeyState(int)");
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE((unicode ? 4 : 0) | (down ? 0 : 2), 12);
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  return {
    active,
    focus,
    typing: () => windowsTyping(held),
    move: (p) => {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    mouseDown(p, button = "left") {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
      mouse(button === "right" ? 8 : 2, 0, 0, 0, 0);
    },
    mouseDrag(p) {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
    },
    mouseUp(p, button = "left") {
      if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
      mouse(button === "right" ? 16 : 4, 0, 0, 0, 0);
    },
    click(p, button, count) {
      const flag = button === "right" ? 8 : 2;
      for (let i = 0; i < count; i++) {
        mouse(flag, 0, 0, 0, 0);
        mouse(flag * 2, 0, 0, 0, 0);
      }
    },
    scroll: (dy) => mouse(2048, 0, 0, -dy >>> 0, 0),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const keyAliases = {
  cmd: "primary",
  command: "primary",
  super: "primary",
  win: "primary",
  control: "ctrl",
  option: "alt",
  opt: "alt",
  return: "enter",
  esc: "escape",
  del: "delete",
  bs: "backspace",
  back: "backspace",
  spacebar: "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  page_up: "pageup",
  pgup: "pageup",
  page_down: "pagedown",
  pgdn: "pagedown",
  plus: "=",
  minus: "-",
  slash: "/",
  comma: ",",
  period: ".",
  dot: ".",
};
const driver = mac ? quartz() : windows();
driver.press = (value) => {
  const chord = value
    .toLowerCase()
    .split("+")
    .map((s) => {
      const k = s.trim();
      return Object.hasOwn(keyAliases, k) ? keyAliases[k] : k;
    })
    .filter(Boolean);
  if (
    !chord.length ||
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifierMasks, k)),
    )
  )
    throw Error("Unsupported shortcut");
  let mask = 0;
  const held = [];
  try {
    for (const k of chord) {
      mask |= modifierMasks[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifierMasks[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask);
    }
  }
};
driver.holdModifiers = async (list = [], fn) => {
  const mods = list.map((m) => String(m).toLowerCase().trim()).filter(Boolean);
  if (mods.some((m) => !Object.hasOwn(modifierMasks, m)))
    throw Error("Unsupported modifier");
  let mask = 0;
  const held = [];
  try {
    for (const m of mods) {
      mask |= modifierMasks[m];
      driver.key(keys[m][mac ? 0 : 1], true, mask);
      held.unshift(m);
    }
    return await fn(mask);
  } finally {
    for (const m of held) {
      mask &= ~modifierMasks[m];
      driver.key(keys[m][mac ? 0 : 1], false, mask);
    }
  }
};
module.exports = driver;
