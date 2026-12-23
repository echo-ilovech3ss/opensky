// Outlines shared by the bar's orb and the on-screen cursor.

const lobes = 6;

// A six-lobed flower: overlapping circles joined where they meet. Each lobe
// breathes on its own, so the shape drifts instead of spinning like a wheel.
function flowerPath(size, time = 0, energy = 0) {
  const middle = size / 2;
  const turn = -0.12 + Math.sin(time * 0.5) * 0.16;
  const circles = Array.from({ length: lobes }, (_, i) => {
    const sway = Math.sin(time * 1.7 + i * 2.1) * (0.009 + energy * 0.018);
    const angle = turn + (i * Math.PI * 2) / lobes - Math.PI / 2;
    const away = size * (0.248 + sway + energy * 0.012);
    return {
      x: middle + Math.cos(angle) * away,
      y: middle + Math.sin(angle) * away,
      r: size * (0.206 + sway * 0.4),
    };
  });
  const joints = circles.map((a, i) => {
    const b = circles[(i + 1) % lobes];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const gap = Math.hypot(dx, dy);
    const along = (a.r ** 2 - b.r ** 2 + gap ** 2) / (2 * gap);
    const out = Math.sqrt(Math.max(0, a.r ** 2 - along ** 2));
    // Of the two crossings, keep the one facing away from the middle.
    return {
      x: a.x + (dx * along + dy * out) / gap,
      y: a.y + (dy * along - dx * out) / gap,
    };
  });
  const at = (p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  const arcs = circles.map((c, i) => {
    const r = c.r.toFixed(2);
    return `A${r} ${r} 0 0 1 ${at(joints[i])}`;
  });
  return `M${at(joints[lobes - 1])}${arcs.join("")}Z`;
}

// Corner centres of the chunky pointer, drawn with a thick round stroke.
// The visible tip sits at 0,0.
const corners = [
  [4, 4],
  [20.2, 9.7],
  [11.7, 13.5],
  [9.4, 21.5],
];
const heart = { x: 11, y: 11 };
// 0 collapses every corner into one round dot. 1 is the full pointer.
function pointerPath(open = 1) {
  const points = corners.map(
    ([x, y]) =>
      `${(heart.x + (x - heart.x) * open).toFixed(2)} ${(heart.y + (y - heart.y) * open).toFixed(2)}`,
  );
  return `M${points.join("L")}Z`;
}

// A sharp tail opening into a round head, for a pointer moving at speed.
function needlePath(tail, head, radius = 5) {
  const dx = head.x - tail.x;
  const dy = head.y - tail.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = (-dy / length) * radius;
  const ny = (dx / length) * radius;
  const n = (value) => value.toFixed(2);
  return `M${n(tail.x)} ${n(tail.y)}L${n(head.x + nx)} ${n(head.y + ny)}A${radius} ${radius} 0 0 0 ${n(head.x - nx)} ${n(head.y - ny)}Z`;
}

if (typeof module !== "undefined")
  module.exports = { flowerPath, pointerPath, needlePath, heart };
