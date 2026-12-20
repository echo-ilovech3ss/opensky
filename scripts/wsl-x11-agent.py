#!/usr/bin/env python3
"""Runs inside Ubuntu WSL2: starts Xvfb :99, openbox, real /opt/zen/zen, real xterm,
local 2048/docs HTTP server, and continuous ffmpeg x11grab recording.
Serves a simple HTTP JSON control API on 127.0.0.1:9199 so Windows Node Gemini 4 Live
drives the real X11 VM with zero wsl.exe process churn!
"""
import base64
import json
import os
import signal
import subprocess
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

W, H = 1280, 720
SITE_PY = "/mnt/c/Users/Way4U/Coding-projects/opensky/scripts/real-vm-site.py"
REC_MP4 = "/var/tmp/opensky_real_vm_raw.mp4"
import sys
WAIT_REC = "--wait-rec" in sys.argv
NO_TERMINAL = "--no-terminal" in sys.argv
OUT_MP4 = "/mnt/c/Users/Way4U/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/656b8fdc-552c-4ad4-a450-3c8d57c93e64/opensky_real_wsl2_vm_fast.mp4"
SNAP_JPG = "/tmp/opensky_vm_snap.jpg"
WORK_DIR = "/tmp/vmwork"
ZEN_PROF = "/tmp/zen-demo-profile"

ENV = os.environ.copy()
ENV["DISPLAY"] = ":99"
PROCS = []
FF_PROC = None
CUR = [400, 360]

def run(cmd, timeout=12):
    return subprocess.run(cmd, env=ENV, capture_output=True, text=True, timeout=timeout)

def start_recording():
    global FF_PROC
    if FF_PROC and FF_PROC.poll() is None:
        return True
    if os.path.exists(REC_MP4):
        os.unlink(REC_MP4)
    FF_PROC = subprocess.Popen(
        ["ffmpeg", "-nostdin", "-y", "-draw_mouse", "1", "-f", "x11grab",
         "-video_size", f"{W}x{H}", "-framerate", "15", "-i", ":99",
         "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-crf", "24", REC_MP4],
        env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    time.sleep(0.35)
    return FF_PROC.poll() is None

def boot_vm():
    global FF_PROC
    for d in (WORK_DIR, ZEN_PROF):
        subprocess.run(["rm", "-rf", d])
        Path(d).mkdir(parents=True, exist_ok=True)
    for f in (REC_MP4, OUT_MP4, SNAP_JPG):
        if os.path.exists(f):
            os.unlink(f)
    Path(f"{ZEN_PROF}/user.js").write_text(
        'user_pref("zen.welcome-screen.seen", true);\n'
        'user_pref("browser.shell.checkDefaultBrowser", false);\n'
        'user_pref("datareporting.policy.firstRunURL", "");\n'
        'user_pref("browser.aboutwelcome.enabled", false);\n'
        'user_pref("browser.startup.homepage_override.mstone", "ignore");\n'
    )
    PROCS.append(subprocess.Popen(["python3", SITE_PY], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    PROCS.append(subprocess.Popen(["Xvfb", ":99", "-screen", "0", f"{W}x{H}x24", "-ac"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    for _ in range(30):
        if os.path.exists("/tmp/.X11-unix/X99"):
            break
        time.sleep(0.15)
    # Write Openbox config so Ctrl+Alt+T genuinely opens xterm side-by-side next to Zen Browser!
    ob_dir = Path.home() / ".config" / "openbox"
    ob_dir.mkdir(parents=True, exist_ok=True)
    term_sh = Path("/tmp/open_vm_term.sh")
    term_sh.write_text(
        f"#!/bin/bash\n"
        f"DISPLAY=:99 xterm -title vmwork -bg '#0c1017' -fg '#dce5f2' -fa 'DejaVu Sans Mono' -fs 9 -geometry 72x44+764+0 -e bash -lc \"cd {WORK_DIR}; echo 'OpenSky REAL WSL2 VM Terminal'; echo '-----------------------------'; exec bash\" &\n"
        f"sleep 0.45\n"
        f"for zw in $(DISPLAY=:99 xdotool search --onlyvisible --class zen 2>/dev/null); do DISPLAY=:99 wmctrl -i -r $zw -b remove,maximized_vert,maximized_horz,fullscreen; DISPLAY=:99 wmctrl -i -r $zw -e 0,0,0,760,720; done\n"
        f"for xw in $(DISPLAY=:99 xdotool search --onlyvisible --name vmwork 2>/dev/null); do DISPLAY=:99 wmctrl -i -r $xw -e 0,764,0,516,720; DISPLAY=:99 wmctrl -i -r $xw -b add,above; DISPLAY=:99 xdotool windowactivate --sync $xw; done\n"
    )
    os.chmod(term_sh, 0o755)
    (ob_dir / "rc.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<openbox_config xmlns="http://openbox.org/3.4/rc">\n'
        '  <keyboard>\n'
        '    <keybind key="C-A-t"><action name="Execute"><command>/tmp/open_vm_term.sh</command></action></keybind>\n'
        '  </keyboard>\n'
        '  <applications>\n'
        '    <application name="xterm"><position><x>764</x><y>0</y></position><layer>above</layer><focus>yes</focus></application>\n'
        '  </applications>\n'
        '</openbox_config>\n'
    )
    PROCS.append(subprocess.Popen(["openbox"], env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    time.sleep(0.5)
    try:
        subprocess.run(["xsetroot", "-solid", "#141821"], env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except FileNotFoundError:
        pass

    zen_env = ENV.copy()
    zen_env["MOZ_ENABLE_WAYLAND"] = "0"
    PROCS.append(subprocess.Popen(
        ["/opt/zen/zen", "--no-remote", "--profile", ZEN_PROF, "http://127.0.0.1:8787/2048"],
        env=zen_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    ))
    if not NO_TERMINAL:
        PROCS.append(subprocess.Popen(
            ["xterm", "-title", "vmwork", "-bg", "#0c1017", "-fg", "#dce5f2",
             "-fa", "DejaVu Sans Mono", "-fs", "9", "-geometry", "72x44+784+0",
             "-e", "bash", "-lc", f"cd {WORK_DIR}; echo 'OpenSky REAL WSL2 VM Terminal'; echo '-----------------------------'; exec bash"],
            env=ENV, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ))

    for _ in range(40):
        r = run(["xdotool", "search", "--onlyvisible", "--class", "zen"])
        if r.returncode == 0 and r.stdout.strip():
            break
        time.sleep(0.4)
    time.sleep(3.5)

    zr = run(["xdotool", "search", "--onlyvisible", "--class", "zen"])
    zen_wid = zr.stdout.strip().splitlines()[0] if zr.stdout.strip() else ""
    if zen_wid:
        run(["wmctrl", "-i", "-r", zen_wid, "-b", "remove,maximized_vert,maximized_horz"])
        run(["wmctrl", "-i", "-r", zen_wid, "-e", "0,0,0,760,720"])
        run(["xdotool", "windowmove", zen_wid, "0", "0", "windowsize", zen_wid, "760", "720"])
    xr = run(["xdotool", "search", "--onlyvisible", "--name", "vmwork"])
    xt_wid = xr.stdout.strip().splitlines()[0] if xr.stdout.strip() else ""
    if xt_wid:
        run(["wmctrl", "-i", "-r", xt_wid, "-b", "remove,maximized_vert,maximized_horz"])
        run(["wmctrl", "-i", "-r", xt_wid, "-e", "0,764,0,516,720"])
        run(["xdotool", "windowmove", xt_wid, "764", "0", "windowsize", xt_wid, "516", "720"])
        run(["wmctrl", "-i", "-r", xt_wid, "-b", "add,above"])
        run(["xdotool", "windowraise", xt_wid])
    # When starting with NO terminal, keep Zen full-width so the user sees only Zen Browser.
    zw_w = "1280" if NO_TERMINAL else "760"
    for zw in zr.stdout.strip().splitlines():
        run(["wmctrl", "-i", "-r", zw, "-b", "remove,maximized_vert,maximized_horz,fullscreen"])
        run(["wmctrl", "-i", "-r", zw, "-e", f"0,0,0,{zw_w},720"])
        run(["xdotool", "windowmove", zw, "0", "0", "windowsize", zw, zw_w, "720"])
    time.sleep(0.4)

    if not WAIT_REC:
        start_recording()
    ff_alive = FF_PROC is not None and FF_PROC.poll() is None
    print(f"VM_READY ZEN={zen_wid} XTERM={xt_wid} FF_ALIVE={ff_alive} WAIT_REC={WAIT_REC}", flush=True)

def ease(t):
    return 4*t*t*t if t < 0.5 else 1 - pow(-2*t + 2, 3) / 2

def stop_vm():
    global FF_PROC
    if FF_PROC and FF_PROC.poll() is None:
        FF_PROC.send_signal(signal.SIGINT)
        try:
            FF_PROC.wait(timeout=8)
        except Exception:
            FF_PROC.kill()
    subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-i", REC_MP4, "-c", "copy", "-movflags", "+faststart", OUT_MP4],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    dur = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", OUT_MP4]).stdout.strip()
    sz = os.path.getsize(OUT_MP4) if os.path.exists(OUT_MP4) else 0
    for p in PROCS:
        try:
            p.terminate()
        except Exception:
            pass
    return {"mp4": OUT_MP4, "duration": dur, "bytes": sz}

class Api(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def _send(self, obj):
        b = json.dumps(obj).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        req = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
        cmd = req.get("cmd")
        try:
            if cmd == "frame":
                r = run(["scrot", "-z", "-o", SNAP_JPG, "-q", "72"])
                if r.returncode != 0 or not os.path.exists(SNAP_JPG):
                    run(["ffmpeg", "-nostdin", "-y", "-f", "x11grab", "-video_size", f"{W}x{H}", "-i", ":99", "-frames:v", "1", "-q:v", "5", SNAP_JPG])
                b64 = base64.b64encode(Path(SNAP_JPG).read_bytes()).decode()
                self._send({"ok": True, "frame": "data:image/jpeg;base64," + b64})
            elif cmd in ("move", "click", "double_click"):
                tx = int(round(req["x"] * W / 1000))
                ty = int(round(req["y"] * H / 1000))
                sx, sy = CUR[0], CUR[1]
                # Single chained xdotool invocation (~10x faster than 9 subprocess spawns!)
                xdo = ["xdotool"]
                for i in range(1, 7):
                    k = ease(i / 6.0)
                    xdo += ["mousemove", str(int(sx + (tx - sx)*k)), str(int(sy + (ty - sy)*k)), "sleep", "0.014"]
                if cmd != "move":
                    btn = "3" if req.get("button") == "right" else "1"
                    if cmd == "double_click":
                        xdo += ["click", "--repeat", "2", btn]
                    else:
                        xdo += ["click", btn]
                run(xdo)
                CUR[0], CUR[1] = tx, ty
                time.sleep(0.08)
                self._send({"ok": True, "px": tx, "py": ty})
            elif cmd == "press":
                run(["xdotool", "key", req["key"]])
                time.sleep(0.1)
                self._send({"ok": True})
            elif cmd == "start_rec":
                ok = start_recording()
                self._send({"ok": ok, "ts": time.time()})
            elif cmd == "check_verified":
                fname = req.get("file", "backoff.py")
                marker = req.get("marker", "NOVA_VM_VERIFIED")
                p = Path(WORK_DIR) / fname
                ok = False
                if p.exists():
                    r = subprocess.run(["python3", str(p)], cwd=WORK_DIR, capture_output=True, text=True, timeout=5)
                    ok = r.returncode == 0 and marker in (r.stdout + r.stderr)
                self._send({"ok": True, "verified": ok, "exists": p.exists()})
            elif cmd == "active_window":
                r = run(["xdotool", "getactivewindow", "getwindowname"])
                self._send({"ok": True, "title": r.stdout.strip()})
            elif cmd == "type":
                expect = str(req.get("expectFocus", "")).lower()
                if expect:
                    aw = run(["xdotool", "getactivewindow", "getwindowname"]).stdout.strip()
                    if expect not in aw.lower():
                        self._send({"ok": False, "blocked": True, "active": aw, "err": f"Blocked typing: expected window '{expect}', focused '{aw}'"})
                        return
                delay_ms = str(int(req.get("delayMs", 8)))
                txt = str(req["text"]).replace("\r\n", "\n")
                lines = txt.split("\n")
                for i, line in enumerate(lines):
                    if line:
                        run(["xdotool", "type", "--clearmodifiers", "--delay", delay_ms, "--", line], timeout=35)
                    if i < len(lines) - 1:
                        run(["xdotool", "key", "--clearmodifiers", "Return"], timeout=10)
                        time.sleep(0.05)
                time.sleep(0.08)
                self._send({"ok": True})
            elif cmd == "terminal":
                c = req["text"]
                p = subprocess.run(["bash", "-lc", c], cwd=WORK_DIR, capture_output=True, text=True, timeout=15)
                out = (p.stdout + p.stderr).strip()
                res_txt = f"{out}\nEXIT={p.returncode}".strip()
                pts = sorted(Path("/dev/pts").glob("[0-9]*"), key=lambda x: x.stat().st_mtime, reverse=True)
                if pts:
                    try:
                        with open(pts[0], "w") as f:
                            f.write(f"\n\x1b[36m$ {c.replace(chr(10), ' ; ')[:120]}\x1b[0m\n{res_txt[:600]}\n")
                    except Exception:
                        pass
                # Keep real xterm visible in the video on the right side!
                xr = run(["xdotool", "search", "--onlyvisible", "--name", "vmwork"])
                if xr.stdout.strip():
                    wid = xr.stdout.strip().splitlines()[0]
                    run(["wmctrl", "-i", "-r", wid, "-e", "0,764,0,516,720"])
                    run(["xdotool", "windowraise", wid])
                time.sleep(0.15)
                self._send({"ok": True, "out": res_txt[:1500]})
            elif cmd == "stop":
                info = stop_vm()
                self._send({"ok": True, **info})
                # Exit cleanly shortly after responding
                def bye():
                    time.sleep(0.3)
                    os._exit(0)
                import threading
                threading.Thread(target=bye, daemon=True).start()
            else:
                self._send({"ok": False, "err": f"unknown cmd {cmd}"})
        except Exception as e:
            self._send({"ok": False, "err": str(e)})

if __name__ == "__main__":
    boot_vm()
    HTTPServer(("127.0.0.1", 9199), Api).serve_forever()
