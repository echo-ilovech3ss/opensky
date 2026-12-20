#!/usr/bin/env node
// Real WSL2 Ubuntu X11 VM end-to-end demo (NO pre-opened terminal, NO target docs in front!):
// 1. Starts with ONLY real Zen Browser running 2048 (no terminal, no ChronoCache link).
// 2. Live gemini-4-live plays 2048 fast (~15+ moves).
// 3. Spoken voice interrupts mid-game:
//    "Stop playing 2048. Click Docs Search, search for ChronoCache, open the ChronoCache guide,
//     open a terminal with Control Alt T, create and run ttl_bucket.py following the guide, and press Enter."
// 4. Records exact t=0 synced audio+video + holds final frame so Gemini's full spoken reply plays.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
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
  path.join(__dirname, "..", "tmp", "opensky_real_search_term.mp4");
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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-search-demo-"));

async function rpc(body) {
  const r = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

function synthWav(phrase, outWav, rate = 2) {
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
  return fs.readFileSync(outWav).subarray(44);
}

function writeWavFromPcm(pcmBuf, rate, outWav) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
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
    .toLowerCase()
    .replace(/\bprimary\b/g, "ctrl")
    .replace(/\bcmd\b/g, "ctrl")
    .replace(/\bcontrol\b/g, "ctrl")
    .replace(/\benter\b/g, "Return");
  const map = {
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right",
    arrowup: "Up",
    arrowdown: "Down",
    arrowleft: "Left",
    arrowright: "Right",
    return: "Return",
    escape: "Escape",
    esc: "Escape",
    tab: "Tab",
    space: "space",
  };
  return map[k] || k;
}

async function main() {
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

  let startEpoch = Date.now();
  const audioEvents = [];
  let activeTurnPcm = [];
  let activeTurnStartOffset = null;
  let tInterruptStart = null;
  let tInterruptEnd = null;
  let tFirstPostInterruptAction = null;
  let tTerminalOpened = null;
  let tTerminalDone = null;
  let interrupted = false;
  let phase = "game";
  let moveCount = 0;
  let replyCount = 0;
  let resolveFinish;
  const finishPromise = new Promise((r) => (resolveFinish = r));

  const startWav = path.join(tmpDir, "user_start.wav");
  const startPcm = synthWav(
    "Play 2048 as fast as you can. Focus the board and keep making arrow key moves!",
    startWav,
    2,
  );
  const intWav = path.join(tmpDir, "user_interrupt.wav");
  const intPcm = synthWav(
    "Stop playing 2048. Click Docs Search, search for EdgeStream, click the EdgeStream guide, read it, press Control Alt T to open a terminal, type the command to create and run burst limit dot py, and hit Enter.",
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
      durMs: Math.round((pcm.length / 48000) * 1000),
    });
    activeTurnPcm = [];
    activeTurnStartOffset = null;
  };

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: true,
    preferences:
      "You are controlling a REAL Ubuntu Linux X11 desktop VM (1280x720). Only Zen Browser is open right now — NO terminal is open yet. RULES: (1) When asked to play 2048 as fast as you can, click the board and KEEP making rapid batches of 6-8 arrow key moves without stopping until interrupted! (2) When interrupted to search docs and run a guide in the terminal, NEVER call the hidden 'terminal' tool. Navigate using the real UI: click 'Docs Search', click the search box, type the query, submit search, click the matching guide, press 'ctrl+alt+t' to open a real terminal window, wait briefly, click inside the newly opened terminal, type a single-line python3 command creating and running the script from the guide, and press Enter! Speak briefly when finished.",
    context: async () => {
      const aw = await rpc({ cmd: "active_window" });
      return `[Desktop Context]\nActive VM: Ubuntu WSL2 X11 (:99 1280x720, openbox)\nFocused window: "${aw.title || ""}"\nTerminal open: ${tTerminalOpened ? "yes (right side)" : "no (press ctrl+alt+t to open)"}`;
    },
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
    stopAudio: () => flushGeminiAudio(),
    arm: () => {},
    cancel: () => {},
    status: () => {},
    preview: () => {},
    frame: async () => (await rpc({ cmd: "frame" })).frame,
    done: (msg) => {
      flushGeminiAudio();
      replyCount++;
      console.log(
        `[done #${replyCount} @ ${((Date.now() - startEpoch) / 1000).toFixed(2)}s] ${String(msg).slice(0, 160)}`,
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
          tInterruptEnd &&
          !tFirstPostInterruptAction &&
          ["click", "type", "press"].includes(s.action)
        ) {
          tFirstPostInterruptAction = Date.now();
          console.log(
            `  >>> FIRST POST-INTERRUPT ACTION at +${((tFirstPostInterruptAction - tInterruptEnd) / 1000).toFixed(2)}s: ${s.action}`,
          );
        }
        if (
          s.action === "click" ||
          s.action === "move" ||
          s.action === "double_click"
        ) {
          if (s.x == null || s.y == null) {
            notes.push("Missing x,y in 0..1000.");
            continue;
          }
          const r = await rpc({
            cmd: s.action,
            x: s.x,
            y: s.y,
            button: s.button,
          });
          const aw = await rpc({ cmd: "active_window" });
          console.log(
            `  [@${elapsed}s ${s.action}] (${s.x},${s.y}) -> px(${r.px},${r.py}) focus="${aw.title || ""}"`,
          );
          notes.push(
            `${s.action} px(${r.px},${r.py}) focus="${aw.title || ""}"`,
          );
        } else if (s.action === "press") {
          if (
            phase === "interrupt" &&
            /^(?:up|down|left|right)$/i.test(s.text)
          ) {
            notes.push("2048 stopped by user voice.");
            continue;
          }
          const k = toXdoKey(s.text);
          await rpc({ cmd: "press", key: k });
          if (/^(?:Up|Down|Left|Right)$/.test(k)) moveCount++;
          if (k === "ctrl+alt+t") {
            await delay(950);
            tTerminalOpened = Date.now();
            const aw = await rpc({ cmd: "active_window" });
            console.log(
              `  [@${elapsed}s open-terminal] ${k} -> focus="${aw.title || ""}"`,
            );
            notes.push(
              `opened terminal (${aw.title || "xterm"}) on right side`,
            );
            continue;
          }
          console.log(`  [@${elapsed}s key] ${k} (moves=${moveCount})`);
          if (k === "Return" && phase === "interrupt" && tTerminalOpened) {
            await delay(650);
            const v = await rpc({
              cmd: "check_verified",
              file: "burst_limit.py",
              marker: "EDGE_VM_VERIFIED",
            });
            if (v.verified) {
              tTerminalDone = Date.now();
              console.log(
                `  [@${((tTerminalDone - startEpoch) / 1000).toFixed(2)}s verified] burst_limit.py -> EDGE_VM_VERIFIED`,
              );
            }
          }
          notes.push(`pressed ${k}`);
        } else if (s.action === "type") {
          const aw = await rpc({ cmd: "active_window" });
          // Only enforce terminal focus for actual shell commands — NEVER block search queries!
          const looksLikeShell =
            /(?:^|\s)(?:python3?|cat|echo|printf)\b|&&|\|\||>\s*\S+\.py\b/i.test(
              s.text,
            );
          const r = await rpc({
            cmd: "type",
            text: s.text,
            delayMs: looksLikeShell ? 8 : 18,
            expectFocus: looksLikeShell ? "vmwork" : "",
          });
          if (r.blocked) {
            console.log(`  [@${elapsed}s type-BLOCKED] ${r.err}`);
            notes.push(
              `${r.err}. Open a terminal with ctrl+alt+t and click inside it first!`,
            );
            break;
          }
          console.log(
            `  [@${elapsed}s type] (${aw.title || ""}) ${s.text.slice(0, 120)}`,
          );
          if (
            phase === "interrupt" &&
            tTerminalOpened &&
            /[\r\n]$/.test(s.text)
          ) {
            await delay(650);
            const v = await rpc({
              cmd: "check_verified",
              file: "burst_limit.py",
              marker: "EDGE_VM_VERIFIED",
            });
            if (v.verified) {
              tTerminalDone = Date.now();
              console.log(
                `  [@${((tTerminalDone - startEpoch) / 1000).toFixed(2)}s verified] burst_limit.py -> EDGE_VM_VERIFIED`,
              );
            }
          }
          notes.push(`typed ${s.text.length} chars into "${aw.title || ""}"`);
        } else if (s.action === "terminal") {
          console.log(
            `  [@${elapsed}s terminal-blocked] redirecting to real ctrl+alt+t + type`,
          );
          notes.push(
            "Do NOT use the hidden terminal tool! Press 'ctrl+alt+t' to open the real terminal, click inside it, type your command, and press Enter.",
          );
        } else if (s.action === "wait") {
          await delay(Math.min(1200, Math.max(150, s.ms || 400)));
          notes.push("waited");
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

  async function streamVoice(pcm, wavPath, label) {
    const off = Date.now() - startEpoch;
    audioEvents.push({ offsetMs: off, wavPath, label });
    const chunk = 640;
    for (let i = 0; i + chunk <= pcm.length; i += chunk) {
      client.audio(pcm.subarray(i, i + chunk));
      await delay(18);
    }
    const sil = Buffer.alloc(chunk);
    for (let i = 0; i < 30; i++) {
      client.audio(sil);
      await delay(16);
    }
  }

  try {
    await client.voiceReady();
    await rpc({ cmd: "start_rec" });
    startEpoch = Date.now();
    await delay(250);

    console.log(">>> USER SPEAKS: Play 2048 as fast as you can!");
    await streamVoice(startPcm, startWav, "user-start");

    const playStart = Date.now();
    while (true) {
      const playElapsed = Date.now() - playStart;
      if (moveCount >= 16 && playElapsed >= 7000) break;
      if (playElapsed >= 15000) break;
      await delay(200);
    }
    await delay(250);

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

    await Promise.race([
      finishPromise,
      delay(90000).then(() => ({ ok: false, err: "timed out" })),
    ]);
    await delay(1200);
    flushGeminiAudio();
  } finally {
    client.close();
    const info = await rpc({ cmd: "stop" });
    console.log("\nRAW_VM_VIDEO:", JSON.stringify(info));
  }

  console.log("\n=== TIMINGS ===");
  console.log(`2048 moves before interrupt: ${moveCount}`);
  if (tFirstPostInterruptAction && tInterruptEnd)
    console.log(
      `Voice-end -> first action: ${((tFirstPostInterruptAction - tInterruptEnd) / 1000).toFixed(2)}s`,
    );
  if (tTerminalOpened && tInterruptEnd)
    console.log(
      `Voice-end -> terminal opened (Ctrl+Alt+T): ${((tTerminalOpened - tInterruptEnd) / 1000).toFixed(2)}s`,
    );
  if (tTerminalDone && tInterruptEnd)
    console.log(
      `Voice-end -> EDGE_VM_VERIFIED: ${((tTerminalDone - tInterruptEnd) / 1000).toFixed(2)}s`,
    );

  if (audioEvents.length && fs.existsSync(rawVideoWin)) {
    const rawDur = Number(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "csv=p=0",
          rawVideoWin,
        ],
        { encoding: "utf8" },
      ).trim(),
    );
    const maxAudioEnd = Math.max(
      ...audioEvents.map((e) => (e.offsetMs + (e.durMs || 8000)) / 1000),
    );
    const padSec = Math.max(0, Math.ceil(maxAudioEnd + 0.8 - rawDur));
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
    const vArgs =
      padSec > 0
        ? [
            "-vf",
            `tpad=stop_mode=clone:stop_duration=${padSec}`,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
          ]
        : ["-c:v", "copy"];
    execFileSync(
      "ffmpeg",
      [
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        "0:v:0",
        "-map",
        "[aout]",
        ...vArgs,
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        outMp4,
      ],
      { stdio: "inherit" },
    );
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
    console.log(`FINAL_MP4: ${outMp4} (${dur}s, ${sz} bytes, pad=${padSec}s)`);
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((e) => {
  console.error("SEARCH_DEMO_FATAL:", e.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
