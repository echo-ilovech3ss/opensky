const test = require("node:test");
const assert = require("node:assert/strict");
const { find, known, ShapeBook } = require("../app/drawn");
const { createActionGate } = require("../app/action-gate");
const { validate } = require("../app/commands");

const W = 1680;
const H = 945;
function picture(back = 250) {
  const img = { data: new Uint8Array(W * H).fill(back), w: W, h: H };
  img.box = (x, y, w, h, v) => {
    for (let j = Math.round(y - h / 2); j < y + h / 2; j++)
      for (let i = Math.round(x - w / 2); i < x + w / 2; i++)
        if (i >= 0 && j >= 0 && i < W && j < H) img.data[j * W + i] = v;
    return img;
  };
  return img;
}
const near = (s, x, y) =>
  Math.abs((s.x * W) / 1000 - x) < 2 && Math.abs((s.y * H) / 1000 - y) < 2;

test("icons that are only pixels are found in rows and columns", () => {
  const img = picture();
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 7; c++)
      img.box(300 + c * 60, 200 + r * 50, 18, 18, 40 + ((r * 7 + c) % 5) * 30);
  const [grid, ...rest] = find(img);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    grid.map((r) => r.length),
    [7, 7, 7, 7],
  );
  assert.ok(near(grid[2][4], 540, 300));
});

test("dark screens, uneven icons and gaps still give exact centers", () => {
  const img = picture(24);
  const spots = [
    [200, 150, 30, 22],
    [262, 152, 16, 28],
    [330, 149, 24, 24],
    // A hole in the row, then one more.
    [450, 150, 20, 26],
    [900, 700, 40, 40],
  ];
  for (const [x, y, w, h] of spots) img.box(x, y, w, h, 200);
  const all = find(img).flat(2);
  assert.equal(all.length, spots.length);
  for (const [x, y] of spots) assert.ok(all.some((s) => near(s, x, y)));
});

test("words, large panels, photos and known elements are left out", () => {
  const img = picture();
  img.box(300, 100, 160, 14, 20);
  img.box(1200, 300, 500, 300, 90);
  let seed = 7;
  for (let y = 600; y < 900; y++)
    for (let x = 100; x < 600; x++)
      img.data[y * W + x] = (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24;
  img.box(700, 700, 20, 20, 30);
  const tree = {
    elements: [
      { x: (700 * 1000) / W, y: (700 * 1000) / H, w: 16, h: 26, t: "Save" },
      // A canvas or list as large as this hides nothing.
      { x: 500, y: 500, w: 900, h: 900, t: "Board" },
    ],
  };
  img.box(800, 100, 20, 20, 30);
  const all = find(img, known(tree)).flat(2);
  assert.equal(all.length, 1, JSON.stringify(all.map((s) => [s.x, s.y])));
  assert.ok(near(all[0], 800, 100));
});

test("a shape keeps its number, and a different one never inherits it", () => {
  const book = new ShapeBook();
  const draw = (third) => {
    const img = picture();
    img.box(100, 100, 20, 20, 30).box(160, 100, 20, 20, 90);
    if (third) img.box(220, 100, 20, 20, third);
    return find(img);
  };
  const [a, b, c] = book.update(draw(60)).all();
  assert.equal(a.id, 2001);
  assert.deepEqual(
    book
      .update(draw(0))
      .all()
      .map((s) => s.id),
    [a.id, b.id],
  );
  assert.equal(book.get(c.id), null);
  // Same place, other drawing.
  assert.notEqual(book.update(draw(180)).all()[2].id, c.id);
  assert.match(book.describe(), /1=#2001 2=#2002/);
});

test("a clicked shape keeps its number when it lights up", () => {
  let now = 0;
  const book = new ShapeBook(() => now);
  const draw = (frame, shade = 30) => {
    const img = picture();
    if (frame) img.box(160, 100, 32, 32, 120).box(160, 100, 28, 28, 250);
    img.box(100, 100, 20, 20, 30).box(160, 100, 20, 20, shade);
    return find(img);
  };
  const [, b] = book.update(draw(false)).all();
  assert.equal(book.use(b.id).id, b.id);
  now = 500;
  const lit = book.update(draw(true, 150)).all();
  assert.equal(lit.length, 2);
  assert.equal(lit[1].id, b.id);
  // Later scans keep it, but a later swap is a different shape.
  now = 9000;
  assert.equal(book.update(draw(true, 150)).all()[1].id, b.id);
  assert.notEqual(book.update(draw(false, 200)).all()[1].id, b.id);
});

test("a numbered shape is clicked where it is, or not at all", async () => {
  let shape = { id: 2005, x: 320, y: 410 };
  let closeups = 0;
  const clicked = [];
  const gate = createActionGate({
    platform: "win32",
    readTree: async () => ({ app: "game", elements: [] }),
    hitTest: async () => ({ app: "game", hit: null }),
    getActiveApp: () => "game",
    aim: async () => ({ x: 320, y: 410 }),
    findShape: async (id) => (id === shape?.id ? shape : null),
    closeup: async () => {
      closeups++;
      return "look";
    },
  });
  const click = () => {
    const notes = [];
    return gate
      .runBatch(validate([{ action: "click", target: 2005, x: 1, y: 1 }]), {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        isTokenValid: () => true,
        notes,
        runStep: async (s) => clicked.push([s.x, s.y]),
      })
      .then(() => notes.join());
  };
  await click();
  assert.deepEqual(clicked, [[320, 410]]);
  assert.equal(closeups, 0);
  shape = null;
  assert.match(await click(), /shape #2005 is not there now/);
  assert.equal(clicked.length, 1);
});
