#!/usr/bin/env node
// Visual reaction latency benchmark for Gemini Live.
// New visual stimulus appears on screen; the clock stops as soon as the model
// requests a click action (before any mouse side effect executes).
//
// Reports EVERY run, including timeouts, errors, and non-click responses.
// Never invents or publishes live numbers. Use --mock for offline testing.
//
// Usage:
//   node scripts/visual-reaction-bench.js --mock [--runs 5] [--json]
//   node scripts/visual-reaction-bench.js --key-file <path> [--model gemini-4-live] [--model-speed fastest] [--runs 5] [--timeout-ms 10000] [--json]
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");

const FIXTURE_DIR = path.join(__dirname, "..", "test", "fixtures");

function loadFixtureFrame(name) {
  return (
    "data:image/jpeg;base64," +
    fs.readFileSync(path.join(FIXTURE_DIR, name)).toString("base64")
  );
}

class MockSocket extends EventEmitter {
  constructor(url, options, config = {}) {
    super();
    this.url = url;
    this.headers = options?.headers;
    this.config = config;
    this.readyState = 0;
    this.sent = [];
    this.reacted = false;
    this.targetB64 = config.targetB64;
    this.timers = new Set();
    setImmediate(() => {
      if (this.readyState === 3) return;
      this.readyState = 1;
      this.emit("open");
    });
  }
  schedule(ms, fn) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.readyState !== 1) return;
      fn();
    }, ms);
    this.timers.add(t);
  }
  send(json) {
    if (this.readyState !== 1) return;
    const msg = JSON.parse(json);
    this.sent.push(msg);
    if (msg.setup) {
      this.schedule(1, () => this.message({ setupComplete: {} }));
      return;
    }
    const videoData = msg.realtimeInput?.video?.data;
    const inlineImages =
      msg.clientContent?.turns?.[0]?.parts
        ?.map((p) => p?.inlineData?.data)
        .filter(Boolean) || [];
    const sawTarget =
      videoData === this.targetB64 || inlineImages.includes(this.targetB64);
    if (sawTarget && !this.reacted) {
      this.reacted = true;
      const mode = this.config.behavior || "ok";
      const reactMs = Math.max(0, Number(this.config.reactDelayMs ?? 15));
      if (mode === "timeout") return;
      if (mode === "error") {
        this.schedule(reactMs, () => this.message({ error: { code: 500 } }));
        return;
      }
      if (mode === "no_click") {
        this.schedule(reactMs, () =>
          this.message({
            toolCall: {
              functionCalls: [
                {
                  id: "mock-nonclick",
                  name: "desktop",
                  args: { steps: [{ action: "scroll", dy: 120 }] },
                },
              ],
            },
          }),
        );
        return;
      }
      this.schedule(reactMs, () =>
        this.message({
          toolCall: {
            functionCalls: [
              {
                id: "mock-click",
                name: "desktop",
                args: {
                  steps: [{ action: "click", x: 500, y: 500 }],
                },
              },
            ],
          },
        }),
      );
    }
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", 1000);
  }
}

function summarize(results) {
  const succeeded = results.filter((r) => r.status === "ok");
  const failed = results.filter((r) => r.status !== "ok");
  const times = succeeded.map((r) => r.reactionMs).sort((a, b) => a - b);
  const percentile = (p) => {
    if (!times.length) return null;
    const idx = Math.min(
      times.length - 1,
      Math.max(0, Math.ceil((p / 100) * times.length) - 1),
    );
    return Number(times[idx].toFixed(2));
  };
  const mean = times.length
    ? Number((times.reduce((a, b) => a + b, 0) / times.length).toFixed(2))
    : null;
  return {
    totalRuns: results.length,
    succeeded: succeeded.length,
    failed: failed.length,
    successRate: results.length
      ? Number(((succeeded.length / results.length) * 100).toFixed(1))
      : 0,
    minMs: times.length ? Number(times[0].toFixed(2)) : null,
    medianMs: percentile(50),
    p95Ms: percentile(95),
    maxMs: times.length ? Number(times.at(-1).toFixed(2)) : null,
    meanMs: mean,
  };
}

async function runSingleTrial({
  run,
  mock,
  key,
  model,
  modelSpeed,
  thinkingLevel,
  timeoutMs,
  beforeFrame,
  targetFrame,
  targetB64,
  mockBehavior,
  mockReactDelayMs,
  SocketImpl,
  redactKey,
}) {
  let showingTarget = false;
  let stimulusAt = null;
  let finished = false;
  let resolveDone;
  const donePromise = new Promise((resolve) => (resolveDone = resolve));

  const finish = (entry) => {
    if (finished) return;
    finished = true;
    resolveDone({ run, ...entry });
  };

  const behavior = mock ? mockBehavior(run) : "live";
  const BaseSocket = SocketImpl || (mock ? MockSocket : undefined);
  const SocketClass = mock
    ? class BoundMockSocket extends BaseSocket {
        constructor(url, options) {
          super(url, options, {
            targetB64,
            behavior,
            reactDelayMs: mockReactDelayMs,
          });
        }
      }
    : BaseSocket;

  const client = new Gemini(
    key,
    {
      provider: "gemini",
      model,
      modelSpeed,
      thinkingLevel,
      proactiveVideo: true,
      preferences:
        "Reaction test: when the red circle target appears on screen, immediately click it at its center.",
      frame: async () => (showingTarget ? targetFrame : beforeFrame),
      context: async () => "",
      arm: () => {},
      cancel: () => {},
      status: () => {},
      preview: () => {},
      speak: () => {},
      stopAudio: () => {},
      error: (err) => {
        finish({
          status: "error",
          reactionMs: null,
          action: null,
          error: redactKey(String(err || "Unknown error")),
        });
      },
      done: () => {},
      act: async (steps) => {
        const stopAt = performance.now();
        const clickStep = steps.find(
          (s) => s.action === "click" || s.action === "double_click",
        );
        if (!showingTarget || stimulusAt === null) {
          finish({
            status: "error",
            reactionMs: null,
            action: steps[0] || null,
            error: "Model clicked before the target appeared.",
          });
          return "Recorded early action";
        }
        if (clickStep) {
          finish({
            status: "ok",
            reactionMs: Number((stopAt - stimulusAt).toFixed(2)),
            action: clickStep,
            error: null,
          });
        } else {
          finish({
            status: "no_click",
            reactionMs: null,
            action: steps[0] || null,
            error: `Expected click action, got ${steps.map((s) => s.action).join(",")}`,
          });
        }
        return "Recorded";
      },
    },
    SocketClass,
  );

  try {
    await client.voiceReady();
    // Prime the session with the neutral screen and clear instruction.
    await client.ask(
      "Watch the screen. As soon as a red circle target appears, click its center immediately.",
    );
    // Flip stimulus on and start the reaction clock.
    showingTarget = true;
    stimulusAt = performance.now();
    // Trigger an immediate inline stimulus prompt only if streaming is not active,
    // or wait for live stream delivery (mock mode sends via screen update immediately).
    if (client.screen) {
      client.screen.continuous = true;
      client.screen.update().catch((e) =>
        finish({
          status: "error",
          reactionMs: null,
          action: null,
          error: redactKey(String(e?.message || e)),
        }),
      );
    }
    const timer = delay(timeoutMs).then(() => ({
      run,
      status: "timeout",
      reactionMs: null,
      action: null,
      error: `Timed out after ${timeoutMs}ms waiting for click request`,
    }));
    return await Promise.race([donePromise, timer]);
  } catch (err) {
    return {
      run,
      status: "error",
      reactionMs: null,
      action: null,
      error: redactKey(String(err?.message || err)),
    };
  } finally {
    client.close();
  }
}

async function runReactionBench(options = {}) {
  const {
    runs = 5,
    mock = false,
    key = mock ? "mock-key" : "",
    model = "gemini-4-live",
    modelSpeed = "default",
    thinkingLevel = "",
    timeoutMs = mock ? 500 : 10000,
    beforeFrame = loadFixtureFrame("blue.jpg"),
    targetFrame = loadFixtureFrame("circle-red.jpg"),
    mockBehavior = () => "ok",
    mockReactDelayMs = 15,
    SocketImpl,
  } = options;
  if (!mock && !key) {
    throw Error("Missing API key. Pass --key-file <path> or GEMINI_API_KEY.");
  }
  const redactKey = (text) =>
    key && !mock ? String(text).split(key).join("[REDACTED]") : String(text);
  const targetB64 = targetFrame.slice("data:image/jpeg;base64,".length);
  const results = [];
  for (let i = 1; i <= runs; i++) {
    const entry = await runSingleTrial({
      run: i,
      mock,
      key,
      model,
      modelSpeed,
      thinkingLevel,
      timeoutMs,
      beforeFrame,
      targetFrame,
      targetB64,
      mockBehavior,
      mockReactDelayMs,
      SocketImpl,
      redactKey,
    });
    results.push(entry);
  }
  return {
    mode: mock ? "mock" : "live",
    model,
    modelSpeed,
    thinkingLevel: thinkingLevel || null,
    timeoutMs,
    results,
    summary: summarize(results),
  };
}

function parseArgs(argv) {
  const val = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : null;
  };
  const mock = argv.includes("--mock");
  const json = argv.includes("--json");
  const runs = Math.max(1, Number(val("--runs") || 5));
  const timeoutMs = Number(val("--timeout-ms") || (mock ? 500 : 10000));
  const model = val("--model") || "gemini-4-live";
  const modelSpeed = val("--model-speed") || "default";
  const thinkingLevel = val("--thinking-level") || "";
  const keyFile = val("--key-file");
  const key = mock
    ? "mock-key"
    : (keyFile
        ? fs.readFileSync(keyFile, "utf8")
        : process.env.GEMINI_API_KEY || ""
      ).trim();
  const mockReactDelayMs = Number(val("--mock-delay-ms") || 15);
  return {
    mock,
    json,
    runs,
    timeoutMs,
    model,
    modelSpeed,
    thinkingLevel,
    key,
    mockReactDelayMs,
  };
}

function formatReport(report) {
  const lines = [
    `Visual reaction benchmark (${report.mode}, model=${report.model}, speed=${report.modelSpeed}${report.thinkingLevel ? `, thinking=${report.thinkingLevel}` : ""})`,
  ];
  for (const r of report.results) {
    if (r.status === "ok") {
      lines.push(
        `  Run ${r.run}: OK     ${r.reactionMs.toFixed(2)}ms  action=${r.action.action}(${r.action.x},${r.action.y})`,
      );
    } else {
      lines.push(
        `  Run ${r.run}: ${r.status.toUpperCase().padEnd(6)} -  ${r.error || ""}`,
      );
    }
  }
  const s = report.summary;
  lines.push(
    `Summary: ${s.succeeded}/${s.totalRuns} succeeded (${s.successRate}%), failed=${s.failed}` +
      (s.medianMs != null
        ? `, min=${s.minMs}ms median=${s.medianMs}ms p95=${s.p95Ms}ms max=${s.maxMs}ms mean=${s.meanMs}ms`
        : ", no successful timings"),
  );
  return lines.join("\n");
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  runReactionBench(opts)
    .then((report) => {
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else console.log(formatReport(report));
      if (report.summary.failed > 0) process.exitCode = 1;
    })
    .catch((err) => {
      const msg =
        opts.key && !opts.mock
          ? String(err.message).split(opts.key).join("[REDACTED]")
          : String(err.message);
      console.error("REACTION_BENCH_FATAL:", msg);
      process.exit(1);
    });
}

module.exports = {
  runReactionBench,
  summarize,
  formatReport,
  MockSocket,
};
