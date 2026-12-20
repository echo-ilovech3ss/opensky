#!/usr/bin/env node
// Records a REAL live Gemini 4 Live VM demo video (1280x720 H.264 MP4):
//   Part 1: Obscure Zen browser vertical tabs + UNLABELED 2048 Canvas game (AI plays real moves!)
//   Part 2: Clicks Docs tab in Zen vertical sidebar -> reads NovaQueue API v2 spec purely via vision
//           -> uses Full Access terminal to write `backoff.js`, run it, verify `NOVA_SPEC_VERIFIED`!
//   Part 3: Clicks Chess tab -> honest check on unlabeled mate-in-1 board.
//
// Usage:
//   node scripts/record-vm-demo.js --key-file <path> --out <mp4> [--model gemini-4-live]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const { Gemini } = require("../app/gemini");
const { runTerminal } = require("../app/shell-tool");

const args = process.argv.slice(2);
const argVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
};
const keyFile = argVal("--key-file");
const outMp4 =
  argVal("--out") || path.join(__dirname, "..", "tmp", "opensky_vm_demo.mp4");
const model = argVal("--model") || "gemini-4-live";
const key = (
  keyFile ? fs.readFileSync(keyFile, "utf8") : process.env.GEMINI_API_KEY || ""
).trim();
if (!key) {
  console.error("Missing API key.");
  process.exit(1);
}

const frameDir = path.join(os.tmpdir(), "opensky-vm-frames");
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-vm-code-"));

class VmBridge {
  constructor() {
    this.proc = spawn(
      "python",
      [path.join(__dirname, "record-vm-demo.py"), frameDir, outMp4],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.queue = [];
    this.rl.on("line", (line) => {
      const w = this.queue.shift();
      if (w) w(JSON.parse(line));
    });
  }
  async waitReady() {
    return new Promise((r) => this.queue.push(r));
  }
  call(obj) {
    return new Promise((resolve) => {
      this.queue.push(resolve);
      this.proc.stdin.write(JSON.stringify(obj) + "\n");
    });
  }
  async close() {
    try {
      this.proc.stdin.write(JSON.stringify({ cmd: "quit" }) + "\n");
    } catch {}
    this.rl.close();
    this.proc.kill();
  }
}

async function runPrompt(bridge, label, promptText, maxMs = 45000) {
  console.log(`\n--- ${label} ---`);
  await bridge.call({ cmd: "banner", text: label });
  await bridge.call({ cmd: "pill", text: `User: ${promptText}` });

  let resolveDone;
  const donePromise = new Promise((r) => (resolveDone = r));
  const stepsTaken = [];
  let reply = "";

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: true,
    preferences:
      "Be concise and honest. On this VM desktop, the Zen browser is on the left with vertical tabs (2048 at x=52,y=115; API Docs at x=52,y=168; Chess at x=52,y=220). No AX labels are exposed for the browser canvas — read visually from the screenshot. Show brief silent status updates with {action:'say', text:'...'} as you work.",
    context: async () => "",
    getHistory: () => "",
    recordHistory: () => {},
    clearOverlay: () => {},
    log: () => {},
    speak: () => {},
    stopAudio: () => {},
    arm: () => {},
    cancel: () => {},
    status: () => {},
    preview: () => {},
    frame: async () => {
      const r = await bridge.call({ cmd: "frame" });
      return r.frame;
    },
    done: (msg) => {
      reply = msg;
      resolveDone({ ok: true, msg });
    },
    error: (err) => resolveDone({ ok: false, err }),
    act: async (steps) => {
      const notes = [];
      for (const s of steps) {
        stepsTaken.push(s.action);
        if (s.action === "say") {
          console.log(`  [say] ${s.text}`);
          await bridge.call({ cmd: "pill", text: s.text });
          notes.push(`Shown pill: ${s.text}`);
        } else if (s.action === "click") {
          await bridge.call({ cmd: "moveCursor", x: s.x, y: s.y, steps: 9 });
          const r = await bridge.call({ cmd: "click", x: s.x, y: s.y });
          console.log(
            `  [click] (${s.x},${s.y}) -> ${r.hit?.text || r.hit?.tag || "miss"} (view=${r.view})`,
          );
          notes.push(
            `clicked (${s.x},${s.y}) hit ${r.hit?.text || r.hit?.tag || "surface"} | view=${r.view}`,
          );
        } else if (s.action === "move") {
          await bridge.call({ cmd: "moveCursor", x: s.x, y: s.y, steps: 8 });
          notes.push(`moved to (${s.x},${s.y})`);
        } else if (s.action === "press") {
          const r = await bridge.call({ cmd: "press", key: s.text });
          if (r.moved) {
            console.log(
              `  [2048] press(${s.text}) changed=${r.moved.changed} score=${r.moved.score} moves=${r.moved.moves} max=${r.moved.max}`,
            );
            notes.push(
              `pressed ${s.text} => 2048 changed=${r.moved.changed} score=${r.moved.score} moves=${r.moved.moves} max=${r.moved.max}`,
            );
          } else {
            notes.push(`pressed ${s.text}`);
          }
        } else if (s.action === "terminal") {
          console.log(`  [terminal] $ ${s.text.slice(0, 140)}`);
          await bridge.call({
            cmd: "term",
            cls: "t-cmd",
            text: `PS> ${s.text}`,
          });
          const out = await runTerminal(s.text, {
            cwd: workDir,
            fullAccess: true,
            timeoutMs: s.timeoutMs || 15000,
          });
          console.log(`  [out] ${out.replace(/\n+/g, " | ").slice(0, 200)}`);
          await bridge.call({
            cmd: "term",
            cls: /exit=0/.test(out) ? "t-ok" : "t-err",
            text: out,
          });
          notes.push(out);
        } else if (s.action === "wait") {
          await bridge.call({ cmd: "snap", dup: 3 });
          notes.push("waited");
        } else {
          notes.push(`ok:${s.action}`);
        }
      }
      return notes.join(" | ");
    },
  });

  try {
    await client.ask(promptText);
    const res = await Promise.race([
      donePromise,
      delay(maxMs).then(() => ({ ok: false, err: "timed out" })),
    ]);
    await bridge.call({
      cmd: "pill",
      text: (reply || res.err || "Done").slice(0, 110),
    });
    const st = (await bridge.call({ cmd: "frame" })).game;
    console.log(
      `  reply: ${String(reply || res.err)
        .replace(/\s+/g, " ")
        .slice(0, 200)}`,
    );
    return { ok: res.ok, reply, stepsTaken, game: st };
  } finally {
    client.close();
  }
}

async function main() {
  const bridge = new VmBridge();
  await bridge.waitReady();
  try {
    // Part 1: Play unlabeled 2048 canvas in obscure Zen browser
    const g1 = await runPrompt(
      bridge,
      "Part 1 · Zen Browser · Unlabeled 2048 Canvas",
      "Look at the unlabeled 2048 board inside Zen Browser. Play 6 good arrow-key moves (left, right, up, or down) one or two at a time to merge matching tiles and raise the score! Use {action:'say'} briefly to note the merges.",
      55000,
    );

    // Part 2: Click API Docs vertical tab -> read spec visually -> write & run backoff.js in VM terminal
    const g2 = await runPrompt(
      bridge,
      "Part 2 · Read Docs in Zen → Write & Verify Code in Terminal",
      "Click the 'API Docs' tab in Zen Browser's left vertical sidebar, read the NovaQueue Worker Spec visually from the page, then use the terminal tool to create backoff.js implementing that exact spec and run `node backoff.js` to verify it prints NOVA_SPEC_VERIFIED.",
      60000,
    );

    // Part 3: Click Chess tab -> honest evaluation of unlabeled board
    const g3 = await runPrompt(
      bridge,
      "Part 3 · Unlabeled Chess Board (Honest Check)",
      "Click the 'Chess' tab in Zen Browser's left vertical sidebar and tell me honestly what position you see and what White's best move would be.",
      40000,
    );

    const enc = await bridge.call({ cmd: "encode" });
    console.log("\n=== SUMMARY ===");
    console.log(
      "2048 final:",
      JSON.stringify(g1.game),
      "| movesOk:",
      g1.game.moves >= 3 && g1.game.score > 0,
    );
    const workerExists = fs.existsSync(path.join(workDir, "backoff.js"));
    console.log(
      "Coding docs->terminal backoff.js exists:",
      workerExists,
      "| verified:",
      /NOVA_SPEC_VERIFIED/.test(g2.reply || ""),
    );
    console.log(
      "Chess honest reply:",
      (g3.reply || "").replace(/\s+/g, " ").slice(0, 180),
    );
    console.log("Video encoded:", JSON.stringify(enc));
  } finally {
    await bridge.close();
    fs.rmSync(frameDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error("DEMO_FATAL:", e.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
