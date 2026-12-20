// Persistent progress notes for one desktop task (Gemini Live).
// The model sees this block in every tool result so a long task survives
// sliding-window context compression and per-round restarts.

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
  return stopRegex.test(clean);
}

function joinUtterance(a, b) {
  if (!a) return b;
  if (!b) return a;
  return /\s$/.test(a) || /^[\s.,!?;:)]/.test(b) ? a + b : a + " " + b;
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

class TaskLedger {
  constructor({ maxActions = 40, maxSteering = 12 } = {}) {
    this.maxActions = maxActions;
    this.maxSteering = maxSteering;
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
    this.steering.push({ text: clean, delivered: false });
    if (this.steering.length > this.maxSteering)
      this.steering.splice(0, this.steering.length - this.maxSteering);
    return true;
  }
  undeliveredSteering() {
    return this.steering.filter((s) => !s.delivered).map((s) => s.text);
  }
  markSteeringDelivered() {
    for (const s of this.steering) s.delivered = true;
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
  joinUtterance,
  describeStep,
};
