#!/usr/bin/env node
// Drives the real Ubuntu WSL2 X11 VM via scripts/wsl-x11-agent.py (HTTP on 127.0.0.1:9199).
// Zero wsl.exe process churn — one single clean WSL2 session records real Xvfb :99
// running real /opt/zen/zen + real xterm continuously via ffmpeg x11grab!
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");

const args = process.argv.slice(2);
const argVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
};
const keyFile = argVal("--key-file");
const model = argVal("--model") || "gemini-4-live";
const key = (
  keyFile ? fs.readFileSync(keyFile, "utf8") : process.env.GEMINI_API_KEY || ""
).trim();
if (!key) {
  console.error("Missing API key.");
  process.exit(1);
}

const API = "http://127.0.0.1:9199";
async function rpc(body) {
  const r = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

function toXdoKey(raw) {
  const k = String(raw || "")
    .trim()
    .toLowerCase();
  const map = {
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right",
    arrowup: "Up",
    arrowdown: "Down",
    arrowleft: "Left",
    arrowright: "Right",
    enter: "Return",
    return: "Return",
    escape: "Escape",
    esc: "Escape",
    tab: "Tab",
    space: "space",
  };
  return (
    map[k] ||
    k
      .replace(/\bprimary\b/g, "ctrl")
      .replace(/\bcmd\b/g, "ctrl")
      .replace(/\benter\b/g, "Return")
      .replace(/\breturn\b/g, "Return")
  );
}

async function runTurn(label, promptText, maxMs = 60000) {
  console.log(`\n=== ${label} ===`);
  let resolveDone;
  const donePromise = new Promise((r) => (resolveDone = r));
  let reply = "";

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: true,
    preferences:
      "You are controlling a REAL Ubuntu Linux X11 desktop VM (1280x720). Left side (x=0..610 normalized): real Zen Browser running http://127.0.0.1:8787 (has 2048 game and blue 'NovaQueue Docs' link at bottom). Right side (x=615..1000 normalized): real xterm bash terminal in /tmp/vmwork. Keep narration concise and honest.",
    context: async () =>
      "[Desktop Context]\nActive VM: Ubuntu WSL2 X11 (:99 1280x720, openbox)\nLeft: real Zen Browser (/opt/zen/zen)\nRight: real xterm (/tmp/vmwork)",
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
    frame: async () => (await rpc({ cmd: "frame" })).frame,
    done: (msg) => {
      reply = msg;
      resolveDone({ ok: true, msg });
    },
    error: (err) => resolveDone({ ok: false, err }),
    act: async (steps) => {
      const notes = [];
      for (const s of steps) {
        if (
          s.action === "move" ||
          s.action === "click" ||
          s.action === "double_click"
        ) {
          const r = await rpc({
            cmd: s.action,
            x: s.x,
            y: s.y,
            button: s.button,
          });
          console.log(`  [${s.action}] (${s.x},${s.y}) -> px(${r.px},${r.py})`);
          notes.push(`${s.action} px(${r.px},${r.py})`);
        } else if (s.action === "press") {
          const k = toXdoKey(s.text);
          await rpc({ cmd: "press", key: k });
          console.log(`  [key] ${k}`);
          notes.push(`pressed ${k}`);
        } else if (s.action === "type") {
          await rpc({ cmd: "type", text: s.text });
          console.log(`  [type] ${s.text.slice(0, 60)}`);
          notes.push(`typed "${s.text.slice(0, 40)}"`);
        } else if (s.action === "terminal") {
          console.log(`  [vm-term] $ ${s.text.slice(0, 140)}`);
          const r = await rpc({ cmd: "terminal", text: s.text });
          console.log(
            `  [vm-out] ${String(r.out || r.err || "")
              .replace(/\n+/g, " | ")
              .slice(0, 220)}`,
          );
          notes.push(r.out || r.err || "done");
        } else if (s.action === "say") {
          console.log(`  [say] ${s.text}`);
          notes.push(`Status: ${s.text}`);
        } else if (s.action === "wait") {
          await delay(Math.min(1500, Math.round((s.seconds || 0.5) * 1000)));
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
    console.log(
      `  reply: ${String(reply || res.err)
        .replace(/\s+/g, " ")
        .slice(0, 220)}`,
    );
    return { ok: res.ok, reply };
  } finally {
    client.close();
  }
}

async function main() {
  // Wait for WSL2 X11 agent API to be ready
  let up = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await rpc({ cmd: "frame" });
      if (r.ok) {
        up = true;
        break;
      }
    } catch {}
    await delay(500);
  }
  if (!up) throw new Error("WSL2 X11 agent API did not come up on :9199");
  console.log("Connected to real WSL2 X11 VM agent!");

  try {
    await runTurn(
      "Part 1: Real Zen Browser — Play 2048",
      "Click directly inside the 2048 game board in Zen Browser on the left to focus it, then play 5 arrow-key moves (Up, Down, Left, or Right) to merge tiles and raise the score.",
      55000,
    );

    await runTurn(
      "Part 2: Click NovaQueue Docs in Zen → Write & Verify backoff.py in Real xterm",
      "First click the blue 'NovaQueue Docs' link at the bottom of the 2048 page inside Zen Browser so the documentation opens on screen. Read the Backoff Helper Specification visually from the screen, then use the terminal tool to write /tmp/vmwork/backoff.py implementing that exact spec and run `python3 backoff.py` so it prints NOVA_VM_VERIFIED.",
      65000,
    );

    await delay(2000);
  } finally {
    const info = await rpc({ cmd: "stop" });
    console.log("VM_STOPPED:", JSON.stringify(info));
  }
}

main().catch((err) => {
  console.error("HTTP_VM_FATAL:", err.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
