// Pause-and-resume state machine for user takeover.
// Skydive's docs do not specify an exact idle delay before resuming.
// 5 seconds of continuous inactivity lets the user finish a quick click,
// glance, or pause while typing without feeling like the agent gave up.
const { watchMovement } = require("./input-guard");

const IDLE_RESUME_MS = 5000;
const PAUSE_POLL_MS = 150;
const TAKEOVER_MESSAGE = "Paused · You took control";

const defaultClock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id),
};

class TakeoverController {
  constructor({
    clock = defaultClock,
    idleMs = IDLE_RESUME_MS,
    pollMs = PAUSE_POLL_MS,
    getPointerMode = () => "standard",
    getCursor = async () => null,
    isTyping = () => false,
    isBarFocused = () => false,
    onState = () => {},
    onPause = () => {},
    onResume = () => {},
    onCancel = () => {},
  } = {}) {
    this.clock = clock;
    this.idleMs = idleMs;
    this.pollMs = pollMs;
    this.getPointerMode = getPointerMode;
    this.getCursor = getCursor;
    this.isTyping = isTyping;
    this.isBarFocused = isBarFocused;
    this.onState = onState;
    this.onPause = onPause;
    this.onResume = onResume;
    this.onCancel = onCancel;
    this.state = "idle";
    this.timer = null;
    this.reading = false;
    this.pausedAt = 0;
    this.lastActivityAt = 0;
    this.reason = "";
    this.goal = "";
    this.moved = null;
    this.generation = 0;
  }

  get paused() {
    return this.state === "paused";
  }

  remainingMs() {
    if (!this.paused) return 0;
    return Math.max(0, this.idleMs - (this.clock.now() - this.lastActivityAt));
  }

  pause({ reason = TAKEOVER_MESSAGE, goal = "", cursor = null } = {}) {
    const now = this.clock.now();
    if (this.paused) {
      // Further user input while paused pushes back the auto-resume timer.
      this.lastActivityAt = now;
      if (goal) this.goal = goal;
      return false;
    }
    this.generation++;
    this.state = "paused";
    this.pausedAt = now;
    this.lastActivityAt = now;
    this.reason = reason;
    this.goal = goal;
    this.moved = watchMovement(this.getPointerMode());
    if (cursor) this.moved(cursor, now);
    this.onState("paused");
    this.onPause({ reason, goal });
    this._startTimer();
    return true;
  }

  noteActivity(cursor = null) {
    if (!this.paused) return;
    const now = this.clock.now();
    this.lastActivityAt = now;
    if (cursor) {
      this.moved = watchMovement(this.getPointerMode());
      this.moved(cursor, now);
    }
  }

  async tick() {
    if (!this.paused || this.reading) return;
    const gen = this.generation;
    this.reading = true;
    let current = null;
    try {
      current = await this.getCursor();
    } catch {
      // If cursor polling fails transiently while paused, keep waiting.
    } finally {
      this.reading = false;
    }
    if (!this.paused || gen !== this.generation) return;
    const now = this.clock.now();
    let active = false;
    if (this.isBarFocused() || this.isTyping()) {
      active = true;
    } else if (current) {
      if (!this.moved) {
        this.moved = watchMovement(this.getPointerMode());
        this.moved(current, now);
      } else if (this.moved(current, now)) {
        active = true;
        // Re-anchor at the new spot so we detect the next deliberate move
        // while keeping gamepad drift tolerance intact.
        this.moved = watchMovement(this.getPointerMode());
        this.moved(current, now);
      }
    }
    if (active) {
      this.lastActivityAt = now;
      return;
    }
    if (now - this.lastActivityAt >= this.idleMs) {
      const info = {
        reason: this.reason,
        goal: this.goal,
        pausedMs: now - this.pausedAt,
      };
      this._clearTimer();
      this.state = "idle";
      this.reason = "";
      this.goal = "";
      this.moved = null;
      this.onResume(info);
    }
  }

  cancel(reason = "cancelled") {
    if (!this.paused && this.timer == null) return false;
    this.generation++;
    this._clearTimer();
    const wasPaused = this.paused;
    this.state = "idle";
    this.reason = "";
    this.goal = "";
    this.moved = null;
    if (wasPaused) this.onCancel(reason);
    return wasPaused;
  }

  dispose() {
    this.generation++;
    this._clearTimer();
    this.state = "idle";
    this.moved = null;
  }

  _startTimer() {
    this._clearTimer();
    const id = this.clock.setInterval(() => {
      void this.tick();
    }, this.pollMs);
    id?.unref?.();
    this.timer = id;
  }

  _clearTimer() {
    if (this.timer != null) {
      this.clock.clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = {
  TakeoverController,
  IDLE_RESUME_MS,
  PAUSE_POLL_MS,
  TAKEOVER_MESSAGE,
};
