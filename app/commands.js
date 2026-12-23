const { quickCommand } = require("./languages");
const { shortcut } = require("./shortcuts");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  // Found among the installed apps. "zen" alone makes Windows open a folder.
  zen: ["Zen", null],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const mac = process.platform === "darwin";
// Examples steer the model, so they name apps this computer can have.
const exampleApps = mac
  ? "Zen, Adobe Photoshop, After Effects, Premiere Pro, VS Code, Photo Booth, Freeform, Discord, QuickTime Player"
  : "Zen, Google Chrome, Adobe Photoshop, After Effects, Premiere Pro, VS Code, Discord, Spotify, WhatsApp, Task Manager";
const appNames = [...Object.keys(programs), ...folders];

function spoken(input) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey,? )?open ?sky,? /, "")
    .replace(/^(?:can you |could you )/, "")
    .replace(/^please,? /, "")
    .replace(/,? please$/, "");
}
function local(input, language, platform = process.platform) {
  const literal = /^(type|label) ([\s\S]+)$/i.exec(input.trim());
  if (literal)
    return {
      action: literal[1].toLowerCase(),
      text: literal[2],
      ...(/^label$/i.test(literal[1]) ? { x: 500, y: 400 } : {}),
    };
  const text = spoken(input);
  const open = /^open (?:(?:my|the) )?([a-z]+)( folder)?$/.exec(text);
  if (
    open &&
    (folders.includes(open[1]) ||
      (!open[2] && Object.hasOwn(programs, open[1])))
  )
    return { action: "open", text: open[1] };
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact.
  const key =
    /^press ((?:(?:primary|ctrl|alt|shift|meta)\s*\+\s*){0,4}(?:[a-z0-9,./=;\-'\\`\[\]]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown|f1[0-2]?|f[1-9]))$/i;
  const chord = key.exec(input.trim()) || key.exec(text);
  if (chord) return { action: "press", text: chord[1] };
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language) {
    const previous = this.previous;
    this.reset();
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      /^(?:a little more|a bit more|scroll a little more)$/.test(spoken(input))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
const actions = [
  "open",
  "move",
  "click",
  "double_click",
  "right_click",
  "drag",
  "drag_path",
  "scroll",
  "press",
  "type",
  "window",
  "ui_tree",
  "zoom_inspect",
  "label",
  "box",
  "circle",
  "line",
  "arrow",
  "draw",
  "widget",
  "clear",
  "theme",
  "copy_text",
  "paste",
  "copy_region",
  "record",
  "terminal",
  "say",
  "wait",
];
const windowPresets = [
  "focus",
  "left",
  "right",
  "top",
  "bottom",
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
  "maximize",
  "center",
  "minimize",
  "hide",
  "close",
];
const dragModifiers = ["shift", "alt", "ctrl", "primary", "meta"];
const modifierAliases = {
  cmd: "primary",
  command: "primary",
  super: mac ? "primary" : "meta",
  win: mac ? "primary" : "meta",
  windows: "meta",
  option: "alt",
  opt: "alt",
  control: "ctrl",
};
function normalizeModifier(m) {
  if (typeof m !== "string") return "";
  const low = m.trim().toLowerCase();
  return Object.hasOwn(modifierAliases, low) ? modifierAliases[low] : low;
}
const shapeTypes = [
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
];
const number = { type: "number", minimum: 0, maximum: 1000 };
const maxSteps = 8;
const colorPattern =
  /^(?:#[0-9a-fA-F]{3,8}|none|transparent|rgba?\(\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}(?:\.\d+)?(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-zA-Z]{1,20})$/;
const idPattern = /^[A-Za-z0-9._:-]{1,80}$/;
const appPattern = /^[A-Za-z0-9][A-Za-z0-9 ._+&'()-]{0,79}$/;
const pathPattern = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]+$/;
const shapeSchema = {
  type: "object",
  required: ["type"],
  properties: {
    type: { type: "string", enum: shapeTypes },
    x: number,
    y: number,
    w: number,
    h: number,
    x2: number,
    y2: number,
    r: number,
    rx: number,
    ry: number,
    d: { type: "string" },
    points: {
      type: "array",
      maxItems: 64,
      items: {
        type: "object",
        required: ["x", "y"],
        properties: { x: number, y: number },
      },
    },
    text: { type: "string" },
    color: { type: "string" },
    fill: { type: "string" },
    strokeWidth: { type: "number", minimum: 0, maximum: 40 },
    size: { type: "number", minimum: 6, maximum: 200 },
    font: { type: "string", enum: ["sans", "serif", "mono", "handwriting"] },
    opacity: { type: "number", minimum: 0, maximum: 1 },
  },
};
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits, drags, window tiling, ui_tree, zoom_inspect (sharp closeup with 0–1000 coordinate rulers), and rich screen drawings/HUD widgets. Use theme with color and/or bg to change your on-screen text for the session, or text:'reset' to restore it. Coordinates and dimensions use 0 to 1000 on each axis. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["title", "steps"],
    properties: {
      title: {
        type: "string",
        description:
          "Name of the whole task in 2–4 words, like 'Compare flight prices' or 'Set up Docker'. Shown to the user while you work. Name the goal, never the current step, and keep it the same until the task changes.",
      },
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            x2: number,
            y2: number,
            r: { type: "number", minimum: 1, maximum: 500 },
            text: {
              type: "string",
              description:
                "Literal typing, copied text (copy_text), label, shortcut, https:// URL, or app name (listed aliases: " +
                appNames.join(", ") +
                `, plus any installed app like ${exampleApps}).`,
            },
            app: {
              type: "string",
              description: `Optional app name when opening a URL, arranging, focusing${mac ? "" : " or closing"} a window, or reading ui_tree (e.g. Zen, Google Chrome).`,
            },
            target: {
              type: "integer",
              minimum: 1,
              maximum: 2999,
              description:
                "Optional numbered UI element ID (#1, #2, ...) from [Desktop Context] / frame tags for click, double_click, right_click, move, or scroll.",
            },
            match: {
              type: "string",
              description:
                "Preferred over target: exact or partial visible label text (e.g. 'Everything I Hate About T3 Code', 'Message EC2', 'Submit message') for click, double_click, right_click, move, or scroll. Avoids off-by-one #id mistakes. Write the label in the language shown on screen. When several rows have the same button, add words from its row (e.g. 'Delete invoice.pdf'). This also finds rows further down the page, so use it instead of scrolling to look for them.",
            },
            direction: {
              type: "string",
              enum: ["up", "down"],
              description:
                "Always give this for scroll. up shows what is above, down shows what is below.",
            },
            dy: {
              type: "integer",
              description:
                "Scroll distance in pixels, 100 to 3000. About 600 is most of a page.",
            },
            seconds: {
              type: "number",
              description:
                "Recording length, 1–15 seconds. For wait, up to 60 seconds.",
            },
            until: {
              type: "string",
              description:
                "For wait: stop waiting as soon as this text is on screen, such as 'Build succeeded'.",
            },
            cwd: {
              type: "string",
              description:
                "Optional working directory for terminal action (requires Full Access Override).",
            },
            timeoutMs: {
              type: "integer",
              minimum: 1000,
              maximum: 60000,
              description: "Optional timeout in ms for terminal action.",
            },
            repeat: {
              type: "integer",
              minimum: 1,
              maximum: 12,
              description: "Repeat count (1–12) for fast key presses.",
            },
            button: { type: "string", enum: ["left", "right"] },
            modifiers: {
              type: "array",
              maxItems: 4,
              items: { type: "string", enum: dragModifiers },
              description:
                "Hold modifier keys during drag/drag_path (e.g. shift for perfect square/circle).",
            },
            frames: {
              type: "integer",
              minimum: 2,
              maximum: 60,
              description: "Interpolation steps for smooth drag.",
            },
            points: {
              type: "array",
              minItems: 2,
              maxItems: 64,
              items: {
                type: "object",
                required: ["x", "y"],
                properties: { x: number, y: number },
              },
              description: "Freehand stroke coordinates for drag_path.",
            },
            preset: {
              type: "string",
              enum: windowPresets,
              description: mac
                ? "Window tiling preset for window action."
                : "What to do with the window: focus brings it forward (also when minimized), close closes it, the rest arrange it.",
            },
            id: {
              type: "string",
              description:
                "Overlay element ID to replace in-place or target with clear.",
            },
            title: { type: "string", description: "Header for widget card." },
            badge: {
              type: "string",
              description: "Short status pill in widget header.",
            },
            emoji: {
              type: "string",
              description: "Large emoji or icon for label/widget.",
            },
            color: {
              type: "string",
              description: "Accent/stroke/text color (hex, rgb, named).",
            },
            bg: {
              type: "string",
              description: "Background color or transparent.",
            },
            fill: {
              type: "string",
              description: "Fill color or none/transparent.",
            },
            strokeWidth: { type: "number", minimum: 1, maximum: 24 },
            size: {
              type: "string",
              enum: ["sm", "md", "lg", "xl", "hero"],
              description: "Overlay label/banner scale.",
            },
            variant: {
              type: "string",
              enum: ["pin", "tag", "banner", "card"],
              description:
                "Overlay label display style (pin has arrow; banner/tag float cleanly).",
            },
            font: {
              type: "string",
              enum: ["sans", "serif", "mono", "handwriting"],
              description: "Font style for on-screen label or text.",
            },
            ttl: {
              type: "integer",
              minimum: 0,
              maximum: 300000,
              description: "Overlay duration in ms; 0 keeps it until cleared.",
            },
            persist: { type: "boolean" },
            shapes: {
              type: "array",
              minItems: 1,
              maxItems: 128,
              items: shapeSchema,
              description:
                "SVG vector primitives (0–1000 space) for draw or inside widget.",
            },
            items: {
              type: "array",
              maxItems: 20,
              items: {
                type: "object",
                required: ["text"],
                properties: {
                  text: { type: "string" },
                  done: { type: "boolean" },
                },
              },
              description: "Checklist rows inside widget card.",
            },
          },
        },
      },
    },
  },
};
const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1000;
const validColor = (c) => typeof c === "string" && colorPattern.test(c.trim());
function validAppName(text) {
  if (typeof text !== "string" || !text) return false;
  const low = text.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(Object.prototype, low)) return false;
  return !text.includes("..") && appPattern.test(text);
}
function validOpenTarget(text) {
  if (folders.includes(text) || Object.hasOwn(programs, text)) return true;
  if (/^https?:\/\//i.test(text)) {
    try {
      const u = new URL(text);
      return (
        (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname
      );
    } catch {
      return false;
    }
  }
  return validAppName(text);
}
function validatePoint(p, label = "Invalid position") {
  if (!p || !unit(p.x) || !unit(p.y)) throw Error(label);
}
function validateShape(sh) {
  if (!sh || !shapeTypes.includes(sh.type)) throw Error("Invalid shape");
  for (const k of ["color", "fill"]) {
    if (sh[k] != null && !validColor(sh[k])) throw Error("Invalid color");
  }
  if (
    sh.strokeWidth != null &&
    (!Number.isFinite(sh.strokeWidth) ||
      sh.strokeWidth < 0 ||
      sh.strokeWidth > 40)
  )
    throw Error("Invalid stroke width");
  if (
    sh.opacity != null &&
    (!Number.isFinite(sh.opacity) || sh.opacity < 0 || sh.opacity > 1)
  )
    throw Error("Invalid opacity");
  if (sh.type === "circle") {
    if (
      !unit(sh.x) ||
      !unit(sh.y) ||
      !Number.isFinite(sh.r) ||
      sh.r <= 0 ||
      sh.r > 500
    )
      throw Error("Invalid shape");
  } else if (sh.type === "ellipse") {
    if (
      !unit(sh.x) ||
      !unit(sh.y) ||
      !Number.isFinite(sh.rx) ||
      sh.rx <= 0 ||
      sh.rx > 500 ||
      !Number.isFinite(sh.ry) ||
      sh.ry <= 0 ||
      sh.ry > 500
    )
      throw Error("Invalid shape");
  } else if (sh.type === "rect") {
    if (
      !unit(sh.x) ||
      !unit(sh.y) ||
      !Number.isFinite(sh.w) ||
      sh.w <= 0 ||
      !Number.isFinite(sh.h) ||
      sh.h <= 0 ||
      sh.x + sh.w > 1000 ||
      sh.y + sh.h > 1000
    )
      throw Error("Invalid shape");
  } else if (sh.type === "line") {
    if (!unit(sh.x) || !unit(sh.y) || !unit(sh.x2) || !unit(sh.y2))
      throw Error("Invalid shape");
  } else if (sh.type === "polyline" || sh.type === "polygon") {
    if (
      !Array.isArray(sh.points) ||
      sh.points.length < 2 ||
      sh.points.length > 64
    )
      throw Error("Invalid shape");
    for (const p of sh.points) validatePoint(p, "Invalid shape");
  } else if (sh.type === "path") {
    if (
      typeof sh.d !== "string" ||
      !sh.d ||
      sh.d.length > 4000 ||
      !pathPattern.test(sh.d)
    )
      throw Error("Invalid shape");
  } else if (sh.type === "text") {
    if (
      !unit(sh.x) ||
      !unit(sh.y) ||
      typeof sh.text !== "string" ||
      !sh.text ||
      sh.text.length > 500
    )
      throw Error("Invalid shape");
    if (
      sh.size != null &&
      (!Number.isFinite(sh.size) || sh.size < 6 || sh.size > 200)
    )
      throw Error("Invalid shape");
    if (
      sh.font != null &&
      !["sans", "serif", "mono", "handwriting"].includes(sh.font)
    )
      throw Error("Invalid font");
  }
}
function validateOverlayMeta(s) {
  if (s.id != null && (typeof s.id !== "string" || !idPattern.test(s.id)))
    throw Error("Invalid overlay id");
  for (const k of ["color", "bg", "fill"]) {
    if (s[k] != null && !validColor(s[k])) throw Error("Invalid color");
  }
  if (
    s.strokeWidth != null &&
    (!Number.isFinite(s.strokeWidth) || s.strokeWidth < 1 || s.strokeWidth > 24)
  )
    throw Error("Invalid stroke width");
  if (
    s.ttl != null &&
    (!Number.isInteger(s.ttl) || s.ttl < 0 || s.ttl > 300000)
  )
    throw Error("Invalid duration");
  if (s.size != null && !["sm", "md", "lg", "xl", "hero"].includes(s.size))
    throw Error("Invalid size");
  if (
    s.variant != null &&
    !["pin", "tag", "banner", "card"].includes(s.variant)
  )
    throw Error("Invalid variant");
  if (
    s.font != null &&
    !["sans", "serif", "mono", "handwriting"].includes(s.font)
  )
    throw Error("Invalid font");
}
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (
      s &&
      s.action === "press" &&
      !s.text &&
      !s.key &&
      (s.target != null ||
        Number.isInteger(s.element) ||
        (s.x != null && s.y != null))
    ) {
      s.action = "click";
    }
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    const a = s.action;
    if (a === "open" && !s.text && typeof s.app === "string" && s.app)
      s.text = s.app;
    if (
      a === "terminal" &&
      !s.text &&
      typeof s.command === "string" &&
      s.command
    )
      s.text = s.command;
    if (a === "press" && !s.text && typeof s.key === "string" && s.key)
      s.text = s.key;
    if (a === "label" && !s.text && typeof s.title === "string" && s.title)
      s.text = s.title;
    if (s.target == null && Number.isInteger(s.element)) s.target = s.element;
    if (
      s.target != null &&
      (!Number.isInteger(s.target) || s.target < 1 || s.target > 2999)
    )
      throw Error("Invalid target");
    const { x, y, w, h, x2, y2 } = s;
    validateOverlayMeta(s);
    if (s.modifiers != null) {
      if (!Array.isArray(s.modifiers) || s.modifiers.length > 4)
        throw Error("Invalid modifiers");
      const normMods = s.modifiers.map(normalizeModifier);
      if (normMods.some((m) => !dragModifiers.includes(m)))
        throw Error("Invalid modifiers");
      s.modifiers = normMods;
    }
    if (a === "press" && typeof s.text === "string" && s.text.trim()) {
      let chord = s.text.trim();
      if (!chord.includes("+") && /\s+/.test(chord)) {
        const parts = chord.split(/\s+/);
        if (
          parts.length >= 2 &&
          parts.length <= 5 &&
          parts
            .slice(0, -1)
            .every((p) => dragModifiers.includes(normalizeModifier(p)))
        ) {
          chord = [
            ...parts.slice(0, -1).map(normalizeModifier),
            parts.at(-1),
          ].join("+");
        }
      }
      if (s.modifiers?.length) {
        const existing = chord
          .split("+")
          .map((p) => normalizeModifier(p))
          .filter(Boolean);
        const prefix = [];
        for (const m of s.modifiers) {
          if (!existing.includes(m) && !prefix.includes(m)) prefix.push(m);
        }
        if (prefix.length) chord = [...prefix, chord].join("+");
      }
      s.text = chord;
    }
    if (
      ["open", "type", "press", "terminal", "say", "copy_text"].includes(a) &&
      (typeof s.text !== "string" || !s.text || s.text.length > 5000)
    )
      throw Error("Invalid text");
    if (
      a === "terminal" &&
      s.timeoutMs != null &&
      (!Number.isInteger(s.timeoutMs) ||
        s.timeoutMs < 1000 ||
        s.timeoutMs > 60000)
    )
      throw Error("Invalid duration");
    if (
      a === "terminal" &&
      s.cwd != null &&
      (typeof s.cwd !== "string" || s.cwd.length > 500)
    )
      throw Error("Invalid text");
    if (a === "label") {
      const hasText =
        typeof s.text === "string" &&
        s.text.length > 0 &&
        s.text.length <= 5000;
      const hasEmoji =
        typeof s.emoji === "string" &&
        s.emoji.length > 0 &&
        s.emoji.length <= 32;
      if (!hasText && !hasEmoji) throw Error("Invalid text");
    }
    if (
      a === "theme" &&
      (s.text != null ? s.text !== "reset" : !s.color && !s.bg)
    )
      throw Error("Choose a text or background color, or reset");
    if (a === "open" && !validOpenTarget(s.text))
      throw Error("Unsupported app");
    if (
      s.app != null &&
      ["open", "window", "ui_tree"].includes(a) &&
      !validAppName(s.app)
    )
      throw Error("Unsupported app");
    if (a === "scroll") {
      if (s.direction != null && !["up", "down"].includes(s.direction))
        throw Error("Scroll up or down");
      // The word is what was meant. The sign is easily mixed up.
      if (s.direction && (s.dy == null || Number.isInteger(s.dy)))
        s.dy = (Math.abs(s.dy || 0) || 600) * (s.direction === "up" ? -1 : 1);
      if (!Number.isInteger(s.dy) || Math.abs(s.dy) > 3000)
        throw Error("Invalid scroll amount");
    }
    if (
      s.repeat != null &&
      (a !== "press" ||
        !Number.isInteger(s.repeat) ||
        s.repeat < 1 ||
        s.repeat > 12)
    )
      throw Error("Invalid repeat count");
    if (s.button != null && !["left", "right"].includes(s.button))
      throw Error("Invalid button");
    if (
      s.frames != null &&
      (!Number.isInteger(s.frames) || s.frames < 2 || s.frames > 60)
    )
      throw Error("Invalid frames");
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (a === "wait") {
      if (s.seconds != null && !Number.isFinite(s.seconds))
        throw Error("Invalid duration");
      if (
        s.until != null &&
        (typeof s.until !== "string" || !s.until.trim() || s.until.length > 200)
      )
        throw Error("Invalid text");
    }
    if (
      s.match != null &&
      (typeof s.match !== "string" || !s.match.trim() || s.match.length > 200)
    )
      throw Error("Invalid match text");
    if (
      [
        "label",
        "box",
        "copy_region",
        "zoom_inspect",
        "drag",
        "widget",
      ].includes(a) ||
      (a === "move" && s.target == null && s.match == null) ||
      x != null ||
      y != null
    ) {
      if (!unit(x) || !unit(y)) throw Error("Invalid position");
    }
    if (a === "drag") {
      if (!unit(x2) || !unit(y2)) throw Error("Invalid drag target");
    }
    if (a === "drag_path") {
      if (
        !Array.isArray(s.points) ||
        s.points.length < 2 ||
        s.points.length > 64
      )
        throw Error("Invalid drag path");
      for (const p of s.points) validatePoint(p);
    }
    if (["box", "copy_region", "zoom_inspect"].includes(a)) {
      if (
        !Number.isFinite(w) ||
        w <= 0 ||
        !Number.isFinite(h) ||
        h <= 0 ||
        x + w > 1000 ||
        y + h > 1000
      )
        throw Error("Invalid region");
    }
    if (a === "line" || a === "arrow") {
      if (!unit(x) || !unit(y)) throw Error("Invalid position");
      const hasEnd = x2 != null || y2 != null;
      if (hasEnd) {
        if (!unit(x2) || !unit(y2)) throw Error("Invalid region");
      } else if (
        !Number.isFinite(w) ||
        w <= 0 ||
        !Number.isFinite(h) ||
        h <= 0 ||
        x + w > 1000 ||
        y + h > 1000
      ) {
        throw Error("Invalid region");
      }
    }
    if (a === "circle") {
      if (!unit(x) || !unit(y)) throw Error("Invalid position");
      if (s.r != null) {
        if (!Number.isFinite(s.r) || s.r <= 0 || s.r > 500)
          throw Error("Invalid region");
      } else if (
        !Number.isFinite(w) ||
        w <= 0 ||
        !Number.isFinite(h) ||
        h <= 0 ||
        x + w > 1000 ||
        y + h > 1000
      ) {
        throw Error("Invalid region");
      }
    }
    if (a === "draw") {
      if (!Array.isArray(s.shapes) || !s.shapes.length || s.shapes.length > 128)
        throw Error("Invalid drawing");
      if (w != null || h != null) {
        if (
          !unit(x) ||
          !unit(y) ||
          !Number.isFinite(w) ||
          w <= 0 ||
          !Number.isFinite(h) ||
          h <= 0 ||
          x + w > 1000 ||
          y + h > 1000
        )
          throw Error("Invalid region");
      }
      for (const sh of s.shapes) validateShape(sh);
    }
    if (a === "widget") {
      if (w != null && (!Number.isFinite(w) || w <= 0 || w > 1000))
        throw Error("Invalid region");
      if (h != null && (!Number.isFinite(h) || h <= 0 || h > 1000))
        throw Error("Invalid region");
      if (s.items != null) {
        if (
          !Array.isArray(s.items) ||
          s.items.length > 20 ||
          s.items.some(
            (it) =>
              !it ||
              typeof it.text !== "string" ||
              !it.text ||
              it.text.length > 300,
          )
        )
          throw Error("Invalid widget items");
      }
      if (s.shapes != null) {
        if (!Array.isArray(s.shapes) || s.shapes.length > 128)
          throw Error("Invalid drawing");
        for (const sh of s.shapes) validateShape(sh);
      }
      if (
        !s.title &&
        !s.text &&
        !s.emoji &&
        !s.badge &&
        !s.items?.length &&
        !s.shapes?.length
      )
        throw Error("Invalid widget");
    }
    if (a === "window") {
      const preset = s.preset || s.text;
      const hasBox = x != null || y != null || w != null || h != null;
      if (preset) {
        if (!windowPresets.includes(preset))
          throw Error("Unsupported window action");
      } else if (hasBox) {
        if (
          !unit(x) ||
          !unit(y) ||
          !Number.isFinite(w) ||
          w <= 0 ||
          !Number.isFinite(h) ||
          h <= 0 ||
          x + w > 1000 ||
          y + h > 1000
        )
          throw Error("Invalid region");
      } else {
        throw Error("Unsupported window action");
      }
    }
  }
  return joinSwitches(steps);
}
// Alt+Tab (Windows) or Cmd+Tab (macOS) twice in a row only returns to the first
// window. Joining them holds the modifier and steps two windows back.
const switchKeys = mac
  ? /^primary\s*\+\s*(?:shift\s*\+\s*)?tab$/i
  : /^alt\s*\+\s*(?:shift\s*\+\s*)?tab$/i;
const isSwitch = (s) => s?.action === "press" && switchKeys.test(s.text || "");
function joinSwitches(steps) {
  const out = [];
  for (const s of steps) {
    const last = out.at(-1);
    if (
      isSwitch(s) &&
      isSwitch(last) &&
      s.text.toLowerCase() === last.text.toLowerCase()
    )
      out[out.length - 1] = {
        ...last,
        repeat: Math.min(12, (last.repeat || 1) + (s.repeat || 1)),
      };
    else out.push(s);
  }
  return out.length === steps.length ? steps : out;
}
module.exports = {
  local,
  LocalCommands,
  programs,
  folders,
  windowPresets,
  validate,
  isSwitch,
  tool,
  maxSteps,
};
