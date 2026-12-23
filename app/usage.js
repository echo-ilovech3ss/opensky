// How long Opensky has worked this week. Google reports no weekly allowance for
// Gemini Live, so this counts connected time on this computer and nothing else.
const fs = require("node:fs");

const HOUR = 3600000;
// A gap this long means the computer slept, not that Opensky worked.
const LONGEST_GAP = 60000;

function weekStart(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const weeklyHours = (value) =>
  [5, 10, 20, 40].includes(Number(value)) ? Number(value) : 0;

class WeeklyUsage {
  constructor(file, now = Date.now) {
    this.file = file;
    this.now = now;
    this.last = null;
    this.saved = 0;
    let old;
    try {
      old = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {}
    this.week = weekStart(now());
    this.ms =
      old?.week === this.week && Number.isFinite(old.ms) && old.ms > 0
        ? old.ms
        : 0;
    this.saved = this.ms;
  }
  // Called every few seconds. Returns whether a new step was reached: another
  // tenth of the limit, or another hour without one.
  tick(active, limit = 0) {
    const now = this.now();
    const week = weekStart(now);
    if (week !== this.week) {
      this.week = week;
      this.ms = this.saved = 0;
      if (this.last !== null) this.last = Math.max(this.last, week);
    }
    const gap = this.last === null ? 0 : now - this.last;
    const before = this.step(limit);
    if (gap > 0 && gap <= LONGEST_GAP) this.ms += gap;
    this.last = active ? now : null;
    if (this.ms - this.saved >= 60000 || (!active && this.ms !== this.saved))
      this.save();
    return this.step(limit) > before;
  }
  step(limit) {
    return Math.floor(this.ms / (limit ? (limit * HOUR) / 10 : HOUR));
  }
  save() {
    this.saved = this.ms;
    try {
      fs.writeFileSync(
        this.file,
        JSON.stringify({ week: this.week, ms: Math.round(this.ms) }),
        { mode: 0o600 },
      );
    } catch {}
  }
  // "10%" of the limit the user chose, or the time itself.
  text(limit = 0) {
    if (limit) return `${Math.round((this.ms / (limit * HOUR)) * 100)}%`;
    const minutes = Math.floor(this.ms / 60000);
    return minutes < 60
      ? `${minutes} min`
      : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
}
module.exports = { WeeklyUsage, weeklyHours, weekStart };
