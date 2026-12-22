// A bare position is a guess, so the model gets to see it first: a closeup with
// a crosshair where the click would land. It then clicks again to agree, or
// corrects the position and sees that one too. Named elements never need this.
const size = { w: 170, h: 200 };
const validFor = 45000;
// How far a repeated click may drift and still count as the same spot.
const same = 8;
const mostLooks = 3;

class Closeup {
  constructor(now = Date.now) {
    this.now = now;
    this.shown = null;
  }
  // The model looked at this part by itself.
  looked({ x, y, w, h }) {
    if (w <= 400 && h <= 400)
      this.shown = { x, y, w, h, at: this.now(), asked: false };
  }
  // Returns the region to show, or null when the click can go ahead.
  before(step, how) {
    const last = this.shown;
    this.shown = null;
    const recent = last && this.now() - last.at < validFor;
    const inside =
      recent &&
      step.x >= last.x &&
      step.x <= last.x + last.w &&
      step.y >= last.y &&
      step.y <= last.y + last.h;
    // After its own look, a spot with nothing on it still deserves a check.
    if (inside && !last.asked && how === "icon") return null;
    const looks = recent && last.asked ? last.looks : 0;
    if (
      looks &&
      inside &&
      (looks >= mostLooks ||
        Math.hypot(step.x - last.cross.x, step.y - last.cross.y) <= same)
    )
      return null;
    const place = (v, length) =>
      Math.round(Math.max(0, Math.min(1000 - length, v - length / 2)));
    const region = {
      x: place(step.x, size.w),
      y: place(step.y, size.h),
      ...size,
    };
    region.cross = { x: step.x, y: step.y };
    this.shown = {
      ...region,
      at: this.now(),
      asked: true,
      looks: inside ? looks + 1 : 1,
    };
    return region;
  }
}
const pendingClick = "Not clicked yet";
const askAgain = (r) =>
  `${pendingClick}. The closeup shows x=${r.x}..${r.x + r.w}, y=${r.y}..${r.y + r.h}, and the crosshair is where this click would land, (${Math.round(r.cross.x)},${Math.round(r.cross.y)}). If the thing you want has a purple number, click it with target:<number> instead. If the crosshair is on the right thing, send the same click again. If it is on empty space or something else, send the click with corrected x,y read from the rulers.`;

module.exports = { Closeup, askAgain, pendingClick };
