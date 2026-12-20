#!/usr/bin/env node
// Controls a REAL WSL2 Ubuntu X11 VM (:99) running:
//   - Xvfb 1280x720x24 + openbox window manager
//   - REAL /opt/zen/zen browser (left 780x720) loading http://127.0.0.1:8787/2048 and /docs
//   - REAL xterm terminal window (right 496x720)
//   - REAL ffmpeg x11grab continuously recording :99 at 12 fps to H.264 MP4
//   - REAL xdotool input driven by live gemini-4-live!
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const { Gemini } = require("../app/gemini");
const { interpolateDrag } = require("../app/motion");

const args = process.argv.slice(2);
const argVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
};
const keyFile = argVal("--key-file");
const outMp4Win =
  argVal("--out") || path.join(__dirname, "..", "tmp", "opensky_real_vm.mp4");
const model = argVal("--model") || "gemini-4-live";
const key = (
  keyFile
    ? fs.readFileSync(keyFile, "utf8")
    : process.env.GEMINI_API_KEY || ""
).trim();
if (!key) {
  console.error("Missing API key.");
  process.exit(1);
}

const W = 1280;
const H = 720;
const sitePyWsl =
  "/mnt/c/Users/Way4U/Coding-projects/opensky/scripts/real-vm-site.py";
const recMp4Wsl = "/tmp/opensky_real_vm_raw.mp4";
const snapJpgWsl = "/tmp/opensky_vm_snap.jpg";

function wsl(cmd, timeout = 20000) {
  return execFileSync("wsl.exe", ["-d", "Ubuntu", "--", "bash", "-lc", cmd], {
    encoding: "utf8",
    timeout,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function shQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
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
    backspace: "BackSpace",
    delete: "Delete",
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

async function captureVmFrame() {
  wsl(
    `DISPLAY=:99 scrot -z -o ${snapJpgWsl} -q 82 2>/dev/null || DISPLAY=:99 ffmpeg -nostdin -y -f x11grab -video_size ${W}x${H} -i :99 -frames:v 1 -q:v 4 ${snapJpgWsl} >/dev/null 2>&1`,
    10000,
  );
  const b64 = wsl(`base64 -w0 ${snapJpgWsl}`, 10000);
  return "data:image/jpeg;base64," + b64;
}

async function runTurn(label, promptText, cursorPos, maxMs = 60000) {
  console.log(`\n=== ${label} ===`);
  let resolveDone;
  const donePromise = new Promise((r) => (resolveDone = r));
  let reply = "";

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: true,
    preferences:
      "You are controlling a REAL Ubuntu Linux X11 desktop VM (1280x720). Left side (x=0..610 normalized): real Zen Browser running http://127.0.0.1:8787 (has 2048 game and blue 'NovaQueue Docs' link at bottom). Right side (x=615..1000 normalized): real xterm bash terminal in /tmp/vmwork. Use click, press, type, and terminal cleanly.",
    context: async () =>
      `[Desktop Context]\nActive VM: Ubuntu WSL2 X11 (:99 1280x720, openbox)\nLeft: Zen Browser (/opt/zen/zen)\nRight: xterm (/tmp/vmwork)`,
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
    frame: async () => captureVmFrame(),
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
          const tx = Math.round((s.x * W) / 1000);
          const ty = Math.round((s.y * H) / 1000);
          const pts = interpolateDrag(cursorPos, { x: tx, y: ty }, 8);
          for (const p of pts) {
            wsl(`DISPLAY=:99 xdotool mousemove ${p.x} ${p.y}`);
            await delay(30);
          }
          cursorPos.x = tx;
          cursorPos.y = ty;
          if (s.action !== "move") {
            const btn = s.button === "right" ? 3 : 1;
            const rep = s.action === "double_click" ? "--repeat 2" : "";
            wsl(`DISPLAY=:99 xdotool click ${rep} ${btn}`);
            console.log(`  [xdotool click] (${s.x},${s.y}) -> px(${tx},${ty})`);
            notes.push(`clicked px(${tx},${ty})`);
          } else {
            notes.push(`moved px(${tx},${ty})`);
          }
          await delay(350);
        } else if (s.action === "press") {
          const k = toXdoKey(s.text);
          wsl(`DISPLAY=:99 xdotool key ${shQuote(k)}`);
          console.log(`  [xdotool key] ${k}`);
          notes.push(`pressed ${k}`);
          await delay(650);
        } else if (s.action === "type") {
          wsl(`DISPLAY=:99 xdotool type --delay 20 -- ${shQuote(s.text)}`);
          console.log(`  [xdotool type] ${s.text.slice(0, 60)}`);
          notes.push(`typed "${s.text.slice(0, 40)}"`);
          await delay(300);
        } else if (s.action === "terminal") {
          console.log(`  [vm-term] $ ${s.text.slice(0, 120)}`);
          const out = wsl(
            `cd /tmp/vmwork && bash -lc ${shQuote(s.text)} 2>&1; echo "EXIT=$?"`,
            15000,
          );
          console.log(`  [vm-out] ${out.replace(/\n+/g, " | ").slice(0, 200)}`);
          wsl(
            `PTY=$(ls -t /dev/pts/[0-9]* 2>/dev/null | head -n 1); if [ -n "$PTY" ]; then printf '\\n\\033[36m$ %s\\033[0m\\n%s\\n' ${shQuote(s.text.replace(/\n/g, " ; ").slice(0, 130))} ${shQuote(out.slice(0, 480))} > "$PTY"; fi`,
          );
          notes.push(out.slice(0, 1200));
          await delay(800);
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
      `  reply: ${String(reply || res.err).replace(/\s+/g, " ").slice(0, 220)}`,
    );
    return { ok: res.ok, reply };
  } finally {
    client.close();
  }
}

async function main() {
  console.log("1. Booting real Ubuntu WSL2 X11 VM (:99) + openbox + real Zen + real xterm + ffmpeg x11grab...");
  const keepalive = `#!/usr/bin/env bash
export DISPLAY=:99
rm -rf /tmp/vmwork /tmp/zen-demo-profile /tmp/vm_ready /tmp/vm_stop ${recMp4Wsl} ${snapJpgWsl}
mkdir -p /tmp/vmwork /tmp/zen-demo-profile

python3 ${sitePyWsl} >/tmp/vmsite.log 2>&1 &
P_SITE=$!
Xvfb :99 -screen 0 ${W}x${H}x24 -ac >/tmp/xvfb.log 2>&1 &
P_XVFB=$!
for i in $(seq 1 30); do [ -S /tmp/.X11-unix/X99 ] && break; sleep 0.2; done
sleep 0.5
openbox >/tmp/openbox.log 2>&1 &
P_OB=$!
sleep 0.5
xsetroot -solid "#141821" 2>/dev/null || true

cat > /tmp/zen-demo-profile/user.js << 'EOF'
user_pref("zen.welcome-screen.seen", true);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("datareporting.policy.firstRunURL", "");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
EOF

MOZ_ENABLE_WAYLAND=0 /opt/zen/zen --no-remote --profile /tmp/zen-demo-profile http://127.0.0.1:8787/2048 >/tmp/zen.log 2>&1 &
P_ZEN=$!
xterm -title "vmwork" -bg "#0c1017" -fg "#dce5f2" -fa "DejaVu Sans Mono" -fs 9 -geometry 72x44+784+0 -e bash -lc "cd /tmp/vmwork; echo 'OpenSky REAL WSL2 VM Terminal'; echo '-----------------------------'; exec bash" >/tmp/xterm.log 2>&1 &
P_TERM=$!

for i in $(seq 1 40); do
  xdotool search --onlyvisible --class "zen" >/dev/null 2>&1 && break
  sleep 0.5
done
sleep 4.0
ZEN_WID=$(xdotool search --onlyvisible --class "zen" 2>/dev/null | head -n 1 || true)
if [ -n "$ZEN_WID" ]; then
  wmctrl -i -r "$ZEN_WID" -b remove,maximized_vert,maximized_horz 2>/dev/null || true
  wmctrl -i -r "$ZEN_WID" -e 0,0,0,780,720 2>/dev/null || true
  xdotool windowmove "$ZEN_WID" 0 0 windowsize "$ZEN_WID" 780 720 2>/dev/null || true
fi
XTERM_WID=$(xdotool search --onlyvisible --name "vmwork" 2>/dev/null | head -n 1 || true)
if [ -n "$XTERM_WID" ]; then
  wmctrl -i -r "$XTERM_WID" -b remove,maximized_vert,maximized_horz 2>/dev/null || true
  wmctrl -i -r "$XTERM_WID" -e 0,784,0,496,720 2>/dev/null || true
  xdotool windowmove "$XTERM_WID" 784 0 windowsize "$XTERM_WID" 496 720 2>/dev/null || true
  xdotool windowraise "$XTERM_WID" 2>/dev/null || true
fi
sleep 1.0

ffmpeg -nostdin -y -draw_mouse 1 -f x11grab -video_size ${W}x${H} -framerate 12 -i :99 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -crf 24 ${recMp4Wsl} >/tmp/ffmpeg_vm.log 2>&1 &
P_FF=$!
sleep 1.5
echo "VM_READY ZEN=$ZEN_WID XTERM=$XTERM_WID FF=$P_FF" > /tmp/vm_ready

# Keep alive cleanly until /tmp/vm_stop is created (or max 180s)
for i in $(seq 1 360); do
  [ -f /tmp/vm_stop ] && break
  sleep 0.5
done

kill -INT $P_FF 2>/dev/null || true
for i in $(seq 1 25); do kill -0 $P_FF 2>/dev/null || break; sleep 0.2; done
kill $P_ZEN $P_TERM $P_OB $P_SITE $P_XVFB 2>/dev/null || true
echo "DONE" > /tmp/vm_done
`;
  const scriptWin = path.join(os.tmpdir(), "opensky_vm_keepalive.sh");
  fs.writeFileSync(scriptWin, keepalive.replace(/\r\n/g, "\n"), "utf8");
  const scriptWsl = scriptWin
    .replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`)
    .replace(/\\/g, "/");

  const vmProc = spawn("wsl.exe", ["-d", "Ubuntu", "--", "bash", scriptWsl], {
    stdio: "ignore",
    windowsHide: true,
  });

  let readyLine = "";
  for (let i = 0; i < 80; i++) {
    await delay(500);
    try {
      readyLine = wsl("cat /tmp/vm_ready 2>/dev/null || true", 5000);
      if (readyLine.includes("VM_READY")) break;
    } catch {}
  }
  if (!readyLine.includes("VM_READY")) {
    try {
      wsl("touch /tmp/vm_stop", 4000);
    } catch {}
    vmProc.kill();
    throw new Error("Real VM did not report ready within 40s");
  }
  console.log(readyLine);

  const cursorPos = { x: 350, y: 360 };
  try {
    await runTurn(
      "Part 1: Real Zen Browser — Play 2048",
      "Click directly inside the 2048 game board in Zen Browser on the left to focus it, then play 5 arrow-key moves (Up, Down, Left, or Right) to merge tiles and raise the score.",
      cursorPos,
      55000,
    );

    await runTurn(
      "Part 2: Click NovaQueue Docs in Zen → Write & Verify backoff.py in Real xterm",
      "First click the blue 'NovaQueue Docs' link at the bottom of the 2048 page inside Zen Browser so the documentation loads on screen. Then read the spec, use the terminal tool to write /tmp/vmwork/backoff.py implementing that exact spec, and run `python3 backoff.py` so it prints NOVA_VM_VERIFIED.",
      cursorPos,
      65000,
    );

    await delay(2000);
  } finally {
    console.log("\n2. Flushing ffmpeg x11grab cleanly...");
    try {
      wsl("touch /tmp/vm_stop", 5000);
      for (let i = 0; i < 40; i++) {
        const done = wsl("cat /tmp/vm_done 2>/dev/null || true", 4000);
        if (done.includes("DONE")) break;
        await delay(300);
      }
      const outWsl = outMp4Win
        .replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`)
        .replace(/\\/g, "/");
      const info = wsl(
        `mkdir -p "$(dirname ${shQuote(outWsl)})" && ffmpeg -nostdin -y -i ${recMp4Wsl} -c copy -movflags +faststart ${shQuote(outWsl)} >/dev/null 2>&1 && ls -lh ${shQuote(outWsl)} && ffprobe -v error -show_entries format=duration -of csv=p=0 ${shQuote(outWsl)}`,
        20000,
      );
      console.log("REAL_VM_MP4:", info);
    } catch (e) {
      console.error("Cleanup warning:", e.message);
    }
    vmProc.kill();
  }
}

main().catch((err) => {
  console.error("REAL_VM_FATAL:", err.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
