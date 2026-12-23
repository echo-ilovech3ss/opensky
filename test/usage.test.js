const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WeeklyUsage, weeklyHours, weekStart } = require("../app/usage");
const { saveConfig, defaults } = require("../app/providers");

const file = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-usage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "usage.json");
};
// A Wednesday at noon.
const start = new Date(2026, 11, 23, 12).getTime();
function work(usage, clock, minutes, limit) {
  let steps = 0;
  for (let i = 0; i < minutes * 12; i++) {
    clock.now += 5000;
    if (usage.tick(true, limit)) steps++;
  }
  return steps;
}

test("connected time adds up, survives a restart and starts over on Monday", (t) => {
  const f = file(t);
  const clock = { now: start };
  const now = () => clock.now;
  let usage = new WeeklyUsage(f, now);
  assert.equal(usage.text(), "0 min");
  usage.tick(true);
  assert.equal(work(usage, clock, 80), 1, "one full hour is announced once");
  assert.equal(usage.text(), "1 h 20 min");
  usage.tick(false);
  // Idle time and a sleeping computer don't count.
  clock.now += 30 * 60000;
  usage.tick(false);
  usage.tick(true);
  clock.now += 3 * 3600000;
  usage.tick(true);
  assert.equal(usage.text(), "1 h 20 min");
  usage = new WeeklyUsage(f, now);
  assert.equal(usage.text(), "1 h 20 min");
  clock.now = new Date(2026, 11, 28, 0, 1).getTime();
  usage.tick(false);
  assert.equal(usage.text(), "0 min");
  assert.equal(new WeeklyUsage(f, now).text(), "0 min");
});

test("a limit turns the time into percent and announces every tenth", (t) => {
  const clock = { now: start };
  const usage = new WeeklyUsage(file(t), () => clock.now);
  usage.tick(true, 10);
  assert.equal(work(usage, clock, 60, 10), 1);
  assert.equal(usage.text(10), "10%");
  assert.equal(work(usage, clock, 120, 10), 2);
  assert.equal(usage.text(10), "30%");
});

test("a damaged file and odd limits are ignored", (t) => {
  const f = file(t);
  fs.writeFileSync(f, "{oops");
  assert.equal(new WeeklyUsage(f, () => start).text(), "0 min");
  fs.writeFileSync(f, JSON.stringify({ week: weekStart(start), ms: -5 }));
  assert.equal(new WeeklyUsage(f, () => start).text(), "0 min");
  assert.equal(weeklyHours("10"), 10);
  for (const odd of [7, "x", null, undefined, -5])
    assert.equal(weeklyHours(odd), 0);
  const saved = saveConfig(
    {},
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      weeklyHours: 20,
    },
    { isEncryptionAvailable: () => false },
    { GEMINI_API_KEY: "test" },
  );
  assert.equal(saved.weeklyHours, 20);
});
