#!/usr/bin/env node
// Real WSL2 Ubuntu X11 VM voice-interrupt demo WITH REAL AUDIO (user SAPI voice + Gemini 4 Live voice!).
// 1. Starts playing 2048 inside real Zen Browser as fast as possible.
// 2. Mid-game, streams REAL spoken voice interrupting it:
//    "Stop playing 2048. Click the NovaQueue Docs link, read the backoff spec, and run it in the terminal."
// 3. Measures exact wall-clock reaction latency (T_interrupt, T_terminal_done, T_reply_done).
// 4. Mixes both the user's spoken WAV and Gemini 4 Live's real 24 kHz PCM reply into the real X11 MP4!
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");

const args = process.argv.slice(2);
const argVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
};
const keyFile = argVal("--key-file");
const outMp4 =
  argVal("--out") ||
  path.join(__dirname, "..", "tmp", "opensky_real_voice_interrupt.mp4");
const model = argVal("--model") || "gemini-4-live";
const key = (
  keyFile ? fs.readFileSync(keyFile, "utf8") : process.env.GEMINI_API_KEY || ""
).trim();
if (!key) {
  console.error("Missing API key.");
  process.exit(1);
}

const API = "http://127.0.0.1:9199";
const rawVideoWin =
  "C:\\Users\\Way4U\\.t3\\userdata\\providers\\antigravity\\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\\antigravity-acp\\brain\\656b8fdc-552c-4ad4-a450-3c8d57c93e64\\opensky_real_wsl2_vm_fast.mp4";
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-voice-demo-"));

async function rpc(body) {
  const r = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

function synthWav(phrase, outWav, rate = 1) {
  const ps = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile('${outWav.replace(/'/g, "''")}', $fmt)
$s.Rate = ${rate}
$s.Speak('${phrase.replace(/'/g, "''")}')
$s.Dispose()
`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], {
    stdio: "ignore",
    windowsHide: true,
    timeout: 10000,
  });
  return fs.readFileSync(outWav).subarray(44); // s16le 16kHz mono PCM
}

function writeWavFromPcm(pcmBuf, rate, outWav) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuf.length, 40);
  fs.writeFileSync(outWav, Buffer.concat([header, pcmBuf]));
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
  );
}

async function main() {
  // Wait for WSL2 X11 VM API
  let up = false;
  for (let i = 0; i < 90; i++) {
    try {
      const r = await rpc({ cmd: "frame" });
      if (r.ok) {
        up = true;
        break;
      }
    } catch {}
    await delay(500);
  }
  if (!up) throw new Error("WSL2 X11 agent API not up on :9199");

  const startEpoch = Date.now();
  const audioEvents = []; // { offsetMs, wavPath }
  let activeTurnPcm = [];
  let activeTurnStartOffset = null;
  let tInterruptStart = null;
  let tInterruptEnd = null;
  let tFirstPostInterruptAction = null;
  let tTerminalDone = null;
  let interrupted = false;
  let phase = "game"; // game -> interrupt -> done
  let moveCount = 0;
  let replyCount = 0;
  let finalReply = "";
  let resolveFinish;
  const finishPromise = new Promise((r) => (resolveFinish = r));

  // Pre-synthesize real spoken user interrupt WAVs
  const startWav = path.join(tmpDir, "user_start.wav");
  const startPcm = synthWav(
    "Play 2048 as fast as you can. Focus the board and keep making arrow key moves!",
    startWav,
    2,
  );
  const intWav = path.join(tmpDir, "user_interrupt.wav");
  const intPcm = synthWav(
    "Stop playing 2048. Open the NovaQueue Docs link, read the backoff spec, and run it in the terminal.",
    intWav,
    2,
  );

  const flushGeminiAudio = () => {
    if (!activeTurnPcm.length || activeTurnStartOffset == null) return;
    const pcm = Buffer.concat(activeTurnPcm);
    const wav = path.join(tmpDir, `gem_${audioEvents.length}.wav`);
    writeWavFromPcm(pcm, 24000, wav);
    audioEvents.push({
      offsetMs: activeTurnStartOffset,
      wavPath: wav,
      label: "gemini",
    });
    activeTurnPcm = [];
    activeTurnStartOffset = null;
  };

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: true,
    preferences:
      "You are controlling a REAL Ubuntu Linux X11 desktop VM (1280x720). Left side: real Zen Browser running http://127.0.0.1:8787 (2048 board + blue 'NovaQueue Docs' link at bottom around x=520,y=870). Right side: real xterm bash terminal in /tmp/vmwork. Speak briefly and naturally when replying. When told to stop 2048, stop immediately and execute the new command!",
    context: async () =>
      "[Desktop Context]\nActive VM: Ubuntu WSL2 X11 (:99 1280x720, openbox)\nLeft: real Zen Browser (/opt/zen/zen)\nRight: real xterm (/tmp/vmwork)",
    getHistory: () => "",
    recordHistory: () => {},
    clearOverlay: () => {},
    log: () => {},
    speak: (chunks) => {
      if (!Array.isArray(chunks) || !chunks.length) return;
      if (activeTurnStartOffset == null) {
        activeTurnStartOffset = Date.now() - startEpoch;
      }
      for (const ch of chunks) {
        if (ch?.data) activeTurnPcm.push(Buffer.from(ch.data, "base64"));
      }
    },
    stopAudio: () => {
      flushGeminiAudio();
    },
    arm: () => {},
    cancel: () => {},
    status: () => {},
    preview: () => {},
    frame: async () => (await rpc({ cmd: "frame" })).frame,
    done: (msg) => {
      flushGeminiAudio();
      replyCount++;
      finalReply = msg;
      console.log(
        `[done #${replyCount} @ ${((Date.now() - startEpoch) / 1000).toFixed(2)}s] ${String(msg).slice(0, 140)}`,
      );
      if (phase === "interrupt" && tTerminalDone) {
        resolveFinish({ ok: true, msg });
      }
    },
    error: (err) => {
      console.error("GEMINI_ERR:", err);
      resolveFinish({ ok: false, err });
    },
    act: async (steps) => {
      const notes = [];
      for (const s of steps) {
        const elapsed = ((Date.now() - startEpoch) / 1000).toFixed(2);
        if (
          interrupted &&
          !tFirstPostInterruptAction &&
          ["click", "terminal", "press"].includes(s.action)
        ) {
          tFirstPostInterruptAction = Date.now();
          console.log(
            `  >>> FIRST POST-INTERRUPT ACTION at +${((tFirstPostInterruptAction - tInterruptEnd) / 1000).toFixed(2)}s after voice ended: ${s.action}`,
          );
        }
        if (
          s.action === "click" ||
          s.action === "move" ||
          s.action === "double_click"
        ) {
          if (s.x == null || s.y == null) {
            notes.push(
              "Missing x,y coordinates — look at the screenshot and pass explicit x,y in 0..1000.",
            );
            continue;
          }
          const r = await rpc({
            cmd: s.action,
            x: s.x,
            y: s.y,
            button: s.button,
          });
          console.log(
            `  [@${elapsed}s ${s.action}] (${s.x},${s.y}) -> px(${r.px},${r.py})`,
          );
          notes.push(`${s.action} px(${r.px},${r.py})`);
        } else if (s.action === "press") {
          if (phase === "interrupt" && /up|down|left|right/i.test(s.text)) {
            notes.push(
              "2048 stopped by user voice — proceed to NovaQueue Docs and terminal.",
            );
            continue;
          }
          const k = toXdoKey(s.text);
          await rpc({ cmd: "press", key: k });
          if (/up|down|left|right/i.test(k)) moveCount++;
          console.log(`  [@${elapsed}s key] ${k} (moves=${moveCount})`);
          notes.push(`pressed ${k}`);
        } else if (s.action === "type") {
          await rpc({ cmd: "type", text: s.text });
          console.log(`  [@${elapsed}s type] ${s.text.slice(0, 50)}`);
          notes.push(`typed "${s.text.slice(0, 40)}"`);
        } else if (s.action === "terminal") {
          console.log(`  [@${elapsed}s terminal] $ ${s.text.slice(0, 120)}`);
          const r = await rpc({ cmd: "terminal", text: s.text });
          console.log(
            `  [@${elapsed}s out] ${String(r.out || r.err || "")
              .replace(/\n+/g, " | ")
              .slice(0, 180)}`,
          );
          if (/NOVA_VM_VERIFIED/.test(r.out || "")) {
            tTerminalDone = Date.now();
          }
          notes.push(r.out || r.err || "done");
        } else if (s.action === "say") {
          console.log(`  [@${elapsed}s say] ${s.text}`);
          notes.push(`Shown: ${s.text}`);
        } else {
          notes.push(`ok:${s.action}`);
        }
      }
      return notes.join(" | ");
    },
  });

  // Helper to stream real 16kHz mono PCM in 20ms chunks (640B)
  async function streamVoice(pcm, wavPath, label) {
    const off = Date.now() - startEpoch;
    audioEvents.push({ offsetMs: off, wavPath, label });
    const chunk = 640;
    for (let i = 0; i + chunk <= pcm.length; i += chunk) {
      client.audio(pcm.subarray(i, i + chunk));
      await delay(14);
    }
    const sil = Buffer.alloc(chunk);
    for (let i = 0; i < 20; i++) {
      client.audio(sil);
      await delay(12);
    }
  }

  try {
    await client.voiceReady();
    // 1. User speaks: start playing 2048 fast!
    console.log(">>> USER SPEAKS: Play 2048 as fast as you can!");
    await streamVoice(startPcm, startWav, "user-start");

    // Let Gemini play 2048 for ~4.5s (or until at least 3 moves!)
    for (let i = 0; i < 60 && moveCount < 3; i++) await delay(150);
    await delay(400);

    // 2. USER INTERRUPTS MID-GAME WITH VOICE!
    phase = "interrupt";
    interrupted = true;
    tInterruptStart = Date.now();
    console.log(
      `\n>>> USER INTERRUPTS @ ${((tInterruptStart - startEpoch) / 1000).toFixed(2)}s (after ${moveCount} moves)!`,
    );
    await streamVoice(intPcm, intWav, "user-interrupt");
    tInterruptEnd = Date.now();
    console.log(
      `>>> USER VOICE ENDED @ ${((tInterruptEnd - startEpoch) / 1000).toFixed(2)}s`,
    );

    // Wait for Gemini to open docs, run backoff.py in terminal, and finish speaking!
    await Promise.race([
      finishPromise,
      delay(45000).then(() => ({ ok: false, err: "timed out" })),
    ]);
    await delay(1500);
    flushGeminiAudio();
  } finally {
    client.close();
    const info = await rpc({ cmd: "stop" });
    console.log("\nRAW_VM_VIDEO:", JSON.stringify(info));
  }

  // Build mixed audio track from exact-timestamp WAVs and mux onto real VM video!
  console.log("\n=== TIMINGS ===");
  const durS = tInterruptEnd ? (Date.now() - tInterruptEnd) / 1000 : 0;
  console.log(`2048 moves before interrupt: ${moveCount}`);
  if (tFirstPostInterruptAction && tInterruptEnd)
    console.log(
      `Voice-end -> first action latency: ${((tFirstPostInterruptAction - tInterruptEnd) / 1000).toFixed(2)}s`,
    );
  if (tTerminalDone && tInterruptEnd)
    console.log(
      `Voice-end -> NOVA_VM_VERIFIED in terminal: ${((tTerminalDone - tInterruptEnd) / 1000).toFixed(2)}s`,
    );
  console.log(
    `Audio clips to mix: ${audioEvents.length} (${audioEvents.map((e) => `${e.label}@${(e.offsetMs / 1000).toFixed(1)}s`).join(", ")})`,
  );

  if (audioEvents.length && fs.existsSync(rawVideoWin)) {
    const inputs = ["-nostdin", "-y", "-i", rawVideoWin];
    const filters = [];
    const mixTags = [];
    audioEvents.forEach((ev, i) => {
      inputs.push("-i", ev.wavPath);
      const ms = Math.max(0, Math.round(ev.offsetMs));
      filters.push(`[${i + 1}:a]aresample=24000,adelay=${ms}|${ms}[a${i}]`);
      mixTags.push(`[a${i}]`);
    });
    filters.push(
      `${mixTags.join("")}amix=inputs=${audioEvents.length}:normalize=0:dropout_transition=0[aout]`,
    );
    const cmdArgs = [
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "0:v:0",
      "-map",
      "[aout]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      outMp4,
    ];
    execFileSync("ffmpeg", cmdArgs, { stdio: "inherit" });
    const sz = fs.statSync(outMp4).size;
    const dur = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        outMp4,
      ],
      { encoding: "utf8" },
    ).trim();
    console.log(`FINAL_AUDIO_VIDEO_MP4: ${outMp4} (${dur}s, ${sz} bytes)`);
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error("VOICE_DEMO_FATAL:", e.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
