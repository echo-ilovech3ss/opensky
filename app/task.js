// Persistent progress notes for one desktop task (Gemini Live).
// The model sees this block in every tool result so a long task survives
// sliding-window context compression and per-round restarts.

const { isStopWord, englishButton } = require("./words");

const stopPhrases = [
  "stop",
  "stop it",
  "stop now",
  "stop that",
  "stop everything",
  "stop doing that",
  "stop what you(?:'re| are) doing",
  "stop (?:scrolling|clicking|typing|moving|working)",
  "cancel",
  "cancel that",
  "cancel it",
  "abort",
  "quit",
  "halt",
  "pause",
  "wait",
  "hold on",
  "never ?mind(?: that)?",
  "forget it",
  "forget that",
  "that(?:'s| is) enough",
  "enough",
];
const stopRegex = new RegExp("^(?:" + stopPhrases.join("|") + ")$", "i");

function cleanText(value, max = 300) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function isStopCommand(text) {
  let clean = cleanText(text)
    .replace(/[.!?,;:]+$/g, "")
    .trim();
  if (!clean) return false;
  clean = clean.replace(/^(?:(?:ok(?:ay)?|hey|please|no|nope|um+)[, ]+)+/i, "");
  clean = clean.replace(/[, ]+(?:please|now|thanks|thank you)$/i, "");
  return stopRegex.test(clean) || isStopWord(clean);
}

const unspaced =
  /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}。、！？，；：「」『』（）]/u;
function joinUtterance(a, b) {
  if (!a) return b;
  if (!b) return a;
  // Chinese, Japanese and Thai do not put spaces between words.
  const joined =
    /\s$/.test(a) ||
    /^[\s.,!?;:)。、！？，；：」』）।؟،]/.test(b) ||
    (unspaced.test(a.at(-1)) && unspaced.test(b[0]));
  return joined ? a + b : a + " " + b;
}

function describeStep(step) {
  if (!step || typeof step !== "object") return "?";
  const action = String(step.action || "?");
  const at =
    step.x != null && step.y != null
      ? `(${Math.round(step.x)},${Math.round(step.y)})`
      : "";
  switch (action) {
    case "scroll":
      return `scroll(${step.dy ?? ""})`;
    case "press":
      return `press(${JSON.stringify(String(step.text ?? ""))}${step.repeat > 1 ? ` x${step.repeat}` : ""})`;
    case "type":
      return `type(${JSON.stringify(String(step.text ?? "").slice(0, 40))})`;
    case "open":
      return `open(${JSON.stringify(String(step.text ?? ""))})`;
    case "terminal":
      return `terminal(${JSON.stringify(String(step.text ?? "").slice(0, 48))})`;
    case "say":
      return `say(${JSON.stringify(String(step.text ?? "").slice(0, 48))})`;
    case "drag":
      return `drag(${step.x},${step.y}->${step.x2},${step.y2})`;
    default:
      return action + at;
  }
}

// "How far are we?" in the middle of a task wants an answer, not a new plan.
const questionStart =
  /^(?:(?:hey|ok(?:ay)?|so|and|wait|opensky|skydive)[, ]+)*(?:what|why|how|where|when|which|who|is|are|am|do|does|did|have|has|tell me|explain|give me (?:a|an) (?:update|report|status)|update me|walk me through|status)\b/i;
const isQuestion = (text) =>
  /[?？؟]/.test(text) || questionStart.test(cleanText(text));

// The model names the task for the bar. Keep it to one short line.
function cleanTitle(value) {
  const text = cleanText(value, 200)
    .replace(/^["'“”‘’`*#\s]+|["'“”‘’`*.…!\s]+$/g, "")
    .trim();
  if (text.length <= 34) return text;
  const cut = text.slice(0, 35);
  const space = cut.lastIndexOf(" ");
  return (space > 12 ? cut.slice(0, space) : cut.slice(0, 34)) + "…";
}

const irreversibleLabelRegex =
  /\b(?:send|delete|remove|erase|trash|empty(?:\s+(?:the\s+)?)?(?:recycle\s+bin|trash)|buy|purchase|checkout|place\s+order|pay|submit|confirm|unsubscribe|revoke|discard|format|wipe|factory\s+reset|post|publish|tweet|transfer)\b/i;

const irreversibleCommandRegex =
  /\b(?:rm|del|erase|rmdir|rd|remove-item|clear-recyclebin|mkfs|dd|truncate|shutdown|reboot|stop-process|format)(?=[\s.;]|$)|\b(?:git\s+(?:push|clean|reset\s+--hard)|drop\s+(?:table|database)|npm\s+publish)\b/i;

function isPotentiallyIrreversible(steps) {
  const list = Array.isArray(steps) ? steps : [steps];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    if (
      (s.action === "click" || s.action === "double_click") &&
      typeof s.match === "string" &&
      (irreversibleLabelRegex.test(s.match) ||
        irreversibleLabelRegex.test(englishButton(s.match)))
    ) {
      return true;
    }
    if (
      s.action === "terminal" &&
      typeof s.text === "string" &&
      irreversibleCommandRegex.test(s.text)
    ) {
      return true;
    }
    // Enter is how most messages are sent, and it carries no label to check.
    if (s.action === "press" && /(?:^|\+)\s*(?:enter|return)$/i.test(s.text)) {
      return true;
    }
  }
  return false;
}

class TaskLedger {
  constructor({ maxActions = 40, maxSteering = 12 } = {}) {
    this.maxActions = maxActions;
    this.maxSteering = maxSteering;
    this.nextSteeringId = 1;
    this.reset();
  }
  reset() {
    this.goal = "";
    this.actions = [];
    this.steering = [];
    this.started = false;
    this.finished = false;
  }
  get active() {
    return this.started && !this.finished;
  }
  start(goal) {
    this.reset();
    this.started = true;
    this.goal = cleanText(goal, 400) || "Complete the user's request.";
  }
  finish() {
    if (this.started) this.finished = true;
  }
  record(steps, result = "") {
    if (!this.active) return;
    const list = Array.isArray(steps) ? steps : [steps];
    const summary = list
      .map(describeStep)
      .filter(Boolean)
      .join(", ")
      .slice(0, 220);
    if (!summary) return;
    this.actions.push({
      summary,
      result: cleanText(result, 180),
    });
    if (this.actions.length > this.maxActions)
      this.actions.splice(0, this.actions.length - this.maxActions);
  }
  steer(text) {
    const clean = cleanText(text, 300);
    if (!clean) return false;
    if (this.steering.at(-1)?.text === clean) return false;
    this.steering.push({
      id: this.nextSteeringId++,
      text: clean,
      delivered: false,
    });
    if (this.steering.length > this.maxSteering)
      this.steering.splice(0, this.steering.length - this.maxSteering);
    return true;
  }
  undeliveredSteering() {
    return this.steering.filter((s) => !s.delivered).map((s) => s.text);
  }
  undeliveredSteeringEntries() {
    return this.steering
      .filter((s) => !s.delivered)
      .map((s) => ({ id: s.id, text: s.text }));
  }
  markSteeringDelivered(ids) {
    if (!ids) {
      for (const s of this.steering) s.delivered = true;
      return;
    }
    const set = ids instanceof Set ? ids : new Set(ids);
    for (const s of this.steering) {
      if (set.has(s.id)) s.delivered = true;
    }
  }
  context() {
    if (!this.active) return "";
    const lines = ["[Task Progress]", "Goal: " + this.goal];
    if (this.actions.length) {
      lines.push("Completed steps (oldest to newest):");
      this.actions.forEach((entry, index) => {
        lines.push(
          `${index + 1}. ${entry.summary}${entry.result ? " => " + entry.result : ""}`,
        );
      });
    }
    if (this.steering.length) {
      lines.push("User said while you worked (apply this, keep going):");
      for (const entry of this.steering) lines.push("- " + entry.text);
    }
    lines.push(
      "Status: IN PROGRESS. Keep calling desktop until the goal is verified complete or you are blocked and need the user. Do not repeat steps that already succeeded unless the screen shows they did not work.",
    );
    return lines.join("\n");
  }
}

module.exports = {
  TaskLedger,
  isStopCommand,
  isPotentiallyIrreversible,
  joinUtterance,
  describeStep,
  cleanTitle,
  isQuestion,
};
