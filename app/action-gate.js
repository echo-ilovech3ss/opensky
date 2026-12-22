// Pre-action safeguard gate, confirmation-period takeover monitor, post-approval
// focus restoration + fresh UI re-verification, and gated batch execution.
// Separated from app/main.js so unit tests exercise the real sequence with an
// injected clock and mocked desktop dependencies.
const {
  evaluateStep,
  targetFingerprint,
  formatCancelMessage,
  needsFreshUiTree,
  isTerminalTarget,
  TerminalLineBuffer,
} = require("./safeguards");
const {
  resolveTarget,
  resolveTargetByText,
  toScreenPoint,
  summarizeStep,
} = require("./desktop");

const CONFIRM_POLL_MS = 45;
const FOCUS_SETTLE_MS = 80;

const defaultClock = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

function normApp(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\.exe$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function isOpenskyApp(name) {
  return normApp(name) === "opensky";
}

function isPointInBounds(point, bounds) {
  if (!point || !bounds) return false;
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height)
  )
    return false;
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  );
}

function formatStoppedBatchMessage(message, skippedSteps = []) {
  const skipped = (skippedSteps || []).map(summarizeStep).filter(Boolean);
  if (!skipped.length) return message;
  return `${message} Stopped batch; skipped remaining step(s): ${skipped.join(", ")}.`;
}

function createActionGate({
  clock = defaultClock,
  platform = process.platform,
  confirmPollMs = CONFIRM_POLL_MS,
  focusSettleMs = FOCUS_SETTLE_MS,
  getTree = () => null,
  setTree = () => {},
  readTree = async () => null,
  hitTest = async () => null,
  getActiveApp = () => "",
  getActiveTitle = () => "",
  getCursor = async () => null,
  getBarBounds = () => null,
  isBarFocused = () => false,
  isTyping = () => false,
  isPointerDown = () => false,
  releaseFocus = async () => {},
  requestConfirm = async () => ({ allowed: false, by: "missing-ui" }),
  cancelConfirms = () => {},
  isPaused = () => false,
  onTakeover = () => {},
  isTokenValid = () => true,
  log = () => {},
  getSupportsFreshUi = () => true,
} = {}) {
  const terminalBuffer = new TerminalLineBuffer();

  function terminalScope(ctx) {
    return normApp(ctx?.tree?.app || ctx?.activeApp || "");
  }

  async function resolveContext(
    step,
    bounds,
    fallbackCursor,
    localOnly,
    { forceFreshTree = false, requireFreshTree = false } = {},
  ) {
    const resolvedStep = { ...step };
    const wantFresh =
      !localOnly &&
      getSupportsFreshUi() &&
      (forceFreshTree || needsFreshUiTree(resolvedStep, platform));
    let tree = getTree();
    let freshTreeFailed = false;
    if (wantFresh) {
      let fresh = null;
      try {
        fresh = await readTree(bounds);
      } catch {
        fresh = null;
      }
      if (fresh) {
        tree = fresh;
        setTree(fresh);
      } else if (requireFreshTree) {
        freshTreeFailed = true;
      }
    }

    let element = null;
    let point = null;
    const isClick =
      resolvedStep.action === "click" || resolvedStep.action === "double_click";
    if (resolvedStep.match && isClick) {
      element = resolveTargetByText(tree, resolvedStep.match);
      if (element) {
        resolvedStep.x = element.x;
        resolvedStep.y = element.y;
        resolvedStep.target = element.id;
      }
    }
    if (!element && resolvedStep.target != null && isClick) {
      element = resolveTarget(tree, resolvedStep.target);
      if (element) {
        resolvedStep.x = element.x;
        resolvedStep.y = element.y;
      }
    }

    let hit = null;
    if (isClick) {
      point =
        resolvedStep.x != null && resolvedStep.y != null
          ? toScreenPoint(bounds, resolvedStep)
          : fallbackCursor;
      if (!localOnly && point) {
        try {
          hit = await hitTest(bounds, point);
        } catch {
          hit = null;
        }
      }
    }

    const activeApp = getActiveApp() || "";
    const activeTitle = getActiveTitle() || "";
    const scope = normApp(tree?.app || activeApp);
    const ctx = {
      hit,
      element,
      tree,
      activeApp,
      activeTitle,
      platform,
      terminalLine: terminalBuffer.getLine(scope),
    };
    return { step: resolvedStep, point, hit, ctx, freshTreeFailed };
  }

  function startConfirmMonitor(initialApp, tokenValid) {
    const startAppNorm = normApp(initialApp);
    let stopped = false;
    let reading = false;
    let tookOver = false;
    let takeoverCursor = null;

    const id = clock.setInterval(() => {
      if (stopped || reading || tookOver) return;
      reading = true;
      Promise.resolve(getCursor())
        .catch(() => null)
        .then((current) => {
          reading = false;
          if (stopped || tookOver) return;
          if (!tokenValid()) {
            stop();
            return;
          }
          const barFocused = !!isBarFocused();
          const barBounds = getBarBounds();
          const onBar = isPointInBounds(current, barBounds);
          // Movement and clicks used to answer the card are never a takeover.
          if (barFocused || onBar) return;

          const curAppNorm = normApp(getActiveApp());
          const switchedApp =
            !!startAppNorm &&
            !!curAppNorm &&
            !isOpenskyApp(curAppNorm) &&
            curAppNorm !== startAppNorm;
          const userTyped = !!isTyping();
          const userClicked = !!isPointerDown();

          if (userTyped || userClicked || switchedApp) {
            tookOver = true;
            takeoverCursor = current || null;
            stop();
            cancelConfirms("takeover");
            onTakeover(takeoverCursor);
          }
        });
    }, confirmPollMs);
    id?.unref?.();

    function stop() {
      if (stopped) return;
      stopped = true;
      clock.clearInterval(id);
    }

    return {
      stop,
      didTakeOver: () => tookOver,
      cursor: () => takeoverCursor,
    };
  }

  async function gateStep(
    origStep,
    bounds,
    current,
    localOnly = false,
    tokenValid = isTokenValid,
  ) {
    const pre = await resolveContext(origStep, bounds, current, localOnly, {
      forceFreshTree: false,
      requireFreshTree: false,
    });
    if (!tokenValid()) throw Error("Cancelled");

    const verdict = evaluateStep(pre.step, pre.ctx);
    if (verdict.decision === "allow") {
      return {
        allowed: true,
        step: pre.step,
        hit: pre.hit,
        point: pre.point,
        ctx: pre.ctx,
        cursor: null,
        rechecked: false,
      };
    }
    if (verdict.decision === "block") {
      log("safeguard-block", {
        action: pre.step.action,
        kind: verdict.kind,
        reason: verdict.reason,
      });
      return {
        allowed: false,
        by: "block",
        message: verdict.reason,
        hit: pre.hit,
        step: pre.step,
      };
    }

    log("safeguard-confirm", {
      action: pre.step.action,
      kind: verdict.kind,
      title: verdict.title,
      requiresApproval: verdict.requiresApproval,
    });

    const initialApp = pre.ctx.activeApp || pre.ctx.tree?.app || "";
    const monitor = startConfirmMonitor(initialApp, tokenValid);
    let outcome;
    try {
      outcome = await requestConfirm(verdict);
    } finally {
      monitor.stop();
    }

    if (monitor.didTakeOver() || outcome?.by === "takeover") {
      return {
        allowed: false,
        by: "takeover",
        message: formatCancelMessage(verdict, "takeover"),
        hit: pre.hit,
        step: pre.step,
        cursor: monitor.cursor(),
      };
    }
    if (!outcome?.allowed) {
      return {
        allowed: false,
        by: outcome?.by || "user",
        message: formatCancelMessage(verdict, outcome?.by || "user"),
        hit: pre.hit,
        step: pre.step,
      };
    }
    if (!tokenValid()) throw Error("Cancelled");
    if (isPaused()) {
      return {
        allowed: false,
        by: "takeover",
        message: formatCancelMessage(verdict, "takeover"),
        hit: pre.hit,
        step: pre.step,
      };
    }

    // Hand focus back to the app that had it when the user clicked Allow,
    // wait briefly for the OS to settle focus, and re-read the cursor so the
    // pointer movement used to answer the card never triggers a false takeover.
    if (isBarFocused()) {
      await releaseFocus();
      if (focusSettleMs > 0) await clock.sleep(focusSettleMs);
      if (!tokenValid()) throw Error("Cancelled");
      if (isPaused()) {
        return {
          allowed: false,
          by: "takeover",
          message: formatCancelMessage(verdict, "takeover"),
          hit: pre.hit,
          step: pre.step,
        };
      }
      if (isBarFocused()) {
        log("safeguard-target-changed", {
          action: pre.step.action,
          kind: verdict.kind,
          reason: "bar-still-focused",
        });
        return {
          allowed: false,
          by: "target-changed",
          message: formatCancelMessage(verdict, "target-changed"),
          hit: pre.hit,
          step: pre.step,
        };
      }
    }

    const afterCursor = await getCursor().catch(() => current);
    const mustReadFreshTree =
      !localOnly &&
      getSupportsFreshUi() &&
      needsFreshUiTree(origStep, platform);
    const fresh = await resolveContext(
      origStep,
      bounds,
      afterCursor || current,
      localOnly,
      {
        forceFreshTree: mustReadFreshTree,
        requireFreshTree: mustReadFreshTree,
      },
    );
    if (!tokenValid()) throw Error("Cancelled");
    if (mustReadFreshTree && fresh.freshTreeFailed) {
      log("safeguard-read-failed", {
        action: origStep.action,
        kind: verdict.kind,
      });
      return {
        allowed: false,
        by: "read-failed",
        message: formatCancelMessage(verdict, "read-failed"),
        hit: fresh.hit,
        step: fresh.step,
        cursor: afterCursor,
      };
    }

    const isClick =
      origStep.action === "click" || origStep.action === "double_click";
    if (
      isClick &&
      !localOnly &&
      getSupportsFreshUi() &&
      pre.hit &&
      !fresh.hit
    ) {
      log("safeguard-read-failed", {
        action: origStep.action,
        kind: verdict.kind,
      });
      return {
        allowed: false,
        by: "read-failed",
        message: formatCancelMessage(verdict, "read-failed"),
        hit: null,
        step: fresh.step,
        cursor: afterCursor,
      };
    }

    if (
      targetFingerprint(fresh.step, fresh.ctx) !== verdict.targetFingerprint
    ) {
      log("safeguard-target-changed", {
        action: origStep.action,
        kind: verdict.kind,
      });
      return {
        allowed: false,
        by: "target-changed",
        message: formatCancelMessage(verdict, "target-changed"),
        hit: fresh.hit,
        step: fresh.step,
        cursor: afterCursor,
      };
    }

    return {
      allowed: true,
      step: fresh.step,
      hit: fresh.hit,
      point: fresh.point,
      ctx: fresh.ctx,
      cursor: afterCursor,
      rechecked: true,
    };
  }

  function afterStep(step, ctx) {
    if (!step) return;
    if (step.action !== "type" && step.action !== "press") return;
    const isTerm = isTerminalTarget(ctx);
    terminalBuffer.apply(step, isTerm, terminalScope(ctx));
  }

  async function runBatch(
    steps,
    {
      bounds,
      localOnly = false,
      isTokenValid: tokenValid = isTokenValid,
      getLast = () => null,
      setLast = () => {},
      check = async () => null,
      shouldCheck = () => true,
      notes = [],
      runStep,
    },
  ) {
    const list = Array.isArray(steps) ? steps : [];
    for (let i = 0; i < list.length; i++) {
      const orig = list[i];
      if (!tokenValid()) throw Error("Cancelled");
      let observed = null;
      if (shouldCheck(orig)) observed = await check();
      const gate = await gateStep(
        orig,
        bounds,
        observed || getLast(),
        localOnly,
        tokenValid,
      );
      if (gate.cursor) setLast(gate.cursor);
      if (!gate.allowed) {
        notes.push(formatStoppedBatchMessage(gate.message, list.slice(i + 1)));
        return { stopped: true, stoppedBy: gate.by, stoppedAt: i };
      }
      const executed = await runStep(gate.step, gate, observed);
      if (executed !== false) afterStep(gate.step, gate.ctx);
    }
    return { stopped: false, stoppedBy: null, stoppedAt: -1 };
  }

  return {
    gateStep,
    afterStep,
    runBatch,
    resetTerminal: () => terminalBuffer.reset(),
    getTerminalLine: (scope = "") => terminalBuffer.getLine(scope),
  };
}

module.exports = {
  CONFIRM_POLL_MS,
  FOCUS_SETTLE_MS,
  isPointInBounds,
  formatStoppedBatchMessage,
  createActionGate,
};
