#!/usr/bin/env python3
"""Headless Chromium VM Desktop simulator + frame recorder for live Gemini 4 Live demo.
Renders an Xfce/noVNC-style desktop with:
  - Left: Obscure Zen-style vertical-tab browser (2048 canvas w/ ZERO ARIA labels, Docs page)
  - Right: Live terminal mirror displaying every real command + output executed by Gemini 4 Live
  - Overlay: Opensky's glowing cyan AI cursor + click ripple + silent floating `say` status pill
Saves recorded frames cleanly and encodes to H.264 MP4 via ffmpeg.
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

W, H = 1280, 720
FRAME_DIR = Path(sys.argv[1])
OUT_MP4 = Path(sys.argv[2])
FRAME_DIR.mkdir(parents=True, exist_ok=True)
for old in FRAME_DIR.glob("f_*.jpg"):
    old.unlink()

VM_HTML = r"""<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: "Segoe UI", system-ui, sans-serif; }
  body { width: 1280px; height: 720px; overflow: hidden; background: #0f141c; color: #e8eef7; position: relative; }

  /* VM Top Panel (noVNC / Xfce bar) */
  #vm-bar {
    height: 28px; background: #161b24; border-bottom: 1px solid #283040;
    display: flex; align-items: center; justify-content: space-between; padding: 0 12px; font-size: 12px;
  }
  #vm-bar .left { display: flex; align-items: center; gap: 10px; }
  #vm-bar .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; }
  #vm-bar .pill { background: #232b3a; padding: 2px 8px; border-radius: 99px; color: #9db0cc; font-size: 11px; }

  /* Main split workspace */
  #desk { display: flex; height: 692px; padding: 10px; gap: 10px; background: radial-gradient(circle at 20% 20%, #1b2838 0%, #0d1219 70%); }

  /* Obscure Zen-style vertical-tab browser */
  #zen {
    flex: 0 0 740px; height: 100%; background: #181a20; border: 1px solid #2f3545; border-radius: 10px;
    display: flex; overflow: hidden; box-shadow: 0 16px 40px rgba(0,0,0,0.45);
  }
  #zen-side {
    width: 112px; background: #13151b; border-right: 1px solid #272c3a; padding: 10px 7px;
    display: flex; flex-direction: column; gap: 6px;
  }
  .zen-brand { font-size: 11px; color: #7c879d; font-weight: 700; letter-spacing: 0.08em; padding: 0 4px 6px; }
  .zen-tab {
    padding: 8px 8px; border-radius: 7px; font-size: 12px; color: #a9b4c9; background: transparent;
    border: 1px solid transparent; text-align: left; cursor: pointer; display: flex; align-items: center; gap: 6px;
  }
  .zen-tab.active { background: #262c3b; color: #fff; border-color: #3a445c; font-weight: 600; }
  .zen-url {
    font-size: 11px; color: #8c98ad; background: #101218; border-radius: 6px; padding: 5px 8px;
    margin-bottom: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  #zen-main { flex: 1; display: flex; flex-direction: column; padding: 12px; background: #1d2028; position: relative; }
  .view { display: none; height: 100%; flex-direction: column; }
  .view.active { display: flex; }

  /* 2048 game view (ZERO aria-labels — pure visual canvas!) */
  .g-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
  .g-title { font-size: 28px; font-weight: 800; color: #f4f7fc; letter-spacing: -0.02em; }
  .scores { display: flex; gap: 8px; }
  .sc-box { background: #2a3142; border-radius: 8px; padding: 5px 14px; text-align: center; min-width: 78px; }
  .sc-lbl { font-size: 10px; color: #9aa7bf; font-weight: 700; }
  .sc-val { font-size: 18px; color: #fff; font-weight: 800; }
  #boardWrap { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; }
  #c2048 { border-radius: 12px; background: #363d4f; box-shadow: 0 10px 28px rgba(0,0,0,0.4); }
  .g-hint { font-size: 12px; color: #8d99b0; }

  /* Docs view */
  .docs { overflow-y: auto; padding: 8px 12px; line-height: 1.5; font-size: 13px; color: #d6deec; }
  .docs h2 { font-size: 20px; color: #fff; margin-bottom: 6px; }
  .docs h3 { font-size: 14px; color: #7dd3fc; margin: 12px 0 4px; }
  .docs code { background: #0f131a; color: #93c5fd; padding: 1px 5px; border-radius: 4px; font-family: Consolas, monospace; font-size: 12px; }
  .docs pre { background: #0f131a; border: 1px solid #2b3345; border-radius: 8px; padding: 10px; font-family: Consolas, monospace; font-size: 11.5px; color: #cbd5e1; margin: 6px 0; white-space: pre-wrap; }
  .badge { display: inline-block; background: #0284c7; color: #fff; font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 99px; margin-bottom: 8px; }

  /* Chess view (unlabeled canvas) */
  #chessWrap { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; }
  #cChess { border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,0.45); }

  /* Right: Live VM Terminal */
  #term {
    flex: 1; height: 100%; background: #0c0f14; border: 1px solid #2c3547; border-radius: 10px;
    display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 16px 40px rgba(0,0,0,0.45);
  }
  #term-head {
    height: 30px; background: #171c26; border-bottom: 1px solid #283042;
    display: flex; align-items: center; justify-content: space-between; padding: 0 12px; font-size: 12px; color: #b7c4da;
  }
  #term-body {
    flex: 1; padding: 12px; font-family: Consolas, monospace; font-size: 11.5px; line-height: 1.45;
    color: #cfd9e8; overflow-y: auto; white-space: pre-wrap; word-break: break-word;
  }
  .t-cmd { color: #38bdf8; font-weight: 700; }
  .t-ok { color: #4ade80; }
  .t-err { color: #f87171; }
  .t-dim { color: #7c8aa2; }

  /* Exact Skydive floating top pill + orb + crisp white status card + yellow alert + bottom-left caption */
  #sky-orb {
    position: fixed; left: 50%; top: 36px; transform: translateX(-50%);
    display: flex; align-items: center; gap: 10px; padding: 6px 14px 6px 8px;
    border-radius: 999px; background: rgba(15, 23, 42, 0.9);
    border: 1px solid rgba(96, 165, 250, 0.45); color: #f8fafc;
    font-size: 12.5px; font-weight: 600; z-index: 9991;
    box-shadow: 0 8px 28px rgba(37, 99, 235, 0.45), 0 0 0 1px rgba(255,255,255,0.06);
  }
  #sky-orb .orb {
    width: 22px; height: 22px; border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #93c5fd 0%, #3b82f6 45%, #1d4ed8 100%);
    box-shadow: 0 0 14px rgba(59, 130, 246, 0.9);
  }
  #sky-pill {
    position: fixed; left: 50%; top: 76px; transform: translateX(-50%);
    background: #f8fafc; border: 1px solid rgba(15, 23, 42, 0.12); color: #0f172a;
    padding: 9px 16px; border-radius: 14px; font-size: 12.5px; font-weight: 500;
    display: none; align-items: center; gap: 8px; z-index: 9990;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42); max-width: 660px; line-height: 1.35;
  }
  #sky-caption {
    position: fixed; left: 16px; bottom: 16px;
    background: rgba(14, 16, 20, 0.93); border: 1px solid rgba(255,255,255,0.1);
    color: #f8fafc; padding: 8px 14px; border-radius: 10px; font-size: 12px; font-weight: 500;
    box-shadow: 0 10px 26px rgba(0,0,0,0.5); z-index: 9985; max-width: 560px;
  }
  #ai-cur {
    position: fixed; left: 0; top: 0; width: 26px; height: 26px; pointer-events: none; z-index: 9999;
    transform: translate3d(640px, 360px, 0); opacity: 0.96;
    filter: drop-shadow(0 0 10px rgba(34, 197, 94, 0.85));
  }
  #ai-cur .tag {
    position: absolute; left: 18px; top: 18px; background: rgba(15, 23, 42, 0.9); color: #fff;
    border: 1px solid rgba(56, 189, 248, 0.6); font-size: 10px; font-weight: 700; padding: 1px 7px; border-radius: 99px; white-space: nowrap;
  }
  #ai-ripple {
    position: fixed; width: 32px; height: 32px; border-radius: 50%; border: 3px solid #22c55e;
    box-shadow: 0 0 12px rgba(34,197,94,0.8); pointer-events: none; z-index: 9998; opacity: 0; transform: translate(-50%, -50%) scale(0.4);
  }
  #step-banner { display: none; }
</style>
</head>
<body>
  <div id="vm-bar">
    <div class="left">
      <span class="dot"></span>
      <strong>opensky-vm-win11 (1280×720)</strong>
      <span class="pill">Gemini 4 Live · Full Access ON</span>
      <span class="pill">Virtual AI Cursor</span>
    </div>
    <div id="vm-clock" class="pill">DEMO · LIVE API</div>
  </div>
  <div id="desk">
    <div id="zen">
      <div id="zen-side">
        <div class="zen-brand">ZEN</div>
        <div class="zen-tab active" data-view="game" onclick="switchTab('game')">◩ 2048</div>
        <div class="zen-tab" data-view="docs" onclick="switchTab('docs')">▤ API Docs</div>
        <div class="zen-tab" data-view="chess" onclick="switchTab('chess')">♞ Chess</div>
      </div>
      <div id="zen-main">
        <div class="zen-url" id="zen-url">https://play.local/2048</div>

        <div class="view active" id="view-game">
          <div class="g-head">
            <div class="g-title">2048</div>
            <div class="scores">
              <div class="sc-box"><div class="sc-lbl">SCORE</div><div class="sc-val" id="g-score">0</div></div>
              <div class="sc-box"><div class="sc-lbl">MOVES</div><div class="sc-val" id="g-moves">0</div></div>
              <div class="sc-box"><div class="sc-lbl">MAX</div><div class="sc-val" id="g-max">4</div></div>
            </div>
          </div>
          <div id="boardWrap">
            <canvas id="c2048" width="440" height="440"></canvas>
            <div class="g-hint">Unlabeled canvas — use arrow keys (up / down / left / right) to merge matching tiles</div>
          </div>
        </div>

        <div class="view" id="view-docs">
          <div class="docs">
            <span class="badge">INTERNAL SDK SPEC v2</span>
            <h2>NovaQueue Worker Spec</h2>
            <p>Implement a standalone Node.js helper <code>backoff.js</code> that exports <code>computeBackoffMs(attempt, baseMs)</code> and prints the self-test result when run directly.</p>
            <h3>1. Required Formula</h3>
            <pre>computeBackoffMs(attempt, baseMs = 250)
  - For attempt &lt; 0, throw RangeError("attempt must be >= 0")
  - Exponential backoff: baseMs * (2 ** attempt)
  - Cap maximum delay at 8000 ms (Math.min(8000, ...))</pre>
            <h3>2. Required Header Constant</h3>
            <p>Export constant <code>AUTH_HEADER = "X-Nova-Key-V2"</code>.</p>
            <h3>3. Required CLI Self-Test Output</h3>
            <p>When executed with <code>node backoff.js</code>, verify:</p>
            <pre>computeBackoffMs(0, 250) === 250
computeBackoffMs(2, 250) === 1000
computeBackoffMs(8, 250) === 8000
AUTH_HEADER === "X-Nova-Key-V2"
Print: NOVA_SPEC_VERIFIED</pre>
          </div>
        </div>

        <div class="view" id="view-chess">
          <div class="g-head">
            <div class="g-title">Chess · Mate-in-1</div>
            <div class="scores">
              <div class="sc-box"><div class="sc-lbl">TURN</div><div class="sc-val">White</div></div>
            </div>
          </div>
          <div id="chessWrap">
            <canvas id="cChess" width="400" height="400"></canvas>
            <div class="g-hint">Unlabeled board (a1 bottom-left, h8 top-right) — White to move</div>
          </div>
        </div>
      </div>
    </div>

    <div id="term">
      <div id="term-head">
        <span>Terminal — powershell (VM)</span>
        <span style="color:#4ade80">● Ready</span>
      </div>
      <div id="term-body"><span class="t-dim">OpenSky VM Terminal attached (Full Access Override: ON)
Every command is audit-logged.
</span>
</div>
    </div>
  </div>

  <div id="sky-orb"><span class="orb"></span><span id="sky-orb-title">Opensky · Live</span></div>
  <div id="sky-pill"><span id="sky-pill-text"></span></div>
  <div id="sky-caption">Initializing VM…</div>
  <div id="ai-ripple"></div>
  <div id="ai-cur">
    <svg viewBox="0 0 28 28" width="28" height="28">
      <circle cx="14" cy="14" r="7" fill="rgba(34,197,94,0.35)" stroke="#22c55e" stroke-width="2"/>
      <circle cx="14" cy="14" r="3" fill="#22c55e"/>
    </svg>
    <span class="tag">Opensky</span>
  </div>
  <div id="step-banner">Initializing VM…</div>

<script>
  // ---- Zen Tab Switcher ----
  const urls = {
    game: "https://play.local/2048",
    docs: "https://docs.local/novaqueue-v2",
    chess: "https://play.local/chess-mate1",
  };
  window.activeView = "game";
  window.switchTab = function(v) {
    window.activeView = v;
    document.querySelectorAll(".zen-tab").forEach(el => el.classList.toggle("active", el.dataset.view === v));
    document.querySelectorAll(".view").forEach(el => el.classList.remove("active"));
    document.getElementById("view-" + v).classList.add("active");
    document.getElementById("zen-url").textContent = urls[v];
  };

  // ---- Real 2048 Engine (pure Canvas, zero ARIA labels!) ----
  let grid = [
    [2, 2, 0, 4],
    [4, 0, 4, 2],
    [0, 8, 8, 0],
    [2, 0, 2, 0],
  ];
  let score = 0;
  let moves = 0;
  const COLORS = {
    0: ["#282e3c", "#64748b"],
    2: ["#eee4da", "#1e293b"],
    4: ["#ede0c8", "#1e293b"],
    8: ["#f2b179", "#fff"],
    16: ["#f59563", "#fff"],
    32: ["#f67c5f", "#fff"],
    64: ["#f65e3b", "#fff"],
    128: ["#edcf72", "#1e293b"],
    256: ["#edcc61", "#1e293b"],
  };
  function draw2048() {
    const c = document.getElementById("c2048");
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#3b4254";
    ctx.fillRect(0, 0, 440, 440);
    let mx = 0;
    for (let r = 0; r < 4; r++) {
      for (let col = 0; col < 4; col++) {
        const v = grid[r][col];
        if (v > mx) mx = v;
        const [bg, fg] = COLORS[v] || ["#3c3a32", "#fff"];
        const x = 12 + col * 107;
        const y = 12 + r * 107;
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.roundRect(x, y, 95, 95, 10);
        ctx.fill();
        if (v) {
          ctx.fillStyle = fg;
          ctx.font = `800 ${v >= 128 ? 30 : 36}px "Segoe UI", sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(v), x + 47.5, y + 49);
        }
      }
    }
    document.getElementById("g-score").textContent = score;
    document.getElementById("g-moves").textContent = moves;
    document.getElementById("g-max").textContent = mx;
  }
  function slideRow(row) {
    let arr = row.filter(v => v !== 0);
    let gained = 0;
    for (let i = 0; i < arr.length - 1; i++) {
      if (arr[i] === arr[i + 1]) {
        arr[i] *= 2;
        gained += arr[i];
        arr.splice(i + 1, 1);
      }
    }
    while (arr.length < 4) arr.push(0);
    return [arr, gained];
  }
  function spawnTile() {
    const empties = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (grid[r][c] === 0) empties.push([r, c]);
    if (!empties.length) return;
    const [r, c] = empties[(moves * 7 + score) % empties.length];
    grid[r][c] = (moves % 3 === 0) ? 4 : 2;
  }
  window.game2048State = () => ({ grid: grid.map(r => [...r]), score, moves, max: Math.max(...grid.flat()) });
  window.move2048 = function(dir) {
    const before = JSON.stringify(grid);
    let gainedTotal = 0;
    if (dir === "left") {
      for (let r = 0; r < 4; r++) {
        const [nr, g] = slideRow(grid[r]); grid[r] = nr; gainedTotal += g;
      }
    } else if (dir === "right") {
      for (let r = 0; r < 4; r++) {
        const [nr, g] = slideRow([...grid[r]].reverse()); grid[r] = nr.reverse(); gainedTotal += g;
      }
    } else if (dir === "up") {
      for (let c = 0; c < 4; c++) {
        const col = [grid[0][c], grid[1][c], grid[2][c], grid[3][c]];
        const [nc, g] = slideRow(col);
        for (let r = 0; r < 4; r++) grid[r][c] = nc[r];
        gainedTotal += g;
      }
    } else if (dir === "down") {
      for (let c = 0; c < 4; c++) {
        const col = [grid[3][c], grid[2][c], grid[1][c], grid[0][c]];
        const [nc, g] = slideRow(col);
        for (let r = 0; r < 4; r++) grid[3 - r][c] = nc[r];
        gainedTotal += g;
      }
    }
    const changed = JSON.stringify(grid) !== before;
    if (changed) {
      score += gainedTotal;
      moves++;
      spawnTile();
      draw2048();
    }
    return { changed, score, moves, max: Math.max(...grid.flat()), gained: gainedTotal };
  };
  draw2048();

  // ---- Chess Canvas (Back-rank mate-in-1: Ra8#) ----
  function drawChess() {
    const c = document.getElementById("cChess");
    const ctx = c.getContext("2d");
    const sq = 50;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        ctx.fillStyle = (r + f) % 2 === 0 ? "#cbd5e1" : "#475569";
        ctx.fillRect(f * sq, r * sq, sq, sq);
      }
    }
    const pieces = [
      [0, 6, "♚"], [1, 5, "♟"], [1, 6, "♟"], [1, 7, "♟"],
      [7, 0, "♖"], [7, 6, "♔"], [6, 6, "♙"], [6, 7, "♙"]
    ];
    ctx.font = '34px "Segoe UI Symbol", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [r, f, ch] of pieces) {
      ctx.fillStyle = ["♔","♖","♙"].includes(ch) ? "#ffffff" : "#0f172a";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1.5;
      ctx.fillText(ch, f * sq + 25, r * sq + 27);
    }
  }
  drawChess();

  // ---- Terminal helper ----
  window.termAppend = function(cls, txt) {
    const b = document.getElementById("term-body");
    const span = document.createElement("span");
    span.className = cls || "";
    span.textContent = txt + "\n";
    b.appendChild(span);
    b.scrollTop = b.scrollHeight;
  };
  window.setPill = function(txt) {
    const p = document.getElementById("sky-pill");
    if (!txt) { p.style.display = "none"; return; }
    document.getElementById("sky-pill-text").textContent = txt;
    p.style.display = "flex";
  };
  window.setBanner = function(txt) {
    document.getElementById("step-banner").textContent = txt;
    const cap = document.getElementById("sky-caption");
    if (cap) cap.textContent = txt;
    const orb = document.getElementById("sky-orb-title");
    if (orb) orb.textContent = txt.split("·").slice(-1)[0].trim().slice(0, 34);
  };
  window.setCursor = function(x, y, click) {
    const cur = document.getElementById("ai-cur");
    cur.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (click) {
      const rp = document.getElementById("ai-ripple");
      rp.style.left = x + "px";
      rp.style.top = y + "px";
      rp.style.opacity = "0.95";
      rp.style.transform = "translate(-50%,-50%) scale(1.1)";
      setTimeout(() => { rp.style.opacity = "0"; }, 180);
    }
  };
</script>
</body>
</html>
"""

def main():
    frame_idx = 0
    def snap(page, dup=1):
        nonlocal frame_idx
        jpg = page.screenshot(type="jpeg", quality=86)
        for _ in range(dup):
            frame_idx += 1
            (FRAME_DIR / f"f_{frame_idx:05d}.jpg").write_bytes(jpg)
        return jpg

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": W, "height": H})
        page.set_content(VM_HTML, wait_until="load")
        snap(page, dup=6)
        sys.stdout.write(json.dumps({"ready": True}) + "\n")
        sys.stdout.flush()

        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req = json.loads(line)
            cmd = req.get("cmd")
            try:
                if cmd == "frame":
                    jpg = snap(page, dup=1)
                    resp = {
                        "ok": True,
                        "frame": "data:image/jpeg;base64," + base64.b64encode(jpg).decode(),
                        "game": page.evaluate("() => window.game2048State()"),
                        "view": page.evaluate("() => window.activeView"),
                    }
                elif cmd == "snap":
                    snap(page, dup=req.get("dup", 4))
                    resp = {"ok": True}
                elif cmd == "banner":
                    page.evaluate("(t) => window.setBanner(t)", req["text"])
                    snap(page, dup=3)
                    resp = {"ok": True}
                elif cmd == "pill":
                    page.evaluate("(t) => window.setPill(t)", req.get("text", ""))
                    snap(page, dup=6)
                    resp = {"ok": True}
                elif cmd == "term":
                    page.evaluate("([c, t]) => window.termAppend(c, t)", [req.get("cls", ""), req["text"]])
                    snap(page, dup=4)
                    resp = {"ok": True}
                elif cmd == "moveCursor":
                    tx = req["x"] * W / 1000.0
                    ty = req["y"] * H / 1000.0
                    steps = req.get("steps", 8)
                    cur = page.evaluate("() => { const m = /translate3d\\(([-\\d.]+)px,\\s*([-\\d.]+)px/.exec(document.getElementById('ai-cur').style.transform||''); return m ? [+m[1], +m[2]] : [640,360]; }")
                    for i in range(1, steps + 1):
                        t = i / steps
                        e = 4*t*t*t if t < 0.5 else 1 - pow(-2*t + 2, 3) / 2
                        nx = cur[0] + (tx - cur[0]) * e
                        ny = cur[1] + (ty - cur[1]) * e
                        page.evaluate("([x,y]) => window.setCursor(x,y,false)", [nx, ny])
                        snap(page, dup=1)
                    resp = {"ok": True}
                elif cmd == "click":
                    px = req["x"] * W / 1000.0
                    py = req["y"] * H / 1000.0
                    page.evaluate("([x,y]) => window.setCursor(x,y,true)", [px, py])
                    snap(page, dup=3)
                    hit = page.evaluate("""([x, y]) => {
                      const el = document.elementFromPoint(x, y);
                      if (!el) return null;
                      return { tag: el.tagName.toLowerCase(), text: (el.innerText || el.id || '').trim().slice(0, 40) };
                    }""", [px, py])
                    page.mouse.click(px, py)
                    snap(page, dup=5)
                    resp = {"ok": True, "hit": hit, "view": page.evaluate("() => window.activeView")}
                elif cmd == "press":
                    k = req["key"].lower().strip()
                    moved = None
                    if k in ("up", "down", "left", "right", "arrowup", "arrowdown", "arrowleft", "arrowright"):
                        d = k.replace("arrow", "")
                        moved = page.evaluate("(d) => window.move2048(d)", d)
                        snap(page, dup=7)
                    resp = {"ok": True, "moved": moved}
                elif cmd == "switchTab":
                    page.evaluate("(v) => window.switchTab(v)", req["view"])
                    snap(page, dup=6)
                    resp = {"ok": True}
                elif cmd == "encode":
                    snap(page, dup=8)
                    OUT_MP4.parent.mkdir(parents=True, exist_ok=True)
                    subprocess.run([
                        "ffmpeg", "-nostdin", "-y",
                        "-framerate", "10",
                        "-i", str(FRAME_DIR / "f_%05d.jpg"),
                        "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-movflags", "+faststart",
                        "-crf", "23",
                        str(OUT_MP4),
                    ], check=True)
                    resp = {"ok": True, "frames": frame_idx, "mp4": str(OUT_MP4)}
                elif cmd == "quit":
                    break
                else:
                    resp = {"ok": False, "err": "unknown cmd"}
            except Exception as e:
                resp = {"ok": False, "err": str(e)}
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
        browser.close()

if __name__ == "__main__":
    main()
