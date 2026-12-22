// Corrects a point the model read off a picture. A page can scroll between the
// picture and the click, and small icons are easy to miss by a few pixels.
// Works on grayscale images: { data, w, h }.
(() => {
  const near = 22;

  function difference(a, b, ax, ay, bx, by, half, limit = Infinity) {
    let sum = 0;
    let count = 0;
    for (let y = -half; y <= half; y += 2) {
      for (let x = -half; x <= half; x += 2) {
        const p = a.data[(ay + y) * a.w + ax + x];
        const q = b.data[(by + y) * b.w + bx + x];
        sum += Math.abs(p - q);
        count++;
      }
      // Already worse than the best one found.
      if (sum > limit * 484) return Infinity;
    }
    return sum / count;
  }
  const fits = (img, x, y, half) =>
    x >= half && y >= half && x < img.w - half && y < img.h - half;

  // How far the content under a point moved between two pictures.
  function shift(before, after, x, y, reach = 260) {
    if (!before || !after || before.w !== after.w || before.h !== after.h)
      return null;
    x = Math.min(before.w - near - 1, Math.max(near, Math.round(x)));
    y = Math.min(before.h - near - 1, Math.max(near, Math.round(y)));
    const still = difference(before, after, x, y, x, y, near);
    if (still < 9) return { dx: 0, dy: 0, changed: false };
    // A plain area looks the same everywhere, so it can't be followed.
    let low = 255;
    let high = 0;
    for (let j = -near; j <= near; j += 2)
      for (let i = -near; i <= near; i += 2) {
        const v = before.data[(y + j) * before.w + x + i];
        if (v < low) low = v;
        if (v > high) high = v;
      }
    if (high - low < 30) return { dx: 0, dy: 0, changed: true };
    const found = [];
    for (const [ux, uy] of [
      [0, 1],
      [1, 0],
    ])
      for (let d = -reach; d <= reach; d++) {
        const bx = x + ux * d;
        const by = y + uy * d;
        if (!d || !fits(after, bx, by, near)) continue;
        const score = difference(before, after, x, y, bx, by, near, 12);
        if (score < 12) found.push({ dx: ux && d, dy: uy && d, score });
      }
    found.sort((a, b) => a.score - b.score);
    const best = found[0];
    if (!best || best.score > 7) return { dx: 0, dy: 0, changed: true };
    // Rows of a list look alike. Only follow a clear winner.
    const rival = found.find(
      (f) => Math.abs(f.dx - best.dx) + Math.abs(f.dy - best.dy) > 6,
    );
    if (rival && rival.score < best.score * 2 + 3)
      return { dx: 0, dy: 0, changed: true };
    return { dx: best.dx, dy: best.dy, changed: false };
  }

  // The small icon or word at the point, or right beside it.
  function mark(img, x, y, { size = 90, reach = 12 } = {}) {
    x = Math.round(x);
    y = Math.round(y);
    const half = 64;
    const left = Math.max(0, x - half);
    const top = Math.max(0, y - half);
    const w = Math.min(img.w, x + half + 1) - left;
    const h = Math.min(img.h, y + half + 1) - top;
    if (w < 24 || h < 24) return null;
    const counts = new Uint32Array(32);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++)
        counts[img.data[(top + j) * img.w + left + i] >> 3]++;
    let common = 0;
    for (let i = 1; i < 32; i++) if (counts[i] > counts[common]) common = i;
    // Too busy to tell a control from its surroundings, such as a photo.
    if (counts[common] < w * h * 0.35) return null;
    const plain = common * 8 + 4;
    const ink = new Uint8Array(w * h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        if (Math.abs(img.data[(top + j) * img.w + left + i] - plain) < 26)
          continue;
        // Join the strokes of one icon or word.
        for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b++)
          for (let a = Math.max(0, i - 3); a <= Math.min(w - 1, i + 3); a++)
            ink[b * w + a] = 1;
      }
    const parts = [];
    const queue = new Int32Array(w * h);
    for (let start = 0; start < ink.length; start++) {
      if (ink[start] !== 1) continue;
      let l = w;
      let r = 0;
      let t = h;
      let b = 0;
      let tail = 0;
      // To its pixels, not its box: a frame's box covers all that is inside.
      let away = Infinity;
      queue[tail++] = start;
      ink[start] = 2;
      for (let head = 0; head < tail; head++) {
        const at = queue[head];
        const i = at % w;
        const j = (at - i) / w;
        if (i < l) l = i;
        if (i > r) r = i;
        if (j < t) t = j;
        if (j > b) b = j;
        away = Math.min(away, Math.hypot(left + i - x, top + j - y));
        for (const next of [
          i > 0 ? at - 1 : -1,
          i < w - 1 ? at + 1 : -1,
          j > 0 ? at - w : -1,
          j < h - 1 ? at + w : -1,
        ])
          if (next >= 0 && ink[next] === 1) {
            ink[next] = 2;
            queue[tail++] = next;
          }
      }
      const cut = l === 0 || t === 0 || r === w - 1 || b === h - 1;
      parts.push({
        x: left + (l + r) / 2,
        y: top + (t + b) / 2,
        w: r - l + 1,
        h: b - t + 1,
        cut,
        away,
      });
    }
    const usable = parts
      .filter((p) => p.w >= 5 && p.h >= 5)
      .sort((a, b) => a.away - b.away || a.w * a.h - b.w * b.h);
    const best = usable[0];
    if (!best || best.away > reach || best.cut) return null;
    if (best.w > size || best.h > size) return null;
    // Pointing inside a ring or a letter still means that ring or letter.
    const next = usable[1];
    if (best.away > 1 && next && next.away < best.away * 1.8 + 3) return null;
    return { x: best.x, y: best.y, w: best.w, h: best.h };
  }

  const api = { shift, mark };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.steady = api;
})();
