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
const {
  describeTwins,
  landedOn,
  snapPoint,
  followPoint,
  findInPicture,
  findText,
} = require("./targets");

const CONFIRM_POLL_MS = 45;
const FOCUS_SETTLE_MS = 80;
// A busy page can draw a button a moment after the model asks for it.
const APPEAR_TRIES = 3;
const APPEAR_WAIT_MS = 350;
const FOLLOW_TRIES = 5;
const FOLLOW_WAIT_MS = 70;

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

// Numbers from here on belong to drawn shapes, not to elements.
const FIRST_SHAPE = 2001;

function createActionGate({
  clock = defaultClock,
  platform = process.platform,
  confirmPollMs = CONFIRM_POLL_MS,
  focusSettleMs = FOCUS_SETTLE_MS,
  getTree = () => null,
  setTree = () => {},
  // What was on screen in the picture the model is answering about.
  getSeenTree = null,
  readTree = async () => null,
  hitTest = async () => null,
  reveal = async () => 0,
  // Shows the model an unnamed spot before the first click on it.
  closeup = async () => "",
  // Returns why a click does something else than it seems to, or "".
  guardClick = () => "",
  // Returns why closing this would close more than was asked, or "".
  guardClose = () => "",
  // Holds back messages the user would not have written.
  messages = null,
  // Looks again for a numbered shape that is only pixels.
  findShape = async () => null,
  readText = async () => [],
  aim: aimAt = async () => null,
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
  // A click without a place means the spot the pointer was just moved to.
  let pointed = false;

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
    let shape = null;
    let shapeId = 0;
    if (step.target >= FIRST_SHAPE) {
      shapeId = step.target;
      delete resolvedStep.target;
      delete resolvedStep.match;
      shape = await findShape(shapeId).catch(() => null);
      if (shape) {
        resolvedStep.x = shape.x;
        resolvedStep.y = shape.y;
        resolvedStep.shape = shapeId;
      }
    }
    const isClick = ["click", "double_click", "right_click"].includes(
      resolvedStep.action,
    );
    const byName =
      isClick && (resolvedStep.match != null || resolvedStep.target != null);
    // Windows reads take milliseconds, so named clicks always aim at where the
    // element is now, not where it was when the model looked.
    const rereads =
      isClick && platform === "win32" && !localOnly && getSupportsFreshUi();
    const wantFresh =
      !localOnly &&
      getSupportsFreshUi() &&
      (forceFreshTree || rereads || needsFreshUiTree(resolvedStep, platform));
    let tree = getTree();
    const seenTree = getSeenTree ? getSeenTree() : tree;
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

    const refresh = async (wait) => {
      if (wait) await clock.sleep(wait);
      const fresh = await readTree(bounds).catch(() => null);
      if (!fresh) return;
      tree = fresh;
      setTree(fresh);
    };
    const find = () => {
      const byTarget =
        resolvedStep.target != null
          ? resolveTarget(tree, resolvedStep.target)
          : null;
      if (!resolvedStep.match) return byTarget;
      const found = resolveTargetByText(tree, resolvedStep.match, step);
      // Both were given. The number settles which look-alike was meant.
      if (found?.twins && found.twins.some((t) => t.id === step.target))
        return byTarget;
      return found || byTarget;
    };

    let element = null;
    let point = null;
    let hit = null;
    let problem = null;
    let how = shape ? "shape" : "";
    const guessed = resolvedStep.x != null && resolvedStep.y != null;
    if (shapeId && !shape)
      problem = {
        by: "missing",
        message: `Did not ${step.action}: shape #${shapeId} is not there now, or it looks different. Look at the updated picture and list, and use the new number.`,
      };
    if (byName) {
      element = find();
      // It can exist further down the page. Bring it into view first.
      if (!element && rereads && resolvedStep.match) {
        const count = await reveal(resolvedStep.match, tree?.hwnd).catch(
          () => 0,
        );
        if (count === 1) {
          await refresh(200);
          element = find();
        }
      }
      if (!element && resolvedStep.match) {
        const seen = findText(tree, resolvedStep.match, guessed ? step : null);
        if (seen) {
          resolvedStep.x = seen.x;
          resolvedStep.y = seen.y;
          how = "text";
        }
      }
      // Games, canvases and remote desktops only have pixels. Read those.
      if (!element && !how && rereads && resolvedStep.match) {
        const seen = findInPicture(
          await readText(bounds).catch(() => []),
          resolvedStep.match,
          guessed ? step : null,
        );
        if (seen) {
          resolvedStep.x = seen.x;
          resolvedStep.y = seen.y;
          how = "text";
        }
      }
      for (
        let i = 0;
        !element && !how && rereads && !guessed && i < APPEAR_TRIES;
        i++
      ) {
        await refresh(APPEAR_WAIT_MS);
        element = find();
      }
      if (element?.twins) {
        problem = {
          by: "ambiguous",
          message: describeTwins(resolvedStep.match, element),
        };
      } else if (!element && !how && !guessed && tree?.elements?.length) {
        const wanted = resolvedStep.match
          ? `"${resolvedStep.match}"`
          : `#${resolvedStep.target}`;
        problem = {
          by: "missing",
          message: `Did not click: ${wanted} is not on screen now. Read the updated screen, then scroll to it, search inside the app, or bring its window forward.`,
        };
      }
    }
    // Only a position to go by. Follow the content if the screen moved since
    // the model looked, then settle on the control or icon it meant.
    if (rereads && !element && !how && !problem && guessed) {
      let same = followPoint(seenTree, tree, resolvedStep);
      // Element lists lag behind a scroll by up to half a second. Asking what
      // is at one point does not, so it has to name the same element.
      for (let i = 0; i < FOLLOW_TRIES && same; i++) {
        const spot = same.gone ? resolvedStep : same;
        const live = await hitTest(bounds, toScreenPoint(bounds, spot)).catch(
          () => null,
        );
        if (!same.gone && (!live?.hit?.rid || landedOn(same.el, live, tree)))
          break;
        await refresh(FOLLOW_WAIT_MS);
        same = followPoint(seenTree, tree, resolvedStep);
      }
      // The element knows best. Pixels are for things that aren't elements.
      const seen = same ? null : await aimAt(resolvedStep).catch(() => null);
      if (same?.gone) {
        problem = {
          by: "missing",
          message: `Did not click: ${same.gone.r} "${same.gone.t}" was at that spot, but the screen has changed since. Look at the new screen and choose again.`,
        };
      } else if (same?.moved || seen?.moved) {
        const { x, y } = same || seen;
        resolvedStep.x = x;
        resolvedStep.y = y;
        how = "moved";
      } else if (seen?.changed) how = "changed";
      const snapped = snapPoint(tree, resolvedStep, bounds);
      const spot = snapped || seen?.icon;
      if (spot) {
        resolvedStep.x = spot.x;
        resolvedStep.y = spot.y;
        how ||= snapped ? "element" : "icon";
        if (how === "changed" && snapped) how = "element";
      }
    }
    const aim = async () => {
      // A tab out of view has no place to point at, but can be switched to.
      if (element?.offscreen) return;
      if (element) {
        resolvedStep.x = element.x;
        resolvedStep.y = element.y;
        if (element.id != null) resolvedStep.target = element.id;
      }
      point =
        resolvedStep.x != null && resolvedStep.y != null
          ? toScreenPoint(bounds, resolvedStep)
          : fallbackCursor;
      if (localOnly || !point) return;
      hit = await hitTest(bounds, point).catch(() => null);
    };
    if (isClick && !problem) {
      await aim();
      if (
        element &&
        rereads &&
        !element.offscreen &&
        !landedOn(element, hit, tree)
      ) {
        // It moved, or something slid over it. Look again.
        for (
          let i = 0;
          i < FOLLOW_TRIES && !landedOn(element, hit, tree);
          i++
        ) {
          await refresh(FOLLOW_WAIT_MS);
          const again = find();
          if (again && !again.twins) element = again;
          await aim();
        }
        if (!landedOn(element, hit, tree)) {
          const other = hit?.hit;
          problem = {
            by: "covered",
            message: `Did not click "${element.t}": ${hit?.app ? `[${hit.app}] ` : ""}${other.r} "${other.t}" is in front of it. Close or move what covers it, scroll, or bring the right window forward.`,
          };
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
    if (element?.id != null && isClick) resolvedStep.target = element.id;
    return {
      step: resolvedStep,
      point,
      hit,
      ctx,
      freshTreeFailed,
      problem,
      how,
      bare: rereads && guessed && !element && !shape,
    };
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
    if (pre.problem) {
      log("target-" + pre.problem.by, { action: origStep.action });
      return {
        allowed: false,
        by: pre.problem.by,
        message: pre.problem.message,
        hit: pre.hit,
        step: pre.step,
      };
    }

    const unnamed =
      pre.bare &&
      ["", "icon", "changed", "moved"].includes(pre.how) &&
      !pre.ctx.element &&
      !pre.hit?.hit?.t;
    if (unnamed) {
      const message = await closeup(pre.step, pre.how);
      if (!tokenValid()) throw Error("Cancelled");
      if (message)
        return {
          allowed: false,
          by: "closeup",
          message,
          hit: pre.hit,
          step: pre.step,
        };
    }

    if (!localOnly) {
      const message =
        guardClose(pre.step, pre.ctx.tree) ||
        guardClick(pre.step, pre.ctx.element || pre.hit?.hit, pre.ctx.tree);
      if (message) {
        log("held-back", { action: pre.step.action });
        return {
          allowed: false,
          by: "held",
          message,
          hit: pre.hit,
          step: pre.step,
        };
      }
    }

    let verdict = evaluateStep(pre.step, pre.ctx);
    if (messages) verdict = messages.describe(verdict, pre.ctx.tree);
    if (verdict.decision === "allow") {
      return {
        allowed: true,
        step: pre.step,
        hit: pre.hit,
        point: pre.point,
        how: pre.how,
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
      fresh.problem ||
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
      how: fresh.how,
      ctx: fresh.ctx,
      cursor: afterCursor,
      rechecked: true,
    };
  }

  function afterStep(step, ctx) {
    if (!step) return;
    messages?.done(step, ctx?.element || ctx?.hit?.hit, ctx?.tree);
    if (step.action !== "wait") pointed = step.action === "move";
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
    // "type into #4" means clicking there first. Without that the text would
    // go wherever the keyboard happened to be.
    const list = (Array.isArray(steps) ? steps : []).flatMap((s) => {
      if (s?.action !== "type" || (s.target == null && s.match == null))
        return [s];
      const { target, match, x, y, ...type } = s;
      const place = Object.fromEntries(
        Object.entries({ target, match, x, y }).filter(([, v]) => v != null),
      );
      return [{ action: "click", ...place }, type];
    });
    // Decided before the first step. Stopping halfway would leave the old text
    // deleted and the new text missing.
    const tree = getTree();
    const wait =
      !localOnly &&
      messages?.check(
        list,
        tree,
        (s) =>
          (s.match != null
            ? (resolveTargetByText(tree, s.match, s)?.t ?? s.match)
            : resolveTarget(tree, s.target)?.t) ?? null,
      );
    if (wait) {
      log("held-back", { action: "type" });
      notes.push(wait);
      return { stopped: true, stoppedBy: "held", stoppedAt: 0 };
    }
    let selected = false;
    let emptied = false;
    const lost = () => {
      if (emptied)
        notes.push(
          "The text that was in the box is DELETED and nothing replaced it. Type the new text now, or bring the old text back with primary+z.",
        );
    };
    for (let i = 0; i < list.length; i++) {
      const orig = list[i];
      if (!tokenValid()) throw Error("Cancelled");
      if (
        !localOnly &&
        !pointed &&
        ["click", "double_click", "right_click"].includes(orig.action) &&
        [orig.x, orig.target, orig.match].every((v) => v == null)
      ) {
        notes.push(
          formatStoppedBatchMessage(
            `Did not ${orig.action}: it does not say where. Give match, target, or x and y.`,
            list.slice(i + 1),
          ),
        );
        return { stopped: true, stoppedBy: "missing", stoppedAt: i };
      }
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
        lost();
        return { stopped: true, stoppedBy: gate.by, stoppedAt: i };
      }
      const executed = await runStep(gate.step, gate, observed);
      if (executed === false) continue;
      afterStep(gate.step, gate.ctx);
      const key = orig.action === "press" ? String(orig.text).trim() : "";
      if (
        selected &&
        /^(?:backspace|delete|(?:primary|ctrl|cmd)\+x)$/i.test(key)
      )
        emptied = list.slice(i + 1).some((s) => s.action === "type");
      else if (["type", "paste"].includes(orig.action)) emptied = false;
      if (orig.action !== "wait")
        selected = /^(?:primary|ctrl|cmd)\+a$/i.test(key);
    }
    lost();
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
