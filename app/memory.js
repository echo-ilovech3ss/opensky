// Persistent cross-session memory for Opensky (mode 0600 JSON on disk).
// Survives turn resets, context compression, reconnects, and full app restarts.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { plain } = require("./targets");

const MAX_FACTS = 500;
const MAX_TASKS = 60;
const MAX_TEXT = 360;
// Roughly 2,500 tokens, so a full memory never crowds out the screen.
const CONTEXT_CHARS = 9000;
const FORGET_LIMIT = 5;

function clean(value, max = MAX_TEXT) {
  return [
    ...String(value ?? "")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, max)
    .join("");
}

// Splits every language into words, including those written without spaces.
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
function tokens(text) {
  const out = new Set();
  for (const { segment, isWordLike } of segmenter.segment(plain(text)))
    if (isWordLike) out.add(segment);
  return out;
}

// Memory is a plain file, so secrets don't belong in it.
function luhn(digits) {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = d * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
}
const secretShape =
  /\b(?:sk-[\w-]{16,}|sk_live_\w{10,}|AIza[\w-]{30,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{12,}|eyJ[\w-]{10,}\.[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY/;
const secretWord =
  /(?:\b(?:password|passcode|passphrase|passwort|kennwort|contraseña|senha|mot de passe|parola|wachtwoord|hasło|şifre|kata sandi|mật khẩu|cvv|cvc|otp|api key|secret key|access token|seed phrase|(?:atm |card |bank |sim |phone )?pin(?: code)?)|пароль|पासवर्ड|كلمة (?:السر|المرور)|密码|密碼|パスワード|비밀번호|รหัสผ่าน)\s*(?:is|was|ist|es|é|est|to|for [^:=]{1,40} is|है|は|是|:|=|：|-)\s*\S{3,}/iu;
function looksSecret(text) {
  if (secretShape.test(text) || secretWord.test(text)) return true;
  return (text.match(/\d(?:[ -]?\d){12,18}/g) || []).some((n) =>
    luhn(n.replace(/\D/g, "")),
  );
}

const lasting = /prefer|profile|personal|identity|name|contact|language|access/;
const when = (value) =>
  Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : new Date().toISOString();
const pause = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

class MemoryStore {
  constructor(filePath) {
    this.filePath = filePath || null;
    this.facts = [];
    this.tasks = [];
    this.words = new WeakMap();
    this.saved = true;
    if (this.filePath) this.load();
  }
  get backupPath() {
    return this.filePath + ".bak";
  }
  get damagedPath() {
    return this.filePath + ".damaged";
  }

  // A crash can leave a half-written copy behind.
  dropLeftovers() {
    const dir = path.dirname(this.filePath);
    const own = path.basename(this.filePath);
    const left = (name) =>
      name.startsWith(own + ".") &&
      /^(?:\.bak)?\.\d+\.tmp$/.test(name.slice(own.length));
    try {
      for (const name of fs.readdirSync(dir))
        if (left(name)) fs.unlinkSync(path.join(dir, name));
    } catch {}
  }

  load() {
    this.dropLeftovers();
    let damaged = false;
    for (const file of [this.filePath, this.backupPath]) {
      let text;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch (e) {
        if (e.code !== "ENOENT") damaged = true;
        continue;
      }
      try {
        const raw = JSON.parse(text.replace(/^\ufeff/, ""));
        if (!raw || typeof raw !== "object" || Array.isArray(raw))
          throw Error("Not a memory file");
        this.read(raw);
        if (file !== this.filePath) {
          this.restored = true;
          this.save();
        }
        return;
      } catch {
        damaged = true;
        // Keep what is left so it can still be rescued by hand.
        if (file === this.filePath)
          try {
            fs.copyFileSync(file, this.damagedPath);
          } catch {}
      }
    }
    this.damaged = damaged;
  }

  read(raw) {
    this.facts = (Array.isArray(raw.facts) ? raw.facts : [])
      .filter((f) => f && typeof f.text === "string" && f.text.trim())
      .map((f) => ({
        id: typeof f.id === "string" ? f.id : crypto.randomUUID().slice(0, 8),
        key: typeof f.key === "string" && f.key ? clean(f.key, 60) : null,
        text: clean(f.text),
        tag: clean(f.tag || "note", 40) || "note",
        hits: Number.isInteger(f.hits) && f.hits >= 0 ? f.hits : 0,
        updatedAt: when(f.updatedAt),
      }));
    this.tasks = (Array.isArray(raw.tasks) ? raw.tasks : [])
      .filter((t) => t && typeof t.goal === "string" && t.goal.trim())
      .slice(-MAX_TASKS)
      .map((t) => ({
        goal: clean(t.goal, 200),
        summary: clean(t.summary || "", 240),
        app: clean(t.app || "", 60),
        at: when(t.at),
        ...(t.unfinished ? { unfinished: true } : {}),
      }));
    this.trim();
  }

  // Replaces the file in one step, so a crash never leaves half a memory.
  write(file, payload) {
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      const fd = fs.openSync(tmp, "w", 0o600);
      try {
        fs.writeFileSync(fd, payload, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
      for (const wait of [8, 25, 60, 120, 0]) {
        try {
          fs.renameSync(tmp, file);
          return;
        } catch (e) {
          if (!wait) throw e;
          // Antivirus and indexers hold new files open for a moment.
          pause(wait);
        }
      }
    } catch (e) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      throw e;
    }
  }

  // Returns false when only this session will remember.
  save() {
    if (!this.filePath) return (this.saved = true);
    const payload = JSON.stringify(
      { version: 3, facts: this.facts, tasks: this.tasks },
      null,
      2,
    );
    try {
      fs.mkdirSync(path.dirname(this.filePath), {
        recursive: true,
        mode: 0o700,
      });
      this.write(this.filePath, payload);
      this.saved = true;
    } catch {
      return (this.saved = false);
    }
    try {
      this.write(this.backupPath, payload);
    } catch {}
    return true;
  }
  // Something forgotten must not live on in a rescue copy.
  dropDamaged() {
    if (!this.filePath) return;
    try {
      fs.unlinkSync(this.damagedPath);
    } catch {}
  }

  tokensOf(fact) {
    const text = `${fact.key || ""} ${fact.tag} ${fact.text}`;
    const known = this.words.get(fact);
    if (known?.text === text) return known.set;
    const set = tokens(text);
    this.words.set(fact, { text, set });
    return set;
  }

  // What is worth keeping and showing first: standing preferences, things that
  // were asked for again, and recent notes.
  value(fact) {
    const days = Math.max(0, Date.now() - Date.parse(fact.updatedAt)) / 864e5;
    return (
      (fact.key ? 3 : 0) +
      (lasting.test(fact.tag.toLowerCase()) ? 3 : 0) +
      Math.min(4, Math.log2(1 + fact.hits)) +
      3 / (1 + days / 14)
    );
  }
  best(limit) {
    return this.facts
      .map((f, i) => ({ f, i, value: this.value(f) }))
      .sort((a, b) => b.value - a.value || b.i - a.i)
      .slice(0, limit);
  }
  trim() {
    if (this.facts.length <= MAX_FACTS) return;
    // The newest one always stays, or saving would silently do nothing.
    const keep = new Set(this.best(MAX_FACTS - 1).map((x) => x.f));
    const newest = this.facts.at(-1);
    if (keep.has(newest)) {
      const spare = this.best(MAX_FACTS).at(-1).f;
      keep.add(spare);
    } else keep.add(newest);
    this.facts = this.facts.filter((f) => keep.has(f));
  }

  remember(text, tag = "note", key = null) {
    const cleaned = clean(text);
    if (!cleaned) return { ok: false, error: "Nothing to remember." };
    if (looksSecret(cleaned) || (key && looksSecret(`${key}: ${cleaned}`)))
      return {
        ok: false,
        error:
          "Not saved. Memory is a plain file, so passwords, keys and card numbers don't belong in it. Suggest a password manager.",
      };
    const cleanTag = clean(tag || "note", 40) || "note";
    const cleanKey = key ? clean(key, 60).toLowerCase() : null;
    const sameKey = plain(cleanKey);
    const same = plain(cleaned) || cleaned;

    // Only the same key or the same words replace a fact. Two similar
    // sentences ("the dog is Rex", "the cat is Rex") are two facts.
    const existing =
      (sameKey && this.facts.find((f) => plain(f.key) === sameKey)) ||
      this.facts.find(
        (f) =>
          (plain(f.text) || f.text) === same &&
          (!sameKey || !f.key || plain(f.key) === sameKey),
      );
    // One that only carries on where the other ends adds detail to it.
    const longer =
      !existing &&
      !sameKey &&
      same.split(" ").length > 4 &&
      this.facts.find((f) => {
        const old = plain(f.text);
        return (
          f.tag.toLowerCase() === cleanTag.toLowerCase() &&
          old.split(" ").length > 4 &&
          (same.startsWith(old + " ") || old.startsWith(same + " "))
        );
      });
    return this.put(existing || longer, cleaned, cleanTag, cleanKey, !!longer);
  }
  put(existing, cleaned, cleanTag, cleanKey, extend) {
    const now = new Date().toISOString();
    if (existing) {
      const before = existing.text;
      if (!extend || cleaned.length > before.length) existing.text = cleaned;
      existing.tag = cleanTag;
      if (cleanKey) existing.key = cleanKey;
      existing.updatedAt = now;
      return {
        ok: true,
        entry: existing,
        updated: true,
        before,
        saved: this.save(),
      };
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
    this.trim();
    return { ok: true, entry, updated: false, saved: this.save() };
  }

  forget(query) {
    const asked = clean(query);
    const q = plain(asked);
    if (!asked || !q)
      return asked === "*"
        ? { ...this.clear(), everything: true }
        : { ok: false, removed: 0, error: "Specify what to forget." };
    const exact = this.facts.filter(
      (f) =>
        f.id.toLowerCase() === asked.toLowerCase() ||
        plain(f.key) === q ||
        plain(f.text) === q,
    );
    const has = this.finder(q);
    const matches = exact.length
      ? exact
      : this.facts.filter((f) => has(f.text) || has(f.key));
    // One loose word must not wipe half of the memory.
    if (matches.length > FORGET_LIMIT)
      return {
        ok: false,
        removed: 0,
        error: `${matches.length} memories match "${asked}", so nothing was removed. Ask which one, then forget it by its words or id: ${matches
          .slice(0, 12)
          .map((f) => `${f.id} "${f.text.slice(0, 60)}"`)
          .join(" | ")}`,
      };
    const gone = new Set(matches);
    this.facts = this.facts.filter((f) => !gone.has(f));
    const texts = matches.map((f) => plain(f.text)).filter((t) => t.length > 3);
    const beforeTasks = this.tasks.length;
    this.tasks = this.tasks.filter((t) => {
      const hay = plain(`${t.goal} ${t.summary}`);
      return !has(hay) && !texts.some((text) => hay.includes(text));
    });
    const tasksRemoved = beforeTasks - this.tasks.length;
    let saved = this.saved;
    if (matches.length || tasksRemoved) {
      saved = this.save();
      this.dropDamaged();
    }
    return {
      ok: true,
      removed: matches.length,
      tasksRemoved,
      saved,
      texts: matches.map((f) => f.text),
    };
  }
  // "cat" finds "my cat" and not "education". Scripts without spaces have no
  // word edges to respect.
  finder(q) {
    const spaced =
      !/[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Hang}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]/u.test(
        q,
      );
    return (text) => {
      const hay = plain(text);
      return spaced ? ` ${hay} `.includes(` ${q} `) : hay.includes(q);
    };
  }

  clear() {
    const removed = this.facts.length;
    this.facts = [];
    this.tasks = [];
    const saved = this.save();
    this.dropDamaged();
    return { ok: true, removed, saved };
  }

  stats() {
    return { facts: this.facts.length, tasks: this.tasks.length };
  }

  recall(query = "") {
    const q = plain(clean(query));
    if (!q)
      return { facts: this.facts.slice(-30), tasks: this.tasks.slice(-12) };
    const has = this.finder(q);
    const wanted = tokens(q);
    // Rare words say more than "my" or "the", in any language.
    const weight = new Map();
    for (const word of wanted) {
      let seen = 0;
      for (const f of this.facts) if (this.tokensOf(f).has(word)) seen++;
      weight.set(word, Math.log(1 + (this.facts.length + 1) / (seen + 0.5)));
    }
    const all = [...weight.values()].reduce((a, b) => a + b, 0) || 1;
    const score = (words, text, key) => {
      if (key && plain(key) === q) return 100;
      if (has(text)) return 80;
      let found = 0;
      for (const [word, w] of weight) if (words.has(word)) found += w;
      return (found / all) * 60;
    };
    const facts = this.facts
      .map((f, i) => ({
        f,
        i,
        s: f.id === query ? 100 : score(this.tokensOf(f), f.text, f.key),
      }))
      .filter((x) => x.s >= 8)
      .sort((a, b) => b.s - a.s || b.i - a.i)
      .slice(0, 25);
    const top = facts[0]?.s || 0;
    const close = facts.filter((x) => x.s >= top * 0.3);
    for (const x of close) x.f.hits++;
    if (close.length) this.save();
    const tasks = this.tasks
      .filter(
        (t) =>
          score(tokens(`${t.goal} ${t.summary} ${t.app}`), t.goal, "") >= 25,
      )
      .slice(-12);
    return { facts: close.map((x) => x.f), tasks };
  }

  recordTask(goal, summary = "", app = "", unfinished = false) {
    const cleanGoal = clean(goal, 200);
    if (!cleanGoal || looksSecret(cleanGoal)) return;
    const said = clean(summary, 240);
    const task = {
      goal: cleanGoal,
      summary: looksSecret(said) ? "" : said,
      app: clean(app, 60),
      at: new Date().toISOString(),
      ...(unfinished ? { unfinished: true } : {}),
    };
    // Trying again, or finishing what was left open, is the same task.
    const last = this.tasks.at(-1);
    if (
      last &&
      plain(last.goal) === plain(cleanGoal) &&
      (last.unfinished || plain(last.summary) === plain(task.summary))
    ) {
      task.app ||= last.app;
      this.tasks.pop();
    }
    this.tasks.push(task);
    this.tasks = this.tasks.slice(-MAX_TASKS);
    this.save();
  }

  context() {
    const lines = [];
    if (this.facts.length) {
      lines.push("Saved facts & user preferences:");
      let room = CONTEXT_CHARS;
      const chosen = [];
      for (const { f, i } of this.best(this.facts.length)) {
        const line = `- [${f.tag}]${f.key ? ` (${f.key})` : ""} ${f.text}`;
        room -= line.length + 1;
        if (room < 0) break;
        chosen.push({ i, line });
      }
      lines.push(...chosen.sort((a, b) => a.i - b.i).map(({ line }) => line));
      const more = this.facts.length - chosen.length;
      if (more)
        lines.push(
          `(${more} more saved facts are not shown. Call memory op:"recall" with the topic before saying you don't know.)`,
        );
    }
    const line = (t) =>
      `- ${t.goal}${t.app ? ` [${t.app}]` : ""}${t.summary ? ` -> ${t.summary}` : ""}`;
    const done = this.tasks.filter((t) => !t.unfinished).slice(-12);
    if (done.length)
      lines.push(
        "Recent completed tasks (oldest to newest):",
        ...done.map(line),
      );
    const open = this.tasks.filter((t) => t.unfinished).slice(-3);
    if (open.length)
      lines.push(
        "Stopped before they were finished (resume only if the user asks to continue):",
        ...open.map(line),
      );
    if (!lines.length) return "";
    return "[Persistent Memory]\n" + lines.join("\n");
  }
}

module.exports = { MemoryStore, MAX_FACTS, MAX_TASKS, looksSecret };
