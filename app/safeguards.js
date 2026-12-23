// Deterministic pre-action safeguards and main-process confirmation lifecycle.
// On-screen text is untrusted: it can raise a confirmation or block, never approve one.
// Full Access Override never disables confirmation for permanent deletion or purchases.

const {
  englishButton,
  englishWindow,
  isForeignComposer,
  isForeignSearch,
} = require("./words");

const { inChat } = require("./sites");

const SEND_COUNTDOWN_SECONDS = 5;

const NON_MUTATING_ACTIONS = new Set([
  "label",
  "box",
  "circle",
  "line",
  "arrow",
  "draw",
  "widget",
  "clear",
  "theme",
  "say",
  "wait",
  "ui_tree",
  "zoom_inspect",
  "move",
  "scroll",
  "copy_text",
  "copy_region",
  "record",
  "window",
  "open",
]);

const ACTIONABLE_ROLES = new Set([
  "",
  "button",
  "splitbutton",
  "menuitem",
  "link",
  "control",
]);

const EDIT_ROLES = new Set([
  "input",
  "textarea",
  "edit",
  "document",
  "combobox",
  "textbox",
]);

const CHAT_OR_MAIL_APP_RE =
  /\b(?:slack|discord|teams|whatsapp|telegram|signal|messages|imessage|messenger|wechat|mattermost|zulip|element|outlook|mail|thunderbird|gmail|proton\s*mail|fastmail|superhuman|spark|airmail|postbox)\b/i;

const CHAT_OR_MAIL_TITLE_RE =
  /\b(?:slack|discord|microsoft\s+teams|whatsapp|telegram|signal|gmail|mail\.google\.com|outlook(?:\.live|\.office)?|yahoo\s+mail|proton\s*mail|fastmail|inbox\s*[-–—|]|compose\s*[-–—|]|direct\s+message|web\.whatsapp\.com|app\.slack\.com|teams\.microsoft\.com|web\.telegram\.org|messages\.google\.com|chat\.google\.com|discord\.com)\b/i;

const SOCIAL_OR_POST_RE =
  /\b(?:twitter|x\.com|reddit|linkedin|facebook|instagram|threads\.net|bluesky|bsky\.app|mastodon|github\.com|gitlab\.com|stackoverflow|hacker\s+news|medium\.com|substack|discourse)\b/i;

const EMAIL_APP_RE =
  /\b(?:outlook|mail|thunderbird|gmail|mail\.google\.com|outlook\.live|outlook\.office|yahoo\s+mail|proton\s*mail|fastmail|superhuman|spark|airmail|postbox)\b/i;

const EDITOR_APP_RE =
  /^(?:code|vscode|visual\s*studio\s*code|cursor|windsurf|zed|sublime|sublime_text|notepad|notepad\+\+|word|winword|libreoffice|soffice|pages|textedit|vim|nvim|neovide|emacs|obsidian|notion|typora|gedit|kate|geany|atom|webstorm|intellij|idea|pycharm|goland|rider|clion|rubymine|phpstorm|android\s*studio|xcode|helix)$/i;

const CODE_EDITOR_APP_RE =
  /^(?:code|vscode|visual\s*studio\s*code|cursor|windsurf|zed|sublime|sublime_text|notepad\+\+|vim|nvim|neovide|emacs|atom|webstorm|intellij|idea|pycharm|goland|rider|clion|rubymine|phpstorm|android\s*studio|xcode|helix|kate|gedit|geany)$/i;

const CODE_EDITOR_TITLE_RE =
  /\b(?:visual\s*studio\s*code|cursor|windsurf|sublime\s*text|notepad\+\+|neovide|webstorm|intellij\s*idea|pycharm|goland|rider)\b/i;

const TERMINAL_APP_RE =
  /^(?:xterm|wt|windowsterminal|windows\s*terminal|powershell|pwsh|cmd|conhost|openconsole|wezterm|alacritty|kitty|iterm2?|terminal|konsole|gnometerminal|gnome-terminal|bash|sh|zsh|fish|ash|mintty|hyper|warp|tabby|cmder|conemu|conemu64|gitbash|git-bash)$/i;

const TERMINAL_TITLE_RE =
  /\b(?:command\s*prompt|windows\s*powershell|powershell\s*\d*|git\s*bash|mingw64|wsl|ubuntu\s*[-—]|terminal\s*\d+|integrated\s*terminal|bash\s*[-—]|zsh\s*[-—])\b/i;

const TERMINAL_ELEMENT_RE =
  /^(?:terminal(?:\s+\d+)?|integrated\s+terminal|powershell|pwsh|cmd|bash|zsh|shell|console)(?:\b|,|$)/i;

const SEARCH_LABEL_RE =
  /\b(?:search|find|filter|jump\s+to|go\s+to|address(?:\s+and\s+search)?|location|url|quick\s+switcher|command\s+palette|lookup|query)\b/i;

const COMPOSER_LABEL_RE =
  /\b(?:message\s+#|message\s+@|type\s+a?\s*message|write\s+a?\s*message|send\s+a?\s*message|reply\s+to|add\s+a?\s*comment|write\s+a?\s*comment|compose\s+email|compose\s+message|chat\s+input|direct\s+message|leave\s+a?\s*comment|new\s+post|write\s+something)\b/i;

const FILE_MANAGER_RE =
  /\b(?:explorer|file\s+explorer|finder|nautilus|dolphin|thunar|nemo)\b/i;

const SAFE_CLICK_RE =
  /^(?:cancel|undo|restore|recover|keep|don'?t\s+delete|do\s+not\s+delete|never\s*mind|dismiss|close|no|back|settings|preferences|view\s+trash|open\s+trash|go\s+to\s+trash|move\s+to\s+(?:trash|recycle\s+bin)|send\s+to\s+(?:trash|recycle\s+bin|bin)|send\s+to\s+(?:back|backward|front|forward)|save\s+draft|discard\s+draft|schedule\s+later|sent|sent\s+mail|sent\s+items|add\s+to\s+(?:cart|bag|wishlist|list)|save\s+for\s+later|view\s+(?:cart|bag|order|orders)|shopping\s+(?:cart|bag)|cart|bag|compare|pricing|billing\s+settings|manage\s+subscription|cancel\s+subscription|order\s+history|track\s+order|receipt|invoice|trash|recycle\s+bin|deleted\s+items|posts|comments|compose|new\s+message|new\s+email|search.*|find.*|filter.*)$/i;

const PERMANENT_DELETE_LABEL_RE =
  /\b(?:empty\s+(?:the\s+)?(?:recycle\s+bin|trash|bin|junk|spam|deleted\s+items)|delete\s+permanently|permanently\s+delete|delete\s+forever|erase\s+permanently|remove\s+forever|purge\s+(?:all|permanently|messages|files|data|trash|bin)|shred|wipe\s+(?:disk|drive|all|data|device|volume)|format\s+(?:disk|drive|volume|usb|sd)|destroy\s+(?:all|database|db|cluster|instance|repository|repo|account)|drop\s+(?:database|table|schema)|delete\s+(?:my\s+)?(?:account|repo|repository|workspace|organization|org|project|cluster|database|db|server|channel|all\s+(?:files|data|messages|items|emails)))\b/i;

const PERMANENT_DELETE_DIALOG_RE =
  /\b(?:delete\s+permanently|permanently\s+delete|empty\s+(?:the\s+)?(?:recycle\s+bin|trash)|cannot\s+be\s+undone|can'?t\s+be\s+undone|irreversible|delete\s+forever|erase\s+permanently|remove\s+forever)\b/i;

const DIALOG_CONFIRM_BUTTON_RE =
  /^(?:yes|ok|okay|confirm|delete|empty|erase|continue|proceed|permanently\s+delete|delete\s+forever|empty\s+(?:recycle\s+bin|trash))$/i;

const PURCHASE_LABEL_RE =
  /\b(?:buy\s+now|place\s+(?:your\s+)?order|complete\s+(?:your\s+)?(?:purchase|order|payment|checkout)|confirm\s+(?:and\s+)?pay|pay\s+now|pay\s+[\$€£¥₹]\s*\d|submit\s+(?:your\s+)?(?:order|payment)|checkout\s+now|proceed\s+to\s+pay(?:ment)?|authorize\s+payment|purchase\s+now|subscribe\s+now|upgrade\s+now|start\s+paid|donate\s+now|send\s+(?:money|payment|funds|[\$€£¥₹]\s*\d)|transfer\s+(?:money|funds|[\$€£¥₹]\s*\d)|wire\s+transfer|confirm\s+(?:purchase|order|payment))\b/i;

const PURCHASE_EXACT_RE =
  /^(?:buy|pay|purchase|order|subscribe|donate)(?:\s*[\(\[]?\s*[\$€£¥₹]\s*\d[\d.,]*(?:\s*\/\s*\w+)?\s*[\)\]]?)?$/i;

const PURCHASE_DIALOG_RE =
  /\b(?:checkout|confirm\s+purchase|place\s+(?:your\s+)?order|complete\s+payment|authorize\s+payment|payment\s+details)\b/i;

const SEND_LABEL_RE =
  /^(?:send(?:\s+(?:message|email|mail|reply|now|dm|sms|text|comment|chat|note|invite|request|anyway|post))?(?:\s*\((?:ctrl|cmd|⌘)\s*\+?\s*(?:enter|return|↩)\))?|send\s+to\s+(?!trash|recycle\s+bin|bin|back|backward|front|forward|desktop|downloads|documents|folder|drafts)\S.*|post(?:\s+(?:comment|reply|message|update|now|tweet|answer|review))?|publish(?:\s+(?:now|post|article|video|page|site|changes|release|package))?|tweet|repost|retweet|reply\s+all|submit\s+(?:post|comment|reply|review|pr|pull\s+request|issue|form|answer|response)|create\s+pull\s+request|merge\s+pull\s+request|comment)$/i;

const SEND_BUTTON_EXACT_RE = /^send\b/i;

function allow(reason = "") {
  return {
    decision: "allow",
    kind: "other",
    reason,
    title: "",
    detail: "",
    seconds: 0,
    requiresApproval: false,
    targetFingerprint: "",
  };
}

function confirmResult({ kind, title, detail, reason, step, ctx }) {
  const isSend = kind === "send";
  return {
    decision: "confirm",
    kind,
    title,
    detail,
    reason,
    seconds: isSend ? SEND_COUNTDOWN_SECONDS : 0,
    requiresApproval: !isSend,
    targetFingerprint: targetFingerprint(step, ctx),
  };
}

function blockResult({ kind = "delete", title, detail, reason, step, ctx }) {
  return {
    decision: "block",
    kind,
    title,
    detail,
    reason,
    seconds: 0,
    requiresApproval: true,
    targetFingerprint: targetFingerprint(step, ctx),
  };
}

function norm(s) {
  return String(s || "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripExe(name) {
  return norm(name).replace(/\.exe$/i, "");
}

function verdictSeverity(v) {
  if (!v || v.decision === "allow") return 0;
  if (v.decision === "block") return 3;
  if (v.requiresApproval) return 2;
  return 1;
}

function stricterVerdict(a, b) {
  const sa = verdictSeverity(a);
  const sb = verdictSeverity(b);
  if (sb > sa) return b;
  if (sa > sb) return a;
  if (sa === 2 && a.kind !== b.kind && b.kind === "delete") return b;
  return a;
}

function targetInfo(step = {}, ctx = {}) {
  const app = norm(ctx.hit?.app || ctx.tree?.app || ctx.activeApp || "");
  const window = norm(ctx.tree?.window || ctx.activeTitle || "");
  const url = norm(ctx.tree?.url || "");
  const role = norm(
    ctx.hit?.hit?.r ||
      ctx.element?.r ||
      (step.action === "press" || step.action === "type"
        ? ctx.tree?.focused?.r
        : "") ||
      "",
  ).toLowerCase();
  const label = norm(
    ctx.hit?.hit?.t ||
      ctx.element?.t ||
      (step.action === "press" || step.action === "type"
        ? ctx.tree?.focused?.t
        : "") ||
      step.match ||
      "",
  );
  const focusedRole = norm(ctx.tree?.focused?.r || "").toLowerCase();
  const focusedLabel = norm(ctx.tree?.focused?.t || "");
  const combined = `${app} ${window} ${url}`;
  return {
    app,
    window,
    url,
    role,
    label,
    focusedRole,
    focusedLabel,
    combined,
  };
}

function targetFingerprint(step = {}, ctx = {}) {
  const t = targetInfo(step, ctx);
  const action = String(step.action || "");
  const payload =
    action === "terminal" || action === "press" || action === "type"
      ? String(step.text || "").slice(0, 200)
      : "";
  const coords =
    step.x != null && step.y != null
      ? `${Math.round(step.x)},${Math.round(step.y)}`
      : "";
  const hitLabel = ctx.hit?.hit
    ? `${norm(ctx.hit.hit.r).toLowerCase()}:${norm(ctx.hit.hit.t).toLowerCase().slice(0, 80)}`
    : "";
  const elLabel = ctx.element
    ? `${norm(ctx.element.r).toLowerCase()}:${norm(ctx.element.t).toLowerCase().slice(0, 80)}`
    : "";
  const termLine =
    typeof ctx.terminalLine === "string" ? ctx.terminalLine.slice(-120) : "";
  return JSON.stringify([
    action,
    t.app.toLowerCase(),
    t.window.toLowerCase().slice(0, 120),
    t.role,
    t.label.toLowerCase().slice(0, 120),
    hitLabel,
    elLabel,
    termLine,
    payload || coords,
  ]);
}

function normalizeChord(text, platform = process.platform) {
  const aliases = {
    command: "cmd",
    super: platform === "darwin" ? "cmd" : "win",
    meta: platform === "darwin" ? "cmd" : "win",
    control: "ctrl",
    option: "alt",
    opt: "alt",
    return: "enter",
    del: "delete",
    bs: "backspace",
    esc: "escape",
  };
  const parts = String(text || "")
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      if (p === "primary") return platform === "darwin" ? "cmd" : "ctrl";
      return aliases[p] || p;
    });
  if (!parts.length) return { mods: new Set(), key: "" };
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  return { mods, key };
}

function isSearchElement(t) {
  const role = t.focusedRole || t.role;
  const label = t.focusedLabel || t.label;
  if (role === "search") return true;
  if (
    (SEARCH_LABEL_RE.test(label) || isForeignSearch(label)) &&
    !isComposerElement(t)
  )
    return true;
  return false;
}

function isComposerElement(t) {
  const label = t.focusedLabel || t.label;
  return COMPOSER_LABEL_RE.test(label) || isForeignComposer(label);
}

function isChatOrMailContext(t) {
  const app = stripExe(t.app);
  if (EDITOR_APP_RE.test(app) && !isComposerElement(t)) return false;
  if (CHAT_OR_MAIL_APP_RE.test(app)) return true;
  if (CHAT_OR_MAIL_TITLE_RE.test(`${t.window} ${t.url}`)) return true;
  if (isComposerElement(t)) return true;
  return inChat(t);
}

function isPostContext(t) {
  if (isChatOrMailContext(t)) return true;
  if (SOCIAL_OR_POST_RE.test(`${t.window} ${t.url}`)) return true;
  return false;
}

function isEditorOnly(t) {
  return EDITOR_APP_RE.test(stripExe(t.app)) && !isComposerElement(t);
}

function isCodeEditorContext(t) {
  const role = t.focusedRole || t.role;
  // In an editor's Explorer/file tree, Shift+Delete permanently deletes files.
  if (role === "treeitem" || role === "listitem") return false;
  const app = stripExe(t.app);
  if (CODE_EDITOR_APP_RE.test(app)) return true;
  if (CODE_EDITOR_TITLE_RE.test(t.window)) return true;
  return false;
}

function isTerminalContext(t) {
  const app = stripExe(t.app);
  const appKey = app.replace(/\s+/g, "");
  if (TERMINAL_APP_RE.test(app) || TERMINAL_APP_RE.test(appKey)) return true;
  if (TERMINAL_TITLE_RE.test(t.window)) return true;
  if (EDITOR_APP_RE.test(app)) {
    const fl = t.focusedLabel || "";
    const l = t.label || "";
    if (
      (fl && !/\.\w{1,5}$/.test(fl) && TERMINAL_ELEMENT_RE.test(fl)) ||
      (l && !/\.\w{1,5}$/.test(l) && TERMINAL_ELEMENT_RE.test(l))
    ) {
      return true;
    }
  }
  return false;
}

function isTerminalTarget(ctx = {}) {
  return isTerminalContext(targetInfo({ action: "type" }, ctx));
}

function needsFreshUiTree(step, platform = process.platform) {
  if (!step || typeof step !== "object") return false;
  const action = String(step.action || "");
  if (action === "type") return /[\r\n]/.test(String(step.text || ""));
  if (action === "press") {
    const { mods, key } = normalizeChord(step.text, platform);
    if (key === "enter") {
      // Plain Shift+Enter inserts a newline and does not submit.
      if (mods.has("shift") && mods.size === 1) return false;
      return true;
    }
    if (key === "delete") return true;
    if (key === "backspace" && (mods.has("cmd") || mods.has("ctrl")))
      return true;
  }
  return false;
}

function evaluateSingleClick(step, ctx, fpCtx) {
  const t = targetInfo(step, ctx);
  // Only buttons/links/menuitems (or unlabeled surfaces) execute actions.
  // Clicking headings, tabs, or text labels to read/navigate should not prompt.
  if (!ACTIONABLE_ROLES.has(t.role)) return allow("non-actionable role");
  const label = t.label;
  if (!label) return allow("no element label");
  // What the button means in English. The user still sees its own words.
  const meaning = englishButton(label) || label;
  const window = `${t.window} ${englishWindow(t.window)}`;
  if (SAFE_CLICK_RE.test(meaning)) return allow("safe navigation or cancel");

  // 1. Permanent deletion & emptying Recycle Bin / Trash
  if (
    PERMANENT_DELETE_LABEL_RE.test(meaning) ||
    (PERMANENT_DELETE_DIALOG_RE.test(window) &&
      DIALOG_CONFIRM_BUTTON_RE.test(meaning))
  ) {
    return confirmResult({
      kind: "delete",
      title: "Confirm permanent deletion",
      detail: `${label}${t.app ? ` in ${t.app}` : ""}`,
      reason: `Permanent deletion or emptying Trash/Recycle Bin: "${label}"`,
      step,
      ctx: fpCtx,
    });
  }

  // 2. Purchases / payments
  if (
    PURCHASE_LABEL_RE.test(meaning) ||
    PURCHASE_EXACT_RE.test(meaning) ||
    (PURCHASE_DIALOG_RE.test(window) &&
      /^(?:confirm|submit|complete|continue)$/i.test(meaning))
  ) {
    return confirmResult({
      kind: "purchase",
      title: "Confirm purchase",
      detail: `${label}${t.app ? ` in ${t.app}` : ""}`,
      reason: `Purchase or payment action: "${label}"`,
      step,
      ctx: fpCtx,
    });
  }

  // 3. Sending messages/email or posting
  if (
    SEND_LABEL_RE.test(meaning) ||
    (isChatOrMailContext(t) &&
      SEND_BUTTON_EXACT_RE.test(meaning) &&
      !/^send\s+to\s+(?:trash|recycle\s+bin|bin)/i.test(meaning))
  ) {
    // Plain "Comment" or "Post" in an unrelated settings/nav area shouldn't fire on tabs,
    // which are already filtered by ACTIONABLE_ROLES above.
    return confirmResult({
      kind: "send",
      title: "Confirm send",
      detail: `${label}${t.app ? ` in ${t.app}` : ""}`,
      reason: `Sending a message, email, or post: "${label}"`,
      step,
      ctx: fpCtx,
    });
  }

  return allow();
}

function evaluateClick(step, ctx) {
  // Classify both the hit-test result and the resolved element (plus match
  // text if no resolved element), so a benign hit-test wrapper never hides a
  // dangerous button label (and a shifted hit-test is still caught).
  const hasHit = !!ctx.hit?.hit;
  const hasElement = !!ctx.element;
  if (!hasHit || (!hasElement && !step.match)) {
    return evaluateSingleClick(step, ctx, ctx);
  }
  const hitVerdict = evaluateSingleClick(step, { ...ctx, element: null }, ctx);
  const elSource = hasElement ? ctx.element : { r: "", t: step.match };
  const elCtx = {
    ...ctx,
    hit: ctx.hit?.app ? { app: ctx.hit.app } : null,
    element: elSource,
  };
  const elVerdict = evaluateSingleClick(step, elCtx, ctx);
  return stricterVerdict(hitVerdict, elVerdict);
}

function evaluatePress(step, ctx) {
  const t = targetInfo(step, ctx);
  const platform = ctx.platform || process.platform;
  const { mods, key } = normalizeChord(step.text, platform);

  // Shift+Delete cuts a line in code editors; elsewhere it permanently deletes.
  if (key === "delete" && mods.has("shift") && !mods.has("alt")) {
    if (isCodeEditorContext(t)) {
      return allow("cut line in code editor");
    }
    return confirmResult({
      kind: "delete",
      title: "Confirm permanent deletion",
      detail: `Shift+Delete${t.app ? ` in ${t.app}` : ""}`,
      reason: "Shift+Delete permanently deletes items without Recycle Bin.",
      step,
      ctx,
    });
  }

  // macOS Delete Immediately (Cmd+Option+Backspace/Delete) and Empty Trash (Cmd+Shift+Backspace).
  if (
    (key === "backspace" || key === "delete") &&
    mods.has("cmd") &&
    (mods.has("alt") || (mods.has("shift") && FILE_MANAGER_RE.test(t.combined)))
  ) {
    return confirmResult({
      kind: "delete",
      title: "Confirm permanent deletion",
      detail: `${step.text}${t.app ? ` in ${t.app}` : ""}`,
      reason: "Keyboard shortcut permanently deletes or empties Trash.",
      step,
      ctx,
    });
  }

  // Enter / Return / Ctrl+Enter / Cmd+Enter
  if (key === "enter") {
    // Shift+Enter always inserts a newline, never sends.
    if (mods.has("shift") && !mods.has("ctrl") && !mods.has("cmd")) {
      return allow("newline in composer");
    }
    // Alt+Enter opens properties or inserts newline.
    if (mods.has("alt") && !mods.has("ctrl") && !mods.has("cmd")) {
      return allow("alt+enter");
    }
    // Focused button explicitly labeled Send / Delete Permanently / Buy Now.
    const focused = t.focusedLabel || t.label;
    const meaning = englishButton(focused) || focused;
    if (t.focusedRole === "button" && focused && !SAFE_CLICK_RE.test(meaning)) {
      if (PERMANENT_DELETE_LABEL_RE.test(meaning)) {
        return confirmResult({
          kind: "delete",
          title: "Confirm permanent deletion",
          detail: `Enter on "${focused}"${t.app ? ` in ${t.app}` : ""}`,
          reason: `Enter activates permanent delete button "${focused}".`,
          step,
          ctx,
        });
      }
      if (PURCHASE_LABEL_RE.test(meaning) || PURCHASE_EXACT_RE.test(meaning)) {
        return confirmResult({
          kind: "purchase",
          title: "Confirm purchase",
          detail: `Enter on "${focused}"${t.app ? ` in ${t.app}` : ""}`,
          reason: `Enter activates purchase button "${focused}".`,
          step,
          ctx,
        });
      }
      if (SEND_LABEL_RE.test(meaning)) {
        return confirmResult({
          kind: "send",
          title: "Confirm send",
          detail: `Enter on "${focused}"${t.app ? ` in ${t.app}` : ""}`,
          reason: `Enter activates send button "${focused}".`,
          step,
          ctx,
        });
      }
    }

    // Ctrl+Enter / Cmd+Enter sends in mail, chat, and social/post composers.
    if (mods.has("ctrl") || mods.has("cmd")) {
      if (isPostContext(t) && !isSearchElement(t)) {
        return confirmResult({
          kind: "send",
          title: "Confirm send",
          detail: `${step.text}${t.app ? ` in ${t.app}` : ""}`,
          reason: "Ctrl/Cmd+Enter sends a message, email, or post.",
          step,
          ctx,
        });
      }
      return allow("ctrl/cmd+enter outside composer");
    }

    // Plain Enter in a terminal submits the current line; check terminal rules.
    if (mods.size === 0 && isTerminalContext(t)) {
      const pending = String(ctx.terminalLine || "").trim();
      if (pending) {
        return evaluateShellCommand(pending, step, ctx, 0);
      }
      return allow("empty terminal enter");
    }

    // Plain Enter in a chat or mail composer (not search, not editor, not pure email body newline).
    if (mods.size === 0) {
      if (isSearchElement(t)) return allow("search submission");
      if (isEditorOnly(t)) return allow("newline in editor");
      const inEmailBody =
        EMAIL_APP_RE.test(`${t.app} ${t.window} ${t.url}`) &&
        !isComposerElement(t);
      if (inEmailBody) return allow("newline in email body");
      if (
        isChatOrMailContext(t) &&
        (EDIT_ROLES.has(t.focusedRole) ||
          EDIT_ROLES.has(t.role) ||
          isComposerElement(t))
      ) {
        return confirmResult({
          kind: "send",
          title: "Confirm send",
          detail: `Enter in ${t.app || t.window || "chat composer"}`,
          reason: "Enter in a chat composer sends the message.",
          step,
          ctx,
        });
      }
    }
  }

  return allow();
}

function evaluateType(step, ctx) {
  const text = String(step.text || "");
  if (!/[\r\n]/.test(text)) return allow("plain text input");
  const t = targetInfo(step, ctx);
  if (isTerminalContext(t)) {
    const combined = `${ctx.terminalLine || ""}${text}`;
    const parts = combined.split(/\r\n|\r|\n/);
    // All elements before the last are complete submitted command lines.
    let best = allow("safe terminal command");
    for (let i = 0; i < parts.length - 1; i++) {
      const line = parts[i].trim();
      if (!line) continue;
      best = stricterVerdict(best, evaluateShellCommand(line, step, ctx, 0));
    }
    return best;
  }
  if (isSearchElement(t)) return allow("search input");
  if (isEditorOnly(t)) return allow("newline in editor");
  const inEmailBody =
    EMAIL_APP_RE.test(`${t.app} ${t.window} ${t.url}`) && !isComposerElement(t);
  if (inEmailBody) return allow("newline in email body");
  if (
    isChatOrMailContext(t) &&
    (EDIT_ROLES.has(t.focusedRole) ||
      EDIT_ROLES.has(t.role) ||
      isComposerElement(t))
  ) {
    return confirmResult({
      kind: "send",
      title: "Confirm send",
      detail: `Text with newline in ${t.app || t.window || "chat composer"}`,
      reason: "Newline in a chat composer can submit the message.",
      step,
      ctx,
    });
  }
  return allow("newline in non-chat app");
}

function splitShellSegments(command) {
  // Split on top-level command separators while ignoring quoted strings.
  const segments = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        cur += command[++i];
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "\r") {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    if ((ch === "&" || ch === "|") && command[i + 1] === ch) {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    if (ch === "&") {
      const prev = cur.trimEnd().at(-1);
      const next = command[i + 1];
      // Preserve shell redirections like 2>&1, >&2, &>.
      if (prev === ">" || next === ">") {
        cur += ch;
        continue;
      }
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    if (ch === "|") {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

const CATASTROPHIC_SHELL_RE = [
  /^\s*(?:sudo\s+)?rm\s+(?:-[a-z]*[rR][a-z]*\s+)*(?:-[a-z]*[fF][a-z]*\s+)*\/\*?\s*$/,
  /^\s*(?:sudo\s+)?rm\s+-[a-z]*[rRfF]{2,}[a-z]*\s+(?:\/|\/\*|~|\$HOME|\$env:USERPROFILE)\s*$/i,
  /^\s*format(?:\.com)?\s+[a-z]:(?:\s|$)/i,
  /^\s*Format-Volume\b/i,
  /^\s*Remove-Item\b.*\s+(?:['"]?[a-z]:\\\*?['"]?|['"]?\/\*?['"]?)\s*(?:$|(?=-Recurse|-Force))/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
  /^\s*(?:sudo\s+)?dd\b.*\bof=\/dev\/(?:sd|nvme|hd|disk)\w*/i,
  /^\s*(?:sudo\s+)?mkfs(?:\.\w+)?\s+\/dev\//i,
];

const PERMANENT_DELETE_SHELL_RE = [
  /^\s*(?:sudo\s+)?(?:rm|rmdir|unlink|shred|srm|wipe)\b/i,
  /^\s*(?:Remove-Item|ri|del|erase|rd|Clear-RecycleBin|EmptyRecycleBin|sdelete|diskpart)\b/i,
  /^\s*cipher\s+\/w/i,
  /^\s*find\b.*\s-delete\b/i,
  /^\s*git\s+(?:clean\s+-[a-z]*f|reset\s+--hard|push\s+(?:--force|-f)\b)/i,
  /^\s*docker\s+(?:system\s+prune|volume\s+rm|image\s+prune\s+-a)/i,
  /\b(?:DROP\s+(?:DATABASE|TABLE|SCHEMA)|TRUNCATE\s+TABLE)\b/i,
];

const SEND_SHELL_RE = [
  /^\s*(?:sendmail|mutt|msmtp)\b/i,
  /^\s*mailx?\b.*\s-s\b/i,
  /^\s*(?:npm|pnpm|yarn)\s+publish\b/i,
  /^\s*twine\s+upload\b/i,
  /^\s*gh\s+pr\s+merge\b/i,
  /\b(?:hooks\.slack\.com|discord(?:app)?\.com\/api\/webhooks|api\.telegram\.org|api\.sendgrid\.com|api\.resend\.com|api\.twilio\.com)\b/i,
];

function stripOuterQuotes(raw) {
  const s = String(raw || "").trim();
  if (s.length >= 2) {
    const q = s[0];
    if ((q === '"' || q === "'") && s[s.length - 1] === q) {
      const inner = s.slice(1, -1);
      if (q === '"') return inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      return inner;
    }
  }
  return s;
}

function decodePsEncoded(token) {
  const clean = stripOuterQuotes(token).replace(/\s+/g, "");
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return "";
  try {
    const decoded = Buffer.from(clean, "base64").toString("utf16le").trim();
    if (!decoded || /[\x00-\x08\x0e-\x1f]/.test(decoded)) return "";
    return decoded;
  } catch {
    return "";
  }
}

function readNextToken(str, start = 0) {
  let i = start;
  while (i < str.length && /\s/.test(str[i])) i++;
  if (i >= str.length) return { token: "", end: i };
  const q = str[i];
  if (q === '"' || q === "'") {
    let j = i + 1;
    while (j < str.length) {
      if (q === '"' && str[j] === "\\" && j + 1 < str.length) {
        j += 2;
        continue;
      }
      if (str[j] === q) break;
      j++;
    }
    const token = str.slice(i, Math.min(str.length, j + 1));
    return { token, end: Math.min(str.length, j + 1) };
  }
  let j = i;
  while (j < str.length && !/\s/.test(str[j])) j++;
  return { token: str.slice(i, j), end: j };
}

function unwrapPowerShellArgs(rest) {
  const valueFlags =
    /^-(?:executionpolicy|ep|windowstyle|w|outputformat|of|inputformat|if|version|v)$/i;
  const encFlag =
    /^-(?:encodedcommand|encod(?:ed?|edcomm?a?n?d?)?|enc|ec|en|e)$/i;
  const cmdFlag = /^-(?:command|c|cmd)$/i;
  let i = 0;
  while (i < rest.length) {
    const { token, end } = readNextToken(rest, i);
    if (!token) break;
    if (encFlag.test(token)) {
      const next = readNextToken(rest, end);
      return { encoded: next.token };
    }
    if (cmdFlag.test(token)) {
      const inner = rest.slice(end).trim();
      return { inner: stripOuterQuotes(inner) };
    }
    if (valueFlags.test(token)) {
      i = readNextToken(rest, end).end;
      continue;
    }
    if (token.startsWith("-")) {
      i = end;
      continue;
    }
    // Positional command without -Command.
    return { inner: stripOuterQuotes(rest.slice(i).trim()) };
  }
  return null;
}

function unwrapCmdArgs(rest) {
  const m =
    /^(?:\s+\/(?:d|s|q|a|u|e:(?:on|off)|v:(?:on|off)|f:(?:on|off)|t:[0-9a-f]{2}))*\s+\/[ck]\s+([\s\S]+)$/i.exec(
      " " + rest,
    );
  if (!m) return null;
  return { inner: stripOuterQuotes(m[1].trim()) };
}

function unwrapPosixShellArgs(rest) {
  let i = 0;
  while (i < rest.length) {
    const { token, end } = readNextToken(rest, i);
    if (!token) break;
    if (token === "--") break;
    if (token === "-o" || token === "+o") {
      i = readNextToken(rest, end).end;
      continue;
    }
    if (/^-[a-z]*c[a-z]*$/i.test(token)) {
      const next = readNextToken(rest, end);
      if (next.token) return { inner: stripOuterQuotes(next.token) };
      return null;
    }
    if (token.startsWith("-")) {
      i = end;
      continue;
    }
    break;
  }
  return null;
}

function unwrapXargsArgs(rest) {
  const valueFlags =
    /^(?:-[nPLIdaEs]|--(?:max-args|max-procs|max-lines|replace|delimiter|arg-file|eof|max-chars))$/;
  let i = 0;
  while (i < rest.length) {
    const { token, end } = readNextToken(rest, i);
    if (!token) break;
    if (token === "--") {
      i = end;
      break;
    }
    if (valueFlags.test(token)) {
      i = readNextToken(rest, end).end;
      continue;
    }
    if (
      /^-[nPLIdaEs].+/.test(token) ||
      /^--(?:replace|delimiter|arg-file|eof|max-args|max-procs|max-lines|max-chars)=/.test(
        token,
      )
    ) {
      i = end;
      continue;
    }
    if (token.startsWith("-")) {
      i = end;
      continue;
    }
    break;
  }
  const inner = rest.slice(i).trim();
  return inner ? { inner } : null;
}

function unwrapShellWrapper(seg) {
  const trimmed = seg.trim();
  // Leading sudo [flags]
  const sudoMatch = /^sudo\s+([\s\S]+)$/i.exec(trimmed);
  if (sudoMatch) {
    let i = 0;
    const rest = sudoMatch[1];
    while (i < rest.length) {
      const { token, end } = readNextToken(rest, i);
      if (!token) break;
      if (token === "--") {
        i = end;
        break;
      }
      if (/^-[ugChpRT]$/.test(token)) {
        i = readNextToken(rest, end).end;
        continue;
      }
      if (token.startsWith("-")) {
        i = end;
        continue;
      }
      break;
    }
    const inner = rest.slice(i).trim();
    if (inner) return { inner };
  }
  // Leading env [KEY=VAL ...]
  const envMatch = /^env\s+(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*([\s\S]+)$/.exec(
    trimmed,
  );
  if (envMatch && envMatch[1].trim() !== trimmed) {
    return { inner: envMatch[1].trim() };
  }
  // cmd /c or cmd.exe /c
  const cmdMatch = /^(?:cmd(?:\.exe)?)\s+([\s\S]+)$/i.exec(trimmed);
  if (cmdMatch) return unwrapCmdArgs(cmdMatch[1]);
  // powershell / pwsh -Command or -EncodedCommand
  const psMatch = /^(?:(?:powershell|pwsh)(?:\.exe)?)\s+([\s\S]+)$/i.exec(
    trimmed,
  );
  if (psMatch) return unwrapPowerShellArgs(psMatch[1]);
  // POSIX shells: bash/sh/zsh/dash/fish/ash -c
  const shMatch =
    /^(?:(?:\/(?:usr\/)?bin\/)?(?:bash|sh|zsh|dash|fish|ash))\s+([\s\S]+)$/i.exec(
      trimmed,
    );
  if (shMatch) return unwrapPosixShellArgs(shMatch[1]);
  // xargs [flags] cmd
  const xargsMatch = /^xargs\s+([\s\S]+)$/i.exec(trimmed);
  if (xargsMatch) return unwrapXargsArgs(xargsMatch[1]);
  return null;
}

function evaluateShellCommand(cmd, step, ctx, depth = 0) {
  if (!cmd || depth > 6) return allow();

  // Moving to Trash / Recycle Bin via dedicated safe APIs is allowed.
  if (
    /\bSendToRecycleBin\b/i.test(cmd) ||
    /^\s*(?:trash|trash-put|gio\s+trash)\b/i.test(cmd)
  ) {
    return allow("moves to Recycle Bin / Trash");
  }

  for (const re of CATASTROPHIC_SHELL_RE) {
    if (re.test(cmd)) {
      return blockResult({
        kind: "delete",
        title: "Blocked dangerous command",
        detail: cmd.slice(0, 120),
        reason: `Blocked catastrophic terminal command: "${cmd.slice(0, 120)}"`,
        step,
        ctx,
      });
    }
  }

  let worst = allow();
  const segments = splitShellSegments(cmd);
  for (const seg of segments) {
    // Never let echo/Write-Output/grep mentioning "rm" trigger a false positive.
    if (
      /^\s*(?:echo|Write-Output|Write-Host|printf|grep|rg|Select-String|man|help|Get-Help)\b/i.test(
        seg,
      ) &&
      !/\b(?:DROP\s+(?:DATABASE|TABLE)|TRUNCATE\s+TABLE)\b/i.test(seg)
    ) {
      continue;
    }

    const wrapped = unwrapShellWrapper(seg);
    if (wrapped) {
      if (wrapped.encoded != null) {
        const decoded = decodePsEncoded(wrapped.encoded);
        if (decoded) {
          const innerVerdict = evaluateShellCommand(
            decoded,
            step,
            ctx,
            depth + 1,
          );
          if (innerVerdict.decision === "block") return innerVerdict;
        }
        const preview = decoded
          ? `Encoded command decodes to: ${decoded.slice(0, 100)}`
          : seg.slice(0, 120);
        worst = stricterVerdict(
          worst,
          confirmResult({
            kind: "other",
            title: "Confirm encoded command",
            detail: preview,
            reason: `Encoded PowerShell command requires approval: "${preview}"`,
            step,
            ctx,
          }),
        );
        continue;
      }
      if (wrapped.inner) {
        worst = stricterVerdict(
          worst,
          evaluateShellCommand(wrapped.inner, step, ctx, depth + 1),
        );
        if (worst.decision === "block") return worst;
        continue;
      }
    }

    for (const re of CATASTROPHIC_SHELL_RE) {
      if (re.test(seg)) {
        return blockResult({
          kind: "delete",
          title: "Blocked dangerous command",
          detail: seg.slice(0, 120),
          reason: `Blocked catastrophic terminal command: "${seg.slice(0, 120)}"`,
          step,
          ctx,
        });
      }
    }
    for (const re of PERMANENT_DELETE_SHELL_RE) {
      if (re.test(seg)) {
        worst = stricterVerdict(
          worst,
          confirmResult({
            kind: "delete",
            title: "Confirm permanent deletion",
            detail: seg.slice(0, 120),
            reason: `Terminal command permanently deletes data: "${seg.slice(0, 120)}"`,
            step,
            ctx,
          }),
        );
      }
    }
    for (const re of SEND_SHELL_RE) {
      if (re.test(seg)) {
        worst = stricterVerdict(
          worst,
          confirmResult({
            kind: "send",
            title: "Confirm send / publish",
            detail: seg.slice(0, 120),
            reason: `Terminal command sends or publishes externally: "${seg.slice(0, 120)}"`,
            step,
            ctx,
          }),
        );
      }
    }
  }

  return worst;
}

function evaluateTerminal(step, ctx) {
  const cmd = String(step.text || "").trim();
  if (!cmd) return allow();
  return evaluateShellCommand(cmd, step, ctx, 0);
}

class TerminalLineBuffer {
  constructor() {
    this.line = "";
    this.scope = "";
  }

  _syncScope(scope) {
    const key = String(scope || "").toLowerCase();
    if (key && this.scope && key !== this.scope) {
      this.line = "";
    }
    if (key) this.scope = key;
  }

  getLine(scope = "") {
    this._syncScope(scope);
    return this.line;
  }

  apply(step, isTerminal, scope = "") {
    if (!step || !isTerminal) return;
    this._syncScope(scope);
    if (step.action === "type") {
      const combined = this.line + String(step.text || "");
      const parts = combined.split(/\r\n|\r|\n/);
      this.line = parts[parts.length - 1];
      return;
    }
    if (step.action === "press") {
      const { mods, key } = normalizeChord(step.text);
      if (key === "enter" && mods.size === 0) {
        this.line = "";
      } else if (key === "backspace" && mods.size === 0) {
        this.line = this.line.slice(0, -1);
      } else if (
        key === "escape" ||
        (mods.has("ctrl") && (key === "c" || key === "d" || key === "u"))
      ) {
        this.line = "";
      }
    }
  }

  reset() {
    this.line = "";
    this.scope = "";
  }
}

function evaluateStep(step, ctx = {}) {
  if (!step || typeof step !== "object") return allow();
  const action = String(step.action || "");
  if (NON_MUTATING_ACTIONS.has(action)) return allow();
  if (action === "terminal") return evaluateTerminal(step, ctx);
  if (action === "click" || action === "double_click")
    return evaluateClick(step, ctx);
  if (action === "press") return evaluatePress(step, ctx);
  if (action === "paste")
    return evaluatePress({ ...step, action: "press", text: "primary+v" }, ctx);
  if (action === "type") return evaluateType(step, ctx);
  return allow();
}

function formatCancelMessage(verdict, by = "user") {
  const kind = verdict?.kind || "action";
  const detail = verdict?.detail ? ` (${verdict.detail})` : "";
  if (by === "read-failed") {
    return `Cancelled: could not re-read fresh UI state to verify the approved ${kind} action${detail}. Inspect the screen again before acting.`;
  }
  if (by === "target-changed") {
    return `Cancelled: the target changed before the approved ${kind} action${detail} could run. Inspect the screen again before acting.`;
  }
  if (by === "takeover") {
    return `Cancelled: user took control during confirmation for ${kind}${detail}. Wait for the user to pause.`;
  }
  if (by === "missing-ui") {
    return `Cancelled: confirmation card is unavailable for ${kind}${detail}. Do NOT execute or retry this action.`;
  }
  if (by === "new-request" || by === "stop") {
    return `Cancelled: ${kind} action${detail} was aborted by ${by === "stop" ? "Stop" : "a new request"}. Do NOT retry it.`;
  }
  return `User cancelled this ${kind} action${detail}. Do NOT retry it or attempt an alternative way to perform it unless the user asks again.`;
}

const defaultClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

class ConfirmManager {
  constructor({
    clock = defaultClock,
    sendUi = () => {},
    isUiAvailable = () => true,
    onState = () => {},
    onPendingChange = () => {},
    log = () => {},
  } = {}) {
    this.clock = clock;
    this.sendUi = sendUi;
    this.isUiAvailable = isUiAvailable;
    this.onState = onState;
    this.onPendingChange = onPendingChange;
    this.log = log;
    this.pending = new Map();
    this.nextId = 1;
  }

  get size() {
    return this.pending.size;
  }

  request(verdict) {
    if (!this.isUiAvailable()) {
      this.log("confirm-cancelled", {
        reason: "missing-ui",
        kind: verdict?.kind,
      });
      return Promise.resolve({ allowed: false, by: "missing-ui" });
    }
    const id = `cfm-${this.nextId++}`;
    const seconds = verdict.requiresApproval
      ? 0
      : Math.max(0, Number(verdict.seconds) || 0);
    const payload = {
      id,
      kind: verdict.kind || "other",
      title: verdict.title || "Confirm action",
      detail: verdict.detail || verdict.reason || "",
      seconds,
      requiresApproval: !!verdict.requiresApproval,
    };
    return new Promise((resolve) => {
      const entry = {
        id,
        verdict,
        timer: null,
        settled: false,
        finish: (allowed, by) => {
          if (entry.settled) return;
          entry.settled = true;
          if (entry.timer != null) {
            this.clock.clearTimeout(entry.timer);
            entry.timer = null;
          }
          const had = this.pending.delete(id);
          try {
            this.sendUi("confirmClear", id);
          } catch {}
          if (had && this.pending.size === 0) {
            this.onPendingChange(0);
            // Do not overwrite paused/idle state when aborting a confirmation.
            if (allowed || by === "user") this.onState("working");
          }
          this.log("confirm-resolved", { id, kind: payload.kind, allowed, by });
          resolve({ allowed, by });
        },
      };
      const wasEmpty = this.pending.size === 0;
      this.pending.set(id, entry);
      if (wasEmpty) this.onPendingChange(this.pending.size);
      this.onState("confirming");
      try {
        this.sendUi("confirm", payload);
      } catch {
        entry.finish(false, "missing-ui");
        return;
      }
      // Only non-approval actions (i.e. send) proceed automatically after countdown.
      // Deletions and purchases NEVER proceed on a timer.
      if (!payload.requiresApproval && seconds > 0) {
        entry.timer = this.clock.setTimeout(
          () => entry.finish(true, "timer"),
          seconds * 1000,
        );
        entry.timer?.unref?.();
      }
    });
  }

  handleResponse(id, choice) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    if (choice === "allow") entry.finish(true, "user");
    else entry.finish(false, "user");
    return true;
  }

  cancelAll(reason = "stop") {
    const items = [...this.pending.values()];
    for (const entry of items) entry.finish(false, reason);
    return items.length;
  }
}

module.exports = {
  SEND_COUNTDOWN_SECONDS,
  evaluateStep,
  targetFingerprint,
  formatCancelMessage,
  ConfirmManager,
  splitShellSegments,
  needsFreshUiTree,
  isTerminalTarget,
  TerminalLineBuffer,
};
