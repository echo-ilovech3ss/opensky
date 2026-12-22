// Finds icons and other small drawings on parts of the screen that no element
// describes, such as games, canvases and remote desktops. Each gets a number,
// so the model can name one instead of guessing a position.
// Works on grayscale images { data, w, h }. Positions are 0 to 1000.
(() => {
  const block = 48;
  const smallest = 6;
  const largest = 90;

  // The plain color around each block, or 255+ where the picture is too busy.
  function backgrounds(img) {
    const cols = Math.ceil(img.w / block);
    const rows = Math.ceil(img.h / block);
    const counts = new Uint16Array(cols * rows * 32);
    for (let y = 0; y < img.h; y += 2) {
      const row = Math.floor(y / block) * cols;
      for (let x = 0; x < img.w; x += 2)
        counts[
          (row + Math.floor(x / block)) * 32 + (img.data[y * img.w + x] >> 3)
        ]++;
    }
    const plain = new Uint16Array(cols * rows);
    const sum = new Uint32Array(32);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        sum.fill(0);
        let all = 0;
        for (let b = Math.max(0, r - 1); b <= Math.min(rows - 1, r + 1); b++)
          for (let a = Math.max(0, c - 1); a <= Math.min(cols - 1, c + 1); a++)
            for (let i = 0; i < 32; i++) {
              const n = counts[(b * cols + a) * 32 + i];
              sum[i] += n;
              all += n;
            }
        let top = 0;
        for (let i = 1; i < 32; i++) if (sum[i] > sum[top]) top = i;
        plain[r * cols + c] = sum[top] < all * 0.35 ? 999 : top * 8 + 4;
      }
    return { plain, cols };
  }

  // A tiny copy of the shape, to tell it from others later.
  function look(img, s) {
    const sig = [];
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 6; i++) {
        const x = Math.round(s.x - s.w / 2 + ((i + 0.5) * s.w) / 6);
        const y = Math.round(s.y - s.h / 2 + ((j + 0.5) * s.h) / 6);
        sig.push(img.data[y * img.w + x]);
      }
    return sig;
  }

  // skip: boxes of known elements. texts: points where known text sits.
  function find(img, { skip = [], texts = [] } = {}) {
    const { w, h } = img;
    const { plain, cols } = backgrounds(img);
    const ink = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / block) * cols;
      for (let x = 0; x < w; x++) {
        const base = plain[row + Math.floor(x / block)];
        if (base === 999 || Math.abs(img.data[y * w + x] - base) < 26) continue;
        // Join the strokes of one icon, and the letters of one word.
        const right = Math.min(w - 1, x + 3);
        for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++)
          for (let a = Math.max(0, x - 3); a <= right; a++) ink[b * w + a] = 1;
      }
    }
    for (const e of skip) {
      const left = Math.max(0, Math.floor(((e.x - e.w / 2) * w) / 1000) - 1);
      const right = Math.min(w - 1, Math.ceil(((e.x + e.w / 2) * w) / 1000));
      const top = Math.max(0, Math.floor(((e.y - e.h / 2) * h) / 1000) - 1);
      const end = Math.min(h - 1, Math.ceil(((e.y + e.h / 2) * h) / 1000));
      for (let y = top; y <= end; y++)
        if (left <= right) ink.fill(0, y * w + left, y * w + right + 1);
    }
    let parts = [];
    const queue = new Int32Array(w * h);
    for (let start = 0; start < ink.length; start++) {
      if (ink[start] !== 1) continue;
      let l = w;
      let r = 0;
      let t = h;
      let b = 0;
      let tail = 0;
      queue[tail++] = start;
      ink[start] = 2;
      for (let head = 0; head < tail; head++) {
        const at = queue[head];
        const x = at % w;
        const y = (at - x) / w;
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
        if (x > 0 && ink[at - 1] === 1) ink[(queue[tail++] = at - 1)] = 2;
        if (x < w - 1 && ink[at + 1] === 1) ink[(queue[tail++] = at + 1)] = 2;
        if (y > 0 && ink[at - w] === 1) ink[(queue[tail++] = at - w)] = 2;
        if (y < h - 1 && ink[at + w] === 1) ink[(queue[tail++] = at + w)] = 2;
      }
      const s = {
        x: (l + r) / 2,
        y: (t + b) / 2,
        w: r - l - 5,
        h: b - t - 1,
      };
      if (s.w < smallest || s.h < smallest) continue;
      if (s.w > largest || s.h > largest) continue;
      // Long and thin is a word or a line.
      if (s.w > s.h * 2.6 || s.h > s.w * 2.6) continue;
      parts.push(s);
    }
    const within = (p, s, room = 0) =>
      Math.abs(p.x - s.x) <= s.w / 2 + room &&
      Math.abs(p.y - s.y) <= s.h / 2 + room;
    const points = texts.map(([, x, y]) => ({
      x: (x * w) / 1000,
      y: (y * h) / 1000,
    }));
    parts = parts.filter(
      (s) =>
        !points.some((p) => within(p, s, 3)) &&
        // The frame around an icon belongs to the icon.
        !parts.some((o) => o !== s && o.w * o.h > s.w * s.h && within(s, o)),
    );
    const groups = arrange(parts);
    // A photo or a wall of text gives countless bits that mean nothing.
    const count = groups.reduce((n, g) => n + g.flat().length, 0);
    const usable = count > 160 ? groups.filter((g) => regular(g)) : groups;
    if (usable.reduce((n, g) => n + g.flat().length, 0) > 240) return [];
    const unit = (s) => ({
      x: (s.x * 1000) / w,
      y: (s.y * 1000) / h,
      w: (s.w * 1000) / w,
      h: (s.h * 1000) / h,
      look: look(img, s),
    });
    return usable.map((g) => g.map((row) => row.map(unit)));
  }

  const regular = (rows) =>
    rows.length > 1 &&
    rows[0].length > 2 &&
    rows.every((r) => r.length === rows[0].length);

  // Shapes that line up belong together. Returns groups of rows of shapes.
  function arrange(parts) {
    const root = parts.map((_, i) => i);
    const top = (i) => (root[i] === i ? i : (root[i] = top(root[i])));
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i];
        const b = parts[j];
        const size = Math.max(a.w, a.h, b.w, b.h);
        if (size > 2.4 * Math.min(Math.max(a.w, a.h), Math.max(b.w, b.h)))
          continue;
        const dx = Math.abs(a.x - b.x);
        const dy = Math.abs(a.y - b.y);
        if (Math.min(dx, dy) > size * 0.4) continue;
        if (Math.max(dx, dy) <= Math.max(80, size * 3)) root[top(i)] = top(j);
      }
    const groups = new Map();
    parts.forEach((s, i) => {
      const key = top(i);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });
    return [...groups.values()]
      .map((list) => {
        const rows = [];
        for (const s of list.sort((a, b) => a.y - b.y)) {
          const row = rows.at(-1);
          if (row && Math.abs(row[0].y - s.y) <= Math.max(5, s.h * 0.45))
            row.push(s);
          else rows.push([s]);
        }
        return rows.map((r) => r.sort((a, b) => a.x - b.x));
      })
      .sort((a, b) => a[0][0].y - b[0][0].y || a[0][0].x - b[0][0].x);
  }

  const first = 2001;
  const last = 2999;
  // Keeps a number on the same shape for as long as it stays put.
  class ShapeBook {
    constructor(now = Date.now) {
      this.now = now;
      this.used = null;
      this.groups = [];
      this.next = first;
    }
    all() {
      return this.groups.flat(2);
    }
    update(groups) {
      const old = this.all();
      const taken = new Set();
      const list = groups.flat(2);
      // A click often highlights the shape. That is still the same shape, and a
      // new number would invite a second click.
      const used =
        this.used &&
        this.now() - this.used.at < 6000 &&
        old.find((o) => o.id === this.used.id);
      if (used) {
        const same = list
          .filter((s) => Math.hypot(s.x - used.x, s.y - used.y) < 4)
          .sort(
            (a, b) =>
              Math.hypot(a.x - used.x, a.y - used.y) -
              Math.hypot(b.x - used.x, b.y - used.y),
          )[0];
        if (same) taken.add((same.id = used.id));
      }
      for (const s of list) {
        if (s.id) continue;
        const same = old.find(
          (o) =>
            !taken.has(o.id) &&
            Math.abs(o.x - s.x) < 1.5 &&
            Math.abs(o.y - s.y) < 1.5 &&
            Math.abs(o.w - s.w) < 3 &&
            alike(o.look, s.look),
        );
        if (same) taken.add((s.id = same.id));
      }
      for (const s of list) {
        if (s.id) continue;
        do {
          s.id = this.next;
          this.next = this.next >= last ? first : this.next + 1;
        } while (taken.has(s.id));
        taken.add(s.id);
      }
      this.groups = groups;
      return this;
    }
    get(id) {
      return this.all().find((s) => s.id === id) || null;
    }
    // For a shape that is about to be clicked.
    use(id) {
      const shape = this.get(id);
      this.used = shape && { id, at: this.now() };
      return shape;
    }
    marks() {
      return this.all().map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
    }
    describe() {
      if (!this.groups.length) return "";
      const at = (s) => `(${Math.round(s.x)},${Math.round(s.y)})`;
      const lines = [];
      const single = [];
      for (const g of this.groups) {
        if (g.flat().length < 3) {
          single.push(...g.flat().map((s) => `#${s.id} ${at(s)}`));
          continue;
        }
        const even = g.every((r) => r.length === g[0].length);
        lines.push(
          `Group from ${at(g[0][0])} to ${at(g.at(-1).at(-1))}, ${g.length} row${g.length > 1 ? "s" : ""}${even ? ` of ${g[0].length}` : ""}:`,
          ...g.map(
            (row, r) =>
              `row ${r + 1}: ${row.map((s, c) => `${c + 1}=#${s.id}`).join(" ")}`,
          ),
        );
      }
      if (single.length)
        lines.push(`Single shapes: ${single.slice(0, 40).join(" ")}`);
      return (
        "Drawn icons and shapes that the app does not describe, found in the picture (always click one with target:<id>, never with x,y; in rows, 5=#2041 means the fifth from the left):\n" +
        lines.join("\n")
      );
    }
  }
  function alike(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length < 14;
  }

  // What the search should leave out: things the app already names.
  const known = (tree) => ({
    skip: (tree?.elements || [])
      .filter(
        (e) => !e.offscreen && !e.occluded && e.w && e.h && e.w * e.h < 40000,
      )
      .map(({ x, y, w, h }) => ({ x, y, w, h })),
    texts: tree?.texts || [],
  });

  const api = { find, known, ShapeBook };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.drawnShapes = api;
})();
