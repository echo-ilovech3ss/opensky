const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  arrangeTree,
  StableIds,
  pickByLabel,
  snapPoint,
  followPoint,
  findInPicture,
  landedOn,
} = require("../app/targets");
const { shift, mark } = require("../app/steady");
const { createActionGate } = require("../app/action-gate");
const {
  formatUiContext,
  buildFrameMarks,
  clickNote,
} = require("../app/desktop");
const { UiaHelper } = require("../app/win-ui");

const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
const el = (r, t, x, y, more = {}) => ({
  r,
  t,
  x,
  y,
  w: 40,
  h: 16,
  rid: `${r}.${t}.${x}`,
  ...more,
});
const make = (elements, more = {}) =>
  arrangeTree(
    { app: "browser", window: "Files", elements, texts: [], ...more },
    new StableIds(),
  );
const files = (count, top = 100) =>
  make(
    Array.from({ length: count }, (_, i) =>
      el("button", "Delete", 500, top + i * 20, { rid: "d" + i }),
    ),
    {
      texts: Array.from({ length: count }, (_, i) => [
        `file-${i}.pdf`,
        200,
        top + i * 20,
      ]),
    },
  );
const gateFor = (screens, { hit, ...deps } = {}) => {
  let tree = screens[0];
  let reads = 0;
  return createActionGate({
    platform: "win32",
    clock: {
      setInterval: () => 0,
      clearInterval() {},
      sleep: async () => {},
    },
    getTree: () => tree,
    setTree: (t) => (tree = t),
    getSeenTree: () => screens[0],
    readTree: async () => screens[Math.min(++reads, screens.length - 1)],
    hitTest: hit || (async () => null),
    ...deps,
  });
};
const run = (gate, step) =>
  gate.gateStep({ action: "click", ...step }, bounds, null, false, () => true);

test("the words beside a button choose between look-alikes, exactly", () => {
  const tree = files(30);
  assert.equal(pickByLabel(tree, "Delete file-7.pdf").rid, "d7");
  assert.equal(pickByLabel(tree, "Delete file-17.pdf").rid, "d17");
  assert.equal(pickByLabel(tree, "Delete").twinCount, 30);
  assert.equal(pickByLabel(tree, "Delete", { x: 503, y: 141 }).rid, "d2");
});

test("labels match in any script and ignore Latin accents", () => {
  const names = ["Résumé", "सहेजें", "設定", "Настройки", "الإعدادات", "ตั้งค่า"];
  const tree = make(names.map((t, i) => el("button", t, 100 + i * 90, 50)));
  for (const t of names) assert.equal(pickByLabel(tree, t)?.t, t);
  assert.equal(pickByLabel(tree, "resume").t, "Résumé");
});

test("fifty tabs stay reachable and leave room for the page", () => {
  const tree = make([
    ...Array.from({ length: 50 }, (_, i) =>
      el("tab", `Page ${i}`, i < 30 ? 20 + i * 30 : 0, i < 30 ? 10 : 0, {
        rid: "t" + i,
        w: 28,
        offscreen: i >= 30,
      }),
    ),
    ...Array.from({ length: 60 }, (_, i) =>
      el("link", `Story ${i}`, 300, 100 + i * 14),
    ),
  ]);
  const context = formatUiContext(tree);
  assert.match(context, /Tabs \(50;/);
  assert.match(context, /"Page 49"/);
  assert.match(context, /Story 59/);
  assert.equal(pickByLabel(tree, "Page 44").offscreen, true);
  assert.ok(buildFrameMarks(tree).every((m) => m.x > 0));

  // Two hidden tabs with one title are still two tabs.
  const twins = make([
    el("tab", "Inbox", 0, 0, { rid: "a", offscreen: true }),
    el("tab", "Inbox", 0, 0, { rid: "b", offscreen: true }),
  ]);
  assert.equal(pickByLabel(twins, "Inbox").twinCount, 2);
});

test("a position is nudged onto a control only when it is clearly meant", () => {
  const tree = make([el("button", "A", 100, 100), el("button", "B", 200, 100)]);
  assert.equal(snapPoint(tree, { x: 126, y: 104 }, bounds).el.t, "A");
  assert.equal(snapPoint(tree, { x: 150, y: 100 }, bounds), null);
  assert.equal(snapPoint(tree, { x: 100, y: 200 }, bounds), null);
  // A long field keeps the place that was pointed at.
  const field = make([el("input", "Text", 500, 500, { w: 600, h: 40 })]);
  assert.equal(snapPoint(field, { x: 700, y: 500 }, bounds).x, 700);
});

test("words that are only pixels are found once or not at all", () => {
  const word = (t, x, y) => [t, x, y, 40, 10];
  const lines = [
    [word("New", 100, 100), word("Game", 145, 100)],
    [word("Start", 10, 300), word("a", 60, 300), word("New", 80, 300)],
    [word("設", 500, 500), word("定", 545, 500)],
  ];
  assert.deepEqual(
    [findInPicture(lines, "new game").x, findInPicture(lines, "設定").x],
    [142.5, 542.5],
  );
  assert.equal(findInPicture(lines, "Quit"), null);
  const twice = [[word("Play", 10, 10)], [word("Play", 10, 500)]];
  assert.equal(findInPicture(twice, "Play"), null);
  assert.equal(findInPicture(twice, "Play", { x: 30, y: 500 }).y, 505);
});

test("a click follows its element when the page scrolled after the look", async () => {
  const before = files(20, 100);
  const after = files(20, 60);
  const at = followPoint(before, after, { x: 505, y: 200 });
  assert.deepEqual([at.el.rid, at.x, at.y], ["d5", 505, 160]);

  const out = await run(gateFor([before, after]), { x: 505, y: 200 });
  assert.equal(out.how, "moved");
  assert.equal(out.step.y, 160);

  // The list still shows the old place, but the live answer is another row.
  const slow = gateFor([before, files(20, 100), after], {
    hit: async (_, p) => {
      const i = Math.round((p.y - 60) / 20);
      return {
        app: "browser",
        hit: el("button", "Delete", 500, 60 + i * 20, { rid: "d" + i }),
      };
    },
  });
  assert.equal((await run(slow, { x: 505, y: 200 })).step.y, 160);

  const gone = await run(gateFor([before, files(3)]), { x: 505, y: 200 });
  assert.equal(gone.allowed, false);
  assert.match(gone.message, /screen has changed/);
});

test("nothing is clicked when the target is ambiguous, covered or gone", async () => {
  const tree = files(20);
  const many = await run(gateFor([tree]), { match: "Delete" });
  assert.equal(many.by, "ambiguous");
  assert.match(many.message, /beside "file-0\.pdf"/);

  const cover = async () => ({
    app: "chat",
    hit: el("button", "Join call", 480, 200, { w: 300, h: 300 }),
  });
  const covered = await run(gateFor([tree], { hit: cover }), {
    match: "Delete file-3.pdf",
  });
  assert.equal(covered.by, "covered");
  assert.match(covered.message, /\[chat\] button "Join call" is in front/);

  assert.equal(
    (await run(gateFor([tree]), { match: "Archive" })).by,
    "missing",
  );
  // Another row's button has the same name, but is not the same button.
  assert.equal(
    landedOn(tree.elements[3], {
      hit: el("button", "Delete", 500, 100, { rid: "d0" }),
    }),
    false,
  );
});

test("a missing label is scrolled to, waited for, or read from the picture", async () => {
  const empty = make([el("button", "Home", 50, 50)]);
  const full = make([el("button", "Terms", 400, 700)]);
  const asked = [];
  const revealed = await run(
    gateFor([empty, empty, full], {
      reveal: async (label) => (asked.push(label), 1),
    }),
    { match: "Terms" },
  );
  assert.deepEqual([revealed.step.y, asked], [700, ["Terms"]]);

  const late = gateFor([empty, empty, empty, full]);
  assert.equal((await run(late, { match: "Terms" })).step.y, 700);

  const picture = await run(
    gateFor([empty], {
      readText: async () => [[["Terms", 300, 400, 40, 10]]],
    }),
    { match: "Terms" },
  );
  assert.deepEqual(
    [picture.how, picture.step.x, picture.step.y],
    ["text", 320, 405],
  );
});

test("pixels show how far a page moved and where a small icon is", () => {
  const w = 700;
  const h = 700;
  const paint = (offset, busy = true) => {
    const data = new Uint8Array(w * h).fill(250);
    let seed = 9;
    if (busy)
      for (let k = 0; k < 900; k++) {
        seed = (seed * 16807) % 2147483647;
        const x = seed % (w - 20);
        const y = ((seed >> 9) % 1400) - 300 - offset;
        for (let j = 0; j < 7; j++)
          for (let i = 0; i < 12; i++)
            if (y + j >= 0 && y + j < h) data[(y + j) * w + x + i] = seed % 200;
      }
    return { data, w, h };
  };
  const still = shift(paint(0), paint(0), 300, 300);
  assert.deepEqual([still.dx, still.dy, still.changed], [0, 0, false]);
  const moved = shift(paint(0), paint(84), 300, 300);
  assert.deepEqual([moved.dx, moved.dy], [0, -84]);

  const page = paint(0, false);
  const square = (x, y, size) => {
    for (let j = 0; j < size; j++)
      page.data.fill(20, (y + j) * w + x, (y + j) * w + x + size);
  };
  square(300, 300, 16);
  assert.deepEqual(
    (({ x, y }) => [Math.round(x), Math.round(y)])(mark(page, 292, 318)),
    [308, 308],
  );
  assert.equal(mark(page, 360, 300), null);
  square(326, 300, 16);
  assert.equal(mark(page, 321, 308), null, "halfway between two icons");
});

test("the Windows reader restarts after a freeze and gives up on a broken one", async () => {
  let started = 0;
  const launch = (answer) => () => {
    started++;
    const child = new EventEmitter();
    child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
    child.stdin = Object.assign(new EventEmitter(), {
      write: (line) => answer(child, JSON.parse(line)),
    });
    child.kill = () => {};
    setImmediate(() => child.stdout.emit("data", '{"ready":true}\n'));
    return child;
  };
  let frozen = true;
  const helper = new UiaHelper({
    launch: launch((child, q) => {
      if (frozen) return;
      // Replies can arrive in pieces.
      const text = JSON.stringify({ id: q.id, result: { op: q.op } }) + "\n";
      child.stdout.emit("data", text.slice(0, 5));
      child.stdout.emit("data", text.slice(5));
    }),
  });
  await assert.rejects(helper.ask({ op: "tree" }, 20), /timed out/);
  frozen = false;
  assert.deepEqual(await helper.ask({ op: "hit" }, 500), { op: "hit" });
  assert.equal(started, 2);
  helper.close();

  started = 0;
  const broken = new UiaHelper({ launch: launch(() => {}) });
  for (let i = 0; i < 8; i++)
    await broken.ask({ op: "tree" }, 5).catch(() => {});
  assert.ok(started <= 5, "does not restart forever");
  broken.close();
});

test("the model is told which row a repeated button belongs to", () => {
  const tree = files(12);
  assert.match(
    formatUiContext(tree),
    /button "Delete" in the row "file-9\.pdf" \(500,280\)/,
  );
  const hit = { app: "browser", hit: tree.elements[4] };
  assert.match(
    clickNote({ action: "click", x: 500, y: 180 }, { hit, ctx: {} }, tree),
    /in the row "file-4\.pdf"/,
  );
  const single = make([el("button", "Save", 100, 100)]);
  assert.doesNotMatch(formatUiContext(single), /in the row/);
  const pixels = { hit: { app: "game", hit: null }, how: "text", ctx: {} };
  assert.match(
    clickNote({ action: "click", match: "Play", x: 1, y: 1 }, pixels, tree),
    /Clicked the words "Play".*Do not click again/,
  );
});

test("typing into a target clicks it first, and never types elsewhere", async () => {
  const tree = make([el("input", "Search files", 200, 50)]);
  const go = async (steps) => {
    const done = [];
    await gateFor([tree]).runBatch(steps, {
      bounds,
      isTokenValid: () => true,
      runStep: async (s) => void done.push(`${s.action} ${s.x ?? s.text}`),
    });
    return done;
  };
  assert.deepEqual(
    await go([{ action: "type", text: "hi", match: "Search files" }]),
    ["click 200", "type hi"],
  );
  assert.deepEqual(
    await go([
      { action: "type", text: "hi", match: "Address" },
      { action: "press", text: "enter" },
    ]),
    [],
  );
  assert.deepEqual(await go([{ action: "type", text: "hi" }]), ["type hi"]);
});

test("an unnamed spot is shown before it is clicked, and only once", async () => {
  const { Closeup, askAgain } = require("../app/closeup");
  const closeups = new Closeup();
  const tree = make([el("button", "Save", 900, 900)]);
  const gate = gateFor([tree], {
    closeup: async (step, how) => {
      const region = closeups.before(step, how);
      return region ? askAgain(region) : "";
    },
  });
  const first = await run(gate, { x: 300, y: 300 });
  assert.equal(first.by, "closeup");
  assert.match(first.message, /Not clicked yet.*\(300,300\)/);
  // A correction is a new guess, so it is shown as well.
  assert.equal((await run(gate, { x: 330, y: 280 })).by, "closeup");
  assert.equal((await run(gate, { x: 331, y: 281 })).allowed, true);
  // Agreeing once does not cover the next spot.
  assert.equal((await run(gate, { x: 600, y: 300 })).by, "closeup");
  // It never keeps asking forever.
  assert.equal((await run(gate, { x: 620, y: 300 })).by, "closeup");
  assert.equal((await run(gate, { x: 640, y: 300 })).by, "closeup");
  assert.equal((await run(gate, { x: 660, y: 300 })).allowed, true);
  // Named elements go straight through.
  assert.equal((await run(gate, { match: "Save" })).allowed, true);
  assert.equal((await run(gate, { x: 901, y: 899 })).allowed, true);
});

test("the list's own wording for look-alikes works as a match", () => {
  const rows = [3, 4, 14].flatMap((n, i) => [
    el("button", "Open", 300, 200 + i * 30),
    el("button", "Edit", 340, 200 + i * 30),
    el("listitem", `file-${n}.pdf`, 100, 200 + i * 30),
  ]);
  const tree = make(rows);
  for (const said of [
    'Open in the row "file-4.pdf"',
    "Open in the row file-4.pdf",
    "Open next to file-4.pdf",
  ]) {
    const found = pickByLabel(tree, said);
    assert.equal(found?.t, "Open", said);
    assert.equal(found.y, 230, said);
    assert.equal(found.twins, undefined, said);
  }
});
