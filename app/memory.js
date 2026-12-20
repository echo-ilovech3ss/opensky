// Persistent cross-session memory for Opensky (mode 0600 JSON on disk).
// Survives turn resets, reconnects, and full app restarts.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_FACTS = 60;
const MAX_TASKS = 20;
const MAX_TEXT = 320;

function clean(value, max = MAX_TEXT) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

class MemoryStore {
  constructor(filePath) {
    this.filePath = filePath || null;
    this.facts = [];
    this.tasks = [];
    if (this.filePath) this.load();
  }

  load() {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (Array.isArray(raw?.facts)) {
        this.facts = raw.facts
          .filter((f) => f && typeof f.text === "string" && f.text.trim())
          .slice(-MAX_FACTS)
          .map((f) => ({
            id:
              typeof f.id === "string" ? f.id : crypto.randomUUID().slice(0, 8),
            text: clean(f.text),
            tag: clean(f.tag || "note", 40) || "note",
            updatedAt:
              typeof f.updatedAt === "string"
                ? f.updatedAt
                : new Date().toISOString(),
          }));
      }
      if (Array.isArray(raw?.tasks)) {
        this.tasks = raw.tasks
          .filter((t) => t && typeof t.goal === "string" && t.goal.trim())
          .slice(-MAX_TASKS)
          .map((t) => ({
            goal: clean(t.goal, 200),
            summary: clean(t.summary || "", 240),
            app: clean(t.app || "", 60),
            at: typeof t.at === "string" ? t.at : new Date().toISOString(),
          }));
      }
    } catch {
      // Corrupt or unreadable memory file starts fresh without crashing the app.
      this.facts = [];
      this.tasks = [];
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), {
        recursive: true,
        mode: 0o700,
      });
      const tmp = `${this.filePath}.tmp`;
      const payload = JSON.stringify(
        { version: 1, facts: this.facts, tasks: this.tasks },
        null,
        2,
      );
      fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal: keep in-memory state working even if disk is read-only.
    }
  }

  remember(text, tag = "note") {
    const cleaned = clean(text);
    if (!cleaned) return { ok: false, error: "Nothing to remember." };
    const cleanTag = clean(tag || "note", 40) || "note";
    const key = cleaned.toLowerCase();
    const existing = this.facts.find((f) => f.text.toLowerCase() === key);
    const now = new Date().toISOString();
    if (existing) {
      existing.text = cleaned;
      existing.tag = cleanTag;
      existing.updatedAt = now;
      this.save();
      return { ok: true, entry: existing, updated: true };
    }
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      text: cleaned,
      tag: cleanTag,
      updatedAt: now,
    };
    this.facts.push(entry);
    if (this.facts.length > MAX_FACTS) {
      this.facts.splice(0, this.facts.length - MAX_FACTS);
    }
    this.save();
    return { ok: true, entry, updated: false };
  }

  forget(query) {
    const q = clean(query).toLowerCase();
    if (!q) return { ok: false, removed: 0, error: "Specify what to forget." };
    const before = this.facts.length;
    this.facts = this.facts.filter(
      (f) => f.id.toLowerCase() !== q && !f.text.toLowerCase().includes(q),
    );
    const removed = before - this.facts.length;
    if (removed > 0) this.save();
    return { ok: true, removed };
  }

  recall(query = "") {
    const q = clean(query).toLowerCase();
    const facts = q
      ? this.facts.filter(
          (f) =>
            f.text.toLowerCase().includes(q) || f.tag.toLowerCase().includes(q),
        )
      : this.facts;
    const tasks = q
      ? this.tasks.filter(
          (t) =>
            t.goal.toLowerCase().includes(q) ||
            t.summary.toLowerCase().includes(q) ||
            t.app.toLowerCase().includes(q),
        )
      : this.tasks;
    return { facts: facts.slice(-25), tasks: tasks.slice(-12) };
  }

  recordTask(goal, summary = "", app = "") {
    const cleanGoal = clean(goal, 200);
    if (!cleanGoal) return;
    const cleanSummary = clean(summary, 240);
    const cleanApp = clean(app, 60);
    const last = this.tasks.at(-1);
    if (
      last &&
      last.goal.toLowerCase() === cleanGoal.toLowerCase() &&
      last.summary.toLowerCase() === cleanSummary.toLowerCase()
    ) {
      last.at = new Date().toISOString();
      if (cleanApp) last.app = cleanApp;
      this.save();
      return;
    }
    this.tasks.push({
      goal: cleanGoal,
      summary: cleanSummary,
      app: cleanApp,
      at: new Date().toISOString(),
    });
    if (this.tasks.length > MAX_TASKS) {
      this.tasks.splice(0, this.tasks.length - MAX_TASKS);
    }
    this.save();
  }

  context() {
    const lines = [];
    if (this.facts.length) {
      lines.push("Saved facts & user preferences:");
      for (const f of this.facts.slice(-30)) {
        lines.push(`- [${f.tag}] ${f.text}`);
      }
    }
    if (this.tasks.length) {
      lines.push("Recent completed tasks (oldest to newest):");
      for (const t of this.tasks.slice(-10)) {
        const appPart = t.app ? ` [${t.app}]` : "";
        const sumPart = t.summary ? ` -> ${t.summary}` : "";
        lines.push(`- ${t.goal}${appPart}${sumPart}`);
      }
    }
    if (!lines.length) return "";
    return "[Persistent Memory]\n" + lines.join("\n");
  }
}

module.exports = { MemoryStore, MAX_FACTS, MAX_TASKS };
