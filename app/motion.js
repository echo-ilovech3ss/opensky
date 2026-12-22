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

// Opensky's pointer travels in a shallow arc and still ends exactly on target.
function interpolateArc(from, to, frames, bend = 0.12) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const side = dx >= 0 ? 1 : -1;
  const reach = Math.min(1, 90 / (Math.hypot(dx, dy) * bend || 1)) * bend;
  const count = Math.max(1, Math.round(frames));
  return Array.from({ length: count }, (_, i) => {
    const k = easeInOutCubic((i + 1) / count);
    const bow = i + 1 === count ? 0 : Math.sin(k * Math.PI) * reach * side;
    return {
      x: Math.round(from.x + dx * k + dy * bow),
      y: Math.round(from.y + dy * k - dx * bow),
    };
  });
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

// Frames and pauses for each mouse speed. "travel" is a real pointer move and
// "virtual" is Opensky's own cursor. Drags keep a few samples even at instant,
// because many apps ignore a drag that jumps straight to its end.
const paces = {
  slow: {
    travel: 16,
    virtual: 16,
    step: 11,
    approach: 18,
    approachStep: 10,
    dragStep: 11,
    afterDrag: 140,
    repeat: 120,
    settle: 250,
  },
  normal: {
    travel: 8,
    virtual: 14,
    step: 8,
    approach: 14,
    approachStep: 8,
    dragStep: 9,
    afterDrag: 60,
    repeat: 40,
    settle: 90,
  },
  fast: {
    travel: 1,
    virtual: 10,
    step: 6,
    approach: 10,
    approachStep: 6,
    dragStep: 7,
    afterDrag: 25,
    repeat: 18,
    settle: 0,
  },
  instant: {
    travel: 1,
    virtual: 1,
    step: 0,
    approach: 2,
    approachStep: 2,
    dragStep: 4,
    afterDrag: 15,
    repeat: 12,
    settle: 0,
  },
};

// Older versions saved one "slower mouse movement" checkbox.
function mouseSpeed(config = {}) {
  if (
    typeof config.mouseSpeed === "string" &&
    Object.hasOwn(paces, config.mouseSpeed)
  )
    return config.mouseSpeed;
  return config.slow ? "slow" : "fast";
}

function pointerPace(config) {
  return paces[mouseSpeed(config)];
}

module.exports = {
  mouseSpeed,
  pointerPace,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  interpolateDrag,
  interpolateArc,
  catmullRomPoints,
};
