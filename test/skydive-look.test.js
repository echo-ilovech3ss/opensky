const test = require("node:test");
const assert = require("node:assert/strict");
const { flowerPath, pointerPath, needlePath } = require("../app/shapes");
const { interpolateArc } = require("../app/motion");
const { applyTheme } = require("../app/overlay-theme");

const numbers = (path) => path.match(/-?\d+(?:\.\d+)?/g).map(Number);

test("the flower stays closed, six-lobed and inside its box at any energy", () => {
  for (let time = 0; time < 30; time += 0.7)
    for (const energy of [0, 0.35, 1]) {
      const path = flowerPath(100, time, energy);
      assert.equal(path.match(/A/g).length, 6);
      assert(path.endsWith("Z"));
      assert(numbers(path).every((n) => Number.isFinite(n) && n >= 0));
      const ends = [...path.matchAll(/0 0 1 (\S+) (\S+?)(?=A|Z)/g)];
      assert(
        ends.every(([, x, y]) => +x > 0 && +x < 100 && +y > 0 && +y < 100),
      );
    }
});

test("a closed pointer is a dot and an open one keeps its tip at the target", () => {
  const dot = numbers(pointerPath(0));
  assert(dot.every((n) => n === dot[0]));
  assert.deepEqual(numbers(pointerPath(1)).slice(0, 2), [4, 4]);
  assert(!/NaN/.test(needlePath({ x: 5, y: 5 }, { x: 5, y: 5 })));
});

test("arc travel ends exactly on target and never strays far", () => {
  const from = { x: 100, y: 100 };
  for (const to of [
    { x: 1700, y: 900 },
    { x: 20, y: 30 },
    { x: 100, y: 100 },
  ])
    for (const frames of [1, 10, 16]) {
      const path = interpolateArc(from, to, frames);
      assert.equal(path.length, frames);
      assert.deepEqual(path.at(-1), to);
      const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      for (const p of path) {
        const off =
          Math.abs(
            (to.x - from.x) * (p.y - from.y) - (to.y - from.y) * (p.x - from.x),
          ) / length;
        assert(off <= 92, `strayed ${off}px`);
      }
    }
});

test("a background alone needs no contrast warning because the ink adapts", () => {
  assert.doesNotMatch(applyTheme(null, { bg: "#101010" }).note, /hard to read/);
  assert.match(applyTheme(null, { color: "yellow" }).note, /hard to read/);
});
