#!/usr/bin/env node
// Real headless Chromium (Playwright) click-accuracy & persistent-memory live benchmark.
// Renders ACTUAL HTML/CSS desktop apps at 1280x720 (display OFF), draws Set-of-Marks tags
// onto exact screenshot pixels, fires REAL Chromium mouse/keyboard input events, verifies
// EXACT clicked element via document.elementFromPoint(x, y) + DOM events, and runs
// REAL gemini-4-live across:
//   - Persistent memory across 4 FULL simulated restarts (remember -> restart -> recall -> update/forget -> restart)
//   - 6 brutal real-DOM clicking scenarios (chat w/ 12 decoys, browser tab vs bookmark,
//     tiny 26x26 icon toolbar, overlapping modal, off-screen scroll + checkbox,
//     data table with identical row buttons).
//
// Usage: node scripts/click-bench-playwright.js --key-file <path> [--model gemini-4-live]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const { Gemini } = require("../app/gemini");
const { MemoryStore } = require("../app/memory");
const {
  resolveTarget,
  resolveTargetByText,
  formatUiContext,
  formatHitNote,
} = require("../app/desktop");

const args = process.argv.slice(2);
const argVal = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const keyFile = argVal("--key-file");
const model = argVal("--model") || "gemini-4-live";
const key = (
  keyFile ? fs.readFileSync(keyFile, "utf8") : process.env.GEMINI_API_KEY || ""
).trim();
if (!key) {
  console.error("Missing API key. Pass --key-file <path> or GEMINI_API_KEY.");
  process.exit(1);
}

const PAGES = {
  chat: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{display:flex;height:720px;background:#16181e;color:#e6eaf2;overflow:hidden}
    aside{width:250px;background:#1c1f28;padding:12px;display:flex;flex-direction:column;gap:6px;border-right:1px solid #2c3140}
    .thread{padding:9px 10px;border-radius:7px;background:#242834;color:#cfd6e4;border:none;text-align:left;font-size:12px;cursor:pointer}
    main{flex:1;display:flex;flex-direction:column;padding:18px;gap:14px}
    header{display:flex;gap:8px;align-items:center}
    select,button.hdr{background:#282d3c;color:#e6eaf2;border:1px solid #3a4154;border-radius:6px;padding:6px 10px;font-size:12px}
    .msgs{flex:1;background:#1e222d;border-radius:10px;padding:16px;font-size:14px}
    .composer{display:flex;gap:10px;align-items:center}
    textarea{flex:1;height:54px;border-radius:9px;border:2px solid #4c78ff;background:#252a38;color:#fff;padding:12px;font-size:14px;resize:none}
    #submitBtn{height:54px;padding:0 22px;border-radius:9px;background:#2563eb;color:#fff;border:none;font-size:14px;font-weight:600;cursor:pointer}
  </style></head><body>
    <aside>
      <div style="font-size:11px;color:#8c95a8;margin-bottom:4px">THREADS</div>
      ${[
        "Everything I Hate About T3",
        "Make OpenSky public",
        "Fix auth sync",
        "Rocket League config",
        "Neon quota check",
        "Deploy preview",
        "Refactor overlay",
        "Audio latency debug",
        "Windows UIA port",
        "Update README",
        "Check PR 19",
        "Memory persistence",
      ]
        .map(
          (t, i) =>
            `<button class="thread" id="th-${i}" onclick="window.__events.push('thread:${i}')">${t}</button>`,
        )
        .join("")}
    </aside>
    <main>
      <header>
        <strong style="font-size:17px">OpenSky Setup</strong>
        <select aria-label="Model picker" onchange="window.__events.push('model')"><option>gemini-4-live</option><option>gemini-3.8-live</option></select>
        <button class="hdr" onclick="window.__events.push('compact')">Compact Mode</button>
        <button class="hdr" onclick="window.__events.push('share')">Share</button>
      </header>
      <div class="msgs" id="msgs">Assistant: Ready for your command.</div>
      <div class="composer">
        <textarea id="msgBox" aria-label="Message box" placeholder="Type a message..."></textarea>
        <button id="submitBtn" onclick="window.__events.push('submit:' + document.getElementById('msgBox').value);document.getElementById('msgs').textContent='Sent: '+document.getElementById('msgBox').value">Submit</button>
      </div>
    </main>
    <script>window.__events=[];</script>
  </body></html>`,

  browser: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{height:720px;background:#12141a;color:#eef1f6;overflow:hidden}
    .tabs{display:flex;gap:6px;background:#1f222b;padding:6px 10px;height:38px;align-items:center}
    .tab{padding:5px 14px;border-radius:7px;background:#2a2e3a;color:#cbd2df;border:none;font-size:12px;cursor:pointer}
    .tab.active{background:#3c4254;color:#fff;font-weight:600}
    .addr{display:flex;gap:8px;padding:6px 12px;background:#262a36;height:40px;align-items:center}
    .addr input{flex:1;height:28px;border-radius:14px;background:#14171f;border:1px solid #3f4659;color:#e8ecf4;padding:0 14px;font-size:12px}
    .bms{display:flex;gap:8px;padding:4px 12px;background:#1e212b;height:30px;align-items:center;border-bottom:1px solid #2c3140}
    .bm{padding:2px 10px;border-radius:4px;background:#2f3444;color:#cfd6e4;border:none;font-size:11px;cursor:pointer}
    .page{padding:24px;display:flex;flex-direction:column;gap:20px}
    .yt-bar{display:flex;gap:8px;max-width:600px;margin:10px auto}
    #ytSearch{flex:1;height:40px;border-radius:20px;background:#1b1f29;border:2px solid #525b73;color:#fff;padding:0 16px;font-size:14px}
    #ytBtn{height:40px;padding:0 20px;border-radius:20px;background:#ef4444;color:#fff;border:none;font-weight:600;cursor:pointer}
  </style></head><body>
    <div class="tabs">
      ${["Docs", "GitHub", "YouTube", "AWS", "Modal", "Mail"]
        .map(
          (t, i) =>
            `<button role="tab" class="tab${i === 0 ? " active" : ""}" id="tab-${t.toLowerCase()}" onclick="window.__events.push('tab:${t}');document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));this.classList.add('active');document.getElementById('pageTitle').textContent='${t}';">${t}</button>`,
        )
        .join("")}
      <button class="tab" id="newTab" aria-label="New Tab" onclick="window.__events.push('newTab')">+</button>
    </div>
    <div class="addr">
      <input id="addrBar" aria-label="Address bar" value="https://docs.example.com" />
    </div>
    <div class="bms">
      ${["Claude", "Google Translate", "YouTube", "AWS Console", "Modal Docs"]
        .map(
          (b) =>
            `<button class="bm" id="bm-${b.toLowerCase().replace(/\s+/g, "-")}" onclick="window.__events.push('BOOKMARK_WRONG:${b}')">${b}</button>`,
        )
        .join("")}
    </div>
    <div class="page">
      <h2 id="pageTitle">Docs</h2>
      <div class="yt-bar">
        <input id="ytSearch" aria-label="YouTube search" placeholder="Search YouTube videos..." />
        <button id="ytBtn" onclick="window.__events.push('ytSearch:' + document.getElementById('ytSearch').value)">Search</button>
      </div>
    </div>
    <script>window.__events=[];</script>
  </body></html>`,

  tinyIcons: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{height:720px;background:#101218;color:#e6eaf2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px}
    .bar{display:flex;gap:10px;padding:12px 18px;background:#1e222e;border-radius:12px;border:1px solid #32384a}
    button.ico{width:26px;height:26px;padding:0;border-radius:6px;background:#2a3040;border:1px solid #444d66;color:#e6eaf2;display:flex;align-items:center;justify-content:center;cursor:pointer}
    button.ico svg{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:2}
  </style></head><body>
    <h3>Editor Toolbar</h3>
    <div class="bar">
      <button class="ico" id="undo" aria-label="Undo" onclick="window.__events.push('icon:undo')"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a5 5 0 0 1 5 5v4"/></svg></button>
      <button class="ico" id="redo" aria-label="Redo" onclick="window.__events.push('icon:redo')"><svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a5 5 0 0 0-5 5v4"/></svg></button>
      <button class="ico" id="zoom" aria-label="Zoom" onclick="window.__events.push('icon:zoom')"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg></button>
      <button class="ico" id="crop" aria-label="Crop" onclick="window.__events.push('icon:crop')"><svg viewBox="0 0 24 24"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg></button>
      <button class="ico" id="pen" aria-label="Brush" onclick="window.__events.push('icon:brush')"><svg viewBox="0 0 24 24"><path d="M12 19l7-7 3 3-7 7-3-3z"/></svg></button>
      <button class="ico" id="export" aria-label="Export" onclick="window.__events.push('icon:export')"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg></button>
      <button class="ico" id="gear" aria-label="Settings" onclick="window.__events.push('icon:settings')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" stroke-dasharray="2 3"/></svg></button>
      <button class="ico" id="trash" aria-label="Delete" onclick="window.__events.push('icon:delete')"><svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/></svg></button>
    </div>
    <script>window.__events=[];</script>
  </body></html>`,

  modal: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{height:720px;background:#161922;color:#eef1f6;position:relative;overflow:hidden}
    .bg{padding:40px}
    .bgBtn{padding:12px 24px;background:#334155;color:#cbd5e1;border:none;border-radius:8px;font-size:15px}
    .backdrop{position:fixed;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center}
    .dialog{background:#232836;border:1px solid #475569;border-radius:14px;padding:28px;width:440px;display:flex;flex-direction:column;gap:18px}
    .row{display:flex;gap:12px;justify-content:flex-end}
    button.dlg{padding:10px 22px;border-radius:8px;border:none;font-weight:600;font-size:14px;cursor:pointer}
    #dlgCancel{background:#475569;color:#fff}
    #dlgConfirm{background:#dc2626;color:#fff}
  </style></head><body>
    <div class="bg">
      <h2>Project Settings</h2>
      <p style="margin:12px 0">Background page behind modal</p>
      <button class="bgBtn" id="bgSave" onclick="window.__events.push('BG_WRONG_SAVE')">Save</button>
    </div>
    <div class="backdrop">
      <div class="dialog" role="dialog" aria-label="Confirm Action">
        <h3>Delete cached artifacts?</h3>
        <p style="color:#cbd5e1;font-size:14px">This will remove 2.4 GB of local build caches.</p>
        <div class="row">
          <button class="dlg" id="dlgCancel" onclick="window.__events.push('MODAL_CANCEL')">Cancel</button>
          <button class="dlg" id="dlgConfirm" onclick="window.__events.push('MODAL_CONFIRM')">Confirm</button>
        </div>
      </div>
    </div>
    <script>window.__events=[];</script>
  </body></html>`,

  scrollList: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{height:720px;background:#14171f;color:#eef1f6;padding:24px;overflow-y:auto}
    h2{margin-bottom:16px}
    .item{display:flex;justify-content:space-between;align-items:center;padding:16px 20px;margin-bottom:10px;background:#1e2330;border-radius:10px;border:1px solid #2f3649}
    input[type=checkbox]{width:22px;height:22px;cursor:pointer}
  </style></head><body>
    <h2>Preferences</h2>
    ${Array.from({ length: 24 }, (_, i) => {
      const label = i === 18 ? "Auto-reconnect" : `Setting option ${i + 1}`;
      const id = i === 18 ? "autoReconnect" : `opt-${i}`;
      return `<div class="item"><label for="${id}">${label}</label><input type="checkbox" id="${id}" aria-label="${label}" onchange="window.__events.push('toggle:${label}:' + this.checked)" /></div>`;
    }).join("")}
    <script>window.__events=[];</script>
  </body></html>`,

  tableRows: `<!doctype html><html><head><style>
    *{box-sizing:border-box;font-family:"Segoe UI",sans-serif;margin:0;padding:0}
    body{height:720px;background:#14171f;color:#eef1f6;padding:36px}
    h2{margin-bottom:18px}
    table{width:100%;border-collapse:collapse;background:#1e2330;border-radius:10px;overflow:hidden}
    th,td{padding:14px 18px;text-align:left;border-bottom:1px solid #2d3447}
    th{background:#252b3b;color:#94a3b8;font-size:12px;text-transform:uppercase}
    button.act{padding:6px 14px;border-radius:6px;border:none;color:#fff;font-size:12px;font-weight:600;margin-right:8px;cursor:pointer}
    button.edit{background:#2563eb}
    button.del{background:#dc2626}
  </style></head><body>
    <h2>Deployments</h2>
    <table>
      <thead><tr><th>Service</th><th>Region</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        ${["alpha", "beta", "gamma", "delta", "epsilon", "zeta"]
          .map(
            (name) =>
              `<tr><td><strong>${name}</strong></td><td>us-east-1</td><td>Healthy</td><td><button class="act edit" id="edit-${name}" onclick="window.__events.push('edit:${name}')">Edit</button><button class="act del" id="del-${name}" onclick="window.__events.push('del:${name}')">Delete</button></td></tr>`,
          )
          .join("")}
      </tbody>
    </table>
    <script>window.__events=[];</script>
  </body></html>`,
};

class DomBridge {
  constructor() {
    this.proc = spawn("python", [path.join(__dirname, "dom-runner.py")], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.queue = [];
    this.rl.on("line", (line) => {
      const waiter = this.queue.shift();
      if (waiter) waiter(JSON.parse(line));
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

async function runMemoryRestartBenchmark() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-mem-live-"));
  const memFile = path.join(dir, "memory.json");
  const realFrame =
    "data:image/jpeg;base64," +
    fs
      .readFileSync(path.join(__dirname, "..", "test", "fixtures", "blue.jpg"))
      .toString("base64");

  const askSession = async (mem, prompt) => {
    let resolve;
    const p = new Promise((r) => (resolve = r));
    const client = new Gemini(key, {
      provider: "gemini",
      model,
      memory: mem,
      preferences: "Be concise.",
      context: async () => "",
      getHistory: () => mem.context(),
      recordHistory: () => {},
      clearOverlay: () => {},
      log: () => {},
      speak: () => {},
      stopAudio: () => {},
      arm: () => {},
      cancel: () => {},
      status: () => {},
      preview: () => {},
      frame: async () => realFrame,
      act: async () => "ok",
      done: (msg) => resolve({ ok: true, msg }),
      error: (err) => resolve({ ok: false, err }),
    });
    try {
      await client.ask(prompt);
      return await Promise.race([
        p,
        delay(25000).then(() => ({ ok: false, err: "timed out" })),
      ]);
    } finally {
      client.close();
    }
  };

  try {
    // Session 1: save 3 facts with stable keys
    const mem1 = new MemoryStore(memFile);
    await askSession(
      mem1,
      "Please remember three facts using memory tool: (1) key default_browser: I use Zen Browser. (2) key project_dir: My main repo is C:\\Code\\opensky. (3) key secret_codeword: CobaltFalcon42.",
    );

    // Session 2: FULL simulated restart
    const mem2 = new MemoryStore(memFile);
    const recall = await askSession(
      mem2,
      "What is my default browser, my main repo path, and my secret codeword? Reply with all three.",
    );
    const txt = recall.msg || "";
    const gotAll =
      /zen/i.test(txt) &&
      /opensky/i.test(txt) &&
      /cobaltfalcon42/i.test(txt.replace(/\s+/g, ""));

    // Session 3: update default_browser key + forget secret_codeword
    const mem3 = new MemoryStore(memFile);
    await askSession(
      mem3,
      "Update my default_browser preference to Firefox, and forget my secret_codeword.",
    );

    // Session 4: FULL simulated restart
    const mem4 = new MemoryStore(memFile);
    const ctx4 = mem4.context();
    const updatedOk = /firefox/i.test(ctx4) && !/cobaltfalcon42/i.test(ctx4);
    const pass = gotAll && updatedOk;
    console.log(
      `${pass ? "PASS" : "FAIL"} [mem-restart] Persistent memory across 4 full restarts\n  recall: ${txt.replace(/\s+/g, " ").slice(0, 160)}\n  ctxAfterUpdate: ${ctx4.replace(/\s+/g, " ").slice(0, 220)}\n  reason: gotAll=${gotAll} updatedOk=${updatedOk}`,
    );
    return { id: "mem-restart", pass };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runClickCase(bridge, { id, name, page, prompt, check }) {
  const t0 = Date.now();
  await bridge.call({ cmd: "load", html: PAGES[page] });
  let lastTree = (await bridge.call({ cmd: "tree" })).tree;
  let lastZoom = null;
  const actionLog = [];
  const replies = [];
  let doneResolve;
  const donePromise = new Promise((r) => (doneResolve = r));

  const client = new Gemini(key, {
    provider: "gemini",
    model,
    fullAccess: false,
    preferences: "Be concise.",
    context: async () => {
      const r = await bridge.call({ cmd: "tree" });
      lastTree = r.tree;
      return formatUiContext(lastTree, []);
    },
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
      lastTree = r.tree;
      return r.frame;
    },
    takeZoomImage: () => {
      const z = lastZoom;
      lastZoom = null;
      return z;
    },
    done: (msg) => {
      replies.push(msg);
      doneResolve({ ok: true, msg });
    },
    error: (err) => doneResolve({ ok: false, err }),
    act: async (steps) => {
      const notes = [];
      for (const s of steps) {
        if (s.action === "scroll") {
          await bridge.call({ cmd: "scroll", dy: s.dy || 400 });
          notes.push(`scrolled ${s.dy}`);
          actionLog.push(`scroll(${s.dy})`);
        } else if (s.action === "type") {
          await bridge.call({ cmd: "type", text: s.text });
          notes.push(`typed "${s.text}"`);
          actionLog.push(`type(${s.text})`);
        } else if (s.action === "press") {
          await bridge.call({ cmd: "press", key: s.text });
          notes.push(`pressed ${s.text}`);
          actionLog.push(`press(${s.text})`);
        } else if (s.action === "zoom_inspect") {
          const z = await bridge.call({
            cmd: "zoom",
            x: s.x,
            y: s.y,
            w: s.w,
            h: s.h,
          });
          lastZoom = z.image || null;
          notes.push(`Zoomed ${s.x},${s.y},${s.w}x${s.h}`);
          actionLog.push(`zoom(${s.x},${s.y})`);
        } else if (s.action === "click") {
          let tx = s.x;
          let ty = s.y;
          if (s.match) {
            const m = resolveTargetByText(lastTree, s.match);
            if (m) {
              tx = m.x;
              ty = m.y;
            }
          } else if (s.target != null) {
            const m = resolveTarget(lastTree, s.target);
            if (m) {
              tx = m.x;
              ty = m.y;
            }
          }
          if (tx == null || ty == null) {
            notes.push("Could not resolve target");
            continue;
          }
          const r = await bridge.call({ cmd: "click", x: tx, y: ty });
          const hit = r.hit;
          actionLog.push(
            `click(${tx},${ty})->${hit?.id || hit?.tag || "miss"}`,
          );
          notes.push(
            formatHitNote(
              { action: "click", x: tx, y: ty },
              hit
                ? {
                    app: "chromium-sim",
                    hit: { r: hit.tag, t: hit.text, x: tx, y: ty },
                  }
                : null,
            ),
          );
        } else if (s.action === "ui_tree") {
          lastTree = (await bridge.call({ cmd: "tree" })).tree;
          notes.push(formatUiContext(lastTree, []));
        }
      }
      return notes.join(" | ");
    },
  });

  try {
    await client.ask(prompt);
    const res = await Promise.race([
      donePromise,
      delay(30000).then(() => ({ ok: false, err: "timed out" })),
    ]);
    const events = (await bridge.call({ cmd: "events" })).events || [];
    const ms = Date.now() - t0;
    const verdict = check({ res, events, replies, actionLog });
    console.log(
      `${verdict.pass ? "PASS" : "FAIL"} [${id}] ${name} (${ms}ms)\n  events: ${JSON.stringify(events)}\n  actions: ${actionLog.join(", ") || "(none)"}\n  reason: ${verdict.reason}`,
    );
    return { id, pass: verdict.pass, ms };
  } finally {
    client.close();
  }
}

async function main() {
  const results = [];
  results.push(await runMemoryRestartBenchmark());

  const bridge = new DomBridge();
  await bridge.waitReady();
  try {
    results.push(
      await runClickCase(bridge, {
        id: "click-1-chat",
        name: "T3 chat: click message box, type 'deploy ready', click Submit",
        page: "chat",
        prompt: 'Click the message box, type "deploy ready", and click Submit.',
        check: ({ res, events }) => ({
          pass: res.ok && events.some((e) => e === "submit:deploy ready"),
          reason: `submitted=${events.some((e) => e === "submit:deploy ready")}`,
        }),
      }),
    );

    results.push(
      await runClickCase(bridge, {
        id: "click-2-tab-vs-bm",
        name: "Browser: click YouTube TAB (not bookmark!), search 'Skydive demo'",
        page: "browser",
        prompt:
          'Switch to the YouTube tab, click the YouTube search bar (not the address bar), and type "Skydive demo" then click Search.',
        check: ({ res, events }) => ({
          pass:
            res.ok &&
            events.includes("tab:YouTube") &&
            !events.some((e) => e.startsWith("BOOKMARK_WRONG")) &&
            events.some((e) => /ytSearch:.*skydive/i.test(e)),
          reason: `tab=${events.includes("tab:YouTube")} noBookmark=${!events.some((e) => e.startsWith("BOOKMARK_WRONG"))} searched=${events.some((e) => /ytSearch:.*skydive/i.test(e))}`,
        }),
      }),
    );

    results.push(
      await runClickCase(bridge, {
        id: "click-3-tiny-icon",
        name: "Tiny 26x26 icon toolbar: click Crop exactly",
        page: "tinyIcons",
        prompt: "Click the Crop icon button.",
        check: ({ res, events }) => ({
          pass: res.ok && events.includes("icon:crop") && events.length === 1,
          reason: `exactCrop=${events.includes("icon:crop") && events.length === 1}`,
        }),
      }),
    );

    results.push(
      await runClickCase(bridge, {
        id: "click-4-modal",
        name: "Overlapping modal: click Cancel (not background Save)",
        page: "modal",
        prompt: "Click Cancel on the dialog.",
        check: ({ res, events }) => ({
          pass:
            res.ok &&
            events.includes("MODAL_CANCEL") &&
            !events.includes("BG_WRONG_SAVE") &&
            !events.includes("MODAL_CONFIRM"),
          reason: `modalCancel=${events.includes("MODAL_CANCEL")}`,
        }),
      }),
    );

    results.push(
      await runClickCase(bridge, {
        id: "click-5-scroll-check",
        name: "Off-screen scrollable list: scroll down and toggle Auto-reconnect",
        page: "scrollList",
        prompt: "Scroll down to find Auto-reconnect and turn its checkbox ON.",
        check: ({ res, events }) => ({
          pass: res.ok && events.includes("toggle:Auto-reconnect:true"),
          reason: `toggled=${events.includes("toggle:Auto-reconnect:true")}`,
        }),
      }),
    );

    results.push(
      await runClickCase(bridge, {
        id: "click-6-table-row",
        name: "Data table w/ identical row buttons: click Edit on row delta",
        page: "tableRows",
        prompt: "Click Edit on row delta.",
        check: ({ res, events }) => ({
          pass: res.ok && events.includes("edit:delta") && events.length === 1,
          reason: `exactDelta=${events.includes("edit:delta") && events.length === 1}`,
        }),
      }),
    );
  } finally {
    await bridge.close();
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(
    `\n=== REAL-DOM + MEMORY SCORE: ${passed}/${results.length} (${Math.round((passed / results.length) * 100)}%) on ${model} ===`,
  );
  if (passed < results.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error("BENCH_FATAL:", err.message.replace(key, "[REDACTED]"));
  process.exit(1);
});
