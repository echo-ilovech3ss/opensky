// Persistent cross-session memory for Opensky (mode 0600 JSON on disk).
// Survives turn resets, context compression, reconnects, and full app restarts.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_FACTS = 120;
const MAX_TASKS = 40;
const MAX_TEXT = 360;

function clean(value, max = MAX_TEXT) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function normalizeTokens(text) {
  return new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2),
  );
}

function tokenOverlap(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const tok of a) if (b.has(tok)) shared++;
  return shared / Math.min(a.size, b.size);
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
            key: typeof f.key === "string" && f.key ? clean(f.key, 60) : null,
            text: clean(f.text),
            tag: clean(f.tag || "note", 40) || "note",
            hits: Number.isInteger(f.hits) && f.hits >= 0 ? f.hits : 0,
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
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      const payload = JSON.stringify(
        { version: 2, facts: this.facts, tasks: this.tasks },
        null,
        2,
      );
      const fd = fs.openSync(tmp, "w", 0o600);
      try {
        fs.writeFileSync(fd, payload, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (process.platform !== "win32") {
        fs.chmodSync(tmp, 0o600);
      }
      // Atomic rename with brief retry for Windows antivirus/indexer locks.
      let lastErr = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          fs.renameSync(tmp, this.filePath);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) throw lastErr;
    } catch {
      // Non-fatal: keep in-memory state working even if disk is read-only.
    }
  }

  remember(text, tag = "note", key = null) {
    const cleaned = clean(text);
    if (!cleaned) return { ok: false, error: "Nothing to remember." };
    const cleanTag = clean(tag || "note", 40) || "note";
    const cleanKey = key ? clean(key, 60).toLowerCase() : null;
    const textLow = cleaned.toLowerCase();
    const tokens = normalizeTokens(cleaned);

    // Match by explicit key first, then exact text match, then near-duplicate within same tag.
    let existing = cleanKey
      ? this.facts.find((f) => f.key && f.key.toLowerCase() === cleanKey)
      : null;
    if (!existing) {
      existing = this.facts.find((f) => f.text.toLowerCase() === textLow);
    }
    if (!existing && tokens.size >= 3) {
      existing = this.facts.find(
        (f) =>
          f.tag.toLowerCase() === cleanTag.toLowerCase() &&
          tokenOverlap(normalizeTokens(f.text), tokens) >= 0.8,
      );
    }

    const now = new Date().toISOString();
    if (existing) {
      existing.text = cleaned;
      existing.tag = cleanTag;
      if (cleanKey) existing.key = cleanKey;
      existing.updatedAt = now;
      this.save();
      return { ok: true, entry: existing, updated: true };
    }
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      key: cleanKey,
      text: cleaned,
      tag: cleanTag,
      hits: 0,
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
    const removedTexts = [];
    this.facts = this.facts.filter((f) => {
      const match =
        f.id.toLowerCase() === q ||
        (f.key && f.key.toLowerCase() === q) ||
        f.text.toLowerCase().includes(q);
      if (match) removedTexts.push(f.text.toLowerCase());
      return !match;
    });
    const removed = before - this.facts.length;
    const beforeTasks = this.tasks.length;
    this.tasks = this.tasks.filter((t) => {
      const hay = `${t.goal} ${t.summary}`.toLowerCase();
      if (hay.includes(q)) return false;
      for (const rt of removedTexts) {
        if (rt && rt.length >= 4 && hay.includes(rt)) return false;
      }
      return true;
    });
    const tasksRemoved = beforeTasks - this.tasks.length;
    if (removed > 0 || tasksRemoved > 0) this.save();
    return { ok: true, removed, tasksRemoved };
  }

  clear() {
    this.facts = [];
    this.tasks = [];
    this.save();
    return { ok: true };
  }

  stats() {
    return { facts: this.facts.length, tasks: this.tasks.length };
  }

  recall(query = "") {
    const q = clean(query).toLowerCase();
    if (!q) {
      return {
        facts: this.facts.slice(-30),
        tasks: this.tasks.slice(-12),
      };
    }
    const qTokens = normalizeTokens(q);
    const scoreFact = (f) => {
      const t = f.text.toLowerCase();
      const tag = f.tag.toLowerCase();
      const key = (f.key || "").toLowerCase();
      if (key === q || f.id.toLowerCase() === q) return 100;
      if (t.includes(q)) return 80;
      if (tag === q || tag.includes(q)) return 55;
      if (qTokens.size) {
        const fTokens = normalizeTokens(f.text + " " + f.tag);
        let hits = 0;
        for (const tok of qTokens) if (fTokens.has(tok)) hits++;
        if (hits > 0) return Math.round((hits / qTokens.size) * 45);
      }
      return 0;
    };
    const scoredFacts = this.facts
      .map((f, i) => ({ f, s: scoreFact(f), i }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || b.i - a.i)
      .slice(0, 25);

    let bumped = false;
    for (const x of scoredFacts) {
      x.f.hits = (x.f.hits || 0) + 1;
      bumped = true;
    }
    if (bumped) this.save();

    const tasks = this.tasks
      .filter(
        (t) =>
          t.goal.toLowerCase().includes(q) ||
          t.summary.toLowerCase().includes(q) ||
          t.app.toLowerCase().includes(q),
      )
      .slice(-12);
    return { facts: scoredFacts.map((x) => x.f), tasks };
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
      for (const f of this.facts.slice(-40)) {
        const keyPart = f.key ? ` (${f.key})` : "";
        lines.push(`- [${f.tag}]${keyPart} ${f.text}`);
      }
    }
    if (this.tasks.length) {
      lines.push("Recent completed tasks (oldest to newest):");
      for (const t of this.tasks.slice(-12)) {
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
