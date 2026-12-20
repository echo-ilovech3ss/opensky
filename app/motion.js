// Smooth easing and curve interpolation for drags and Opensky's virtual AI cursor.

function clamp01(t) {
  return Math.max(0, Math.min(1, Number(t) || 0));
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(t) {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function interpolateDrag(from, to, frames = 24, easing = easeInOutCubic) {
  const count = Math.max(2, Math.round(frames));
  const out = [];
  for (let i = 1; i <= count; i++) {
    const k = easing(i / count);
    out.push({
      x: Math.round(from.x + (to.x - from.x) * k),
      y: Math.round(from.y + (to.y - from.y) * k),
    });
  }
  return out;
}

// Catmull-Rom spline smoothing for drag_path so freehand strokes feel fluid.
function catmullRomPoints(pts, samplesPerSeg = 6) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts || [];
  const res = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 1; s <= samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      res.push({ x: Math.round(x), y: Math.round(y) });
    }
  }
  return res;
}

module.exports = {
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  interpolateDrag,
  catmullRomPoints,
};
