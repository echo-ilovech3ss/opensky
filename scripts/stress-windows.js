// Clicks through a deliberately crowded screen and counts where every click
// really lands. Windows only. Run with:
//   npx electron scripts/stress-windows.js [--posted]
// It borrows the mouse for a moment per click, so it waits until the computer
// has been idle for a few seconds. --posted sends window messages instead.
const { app, BrowserWindow, screen } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = path.join(__dirname, "..", "app");
const driver = require(path.join(root, "native"));
const ui = require(path.join(root, "win-ui"));
const steady = require(path.join(root, "steady"));
const { createActionGate } = require(path.join(root, "action-gate"));
const ffi = require("koffi");

const posted = process.argv.includes("--posted");
// --only=icons runs the groups whose name contains that word.
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "sky-stress-")));
app.commandLine.appendSwitch("force-renderer-accessibility");

const page =
  `<!doctype html><meta charset=utf-8><title>Opensky stress test</title>
<style>*{box-sizing:border-box}body{margin:0;font:13px Segoe UI;background:#fff;color:#111}
#tabs{display:flex}#tabs button{flex:1;min-width:0;overflow:hidden;white-space:nowrap;height:28px;padding:0 2px;border:1px solid #ccc;background:#eee}
#top{display:flex;gap:4px;padding:6px;flex-wrap:wrap}main{display:flex;height:calc(100vh - 110px)}
#list{width:60%;overflow:auto;border:1px solid #ccc}#list div{height:25px;display:flex;gap:6px;align-items:center}#list span{width:190px}
canvas{border:1px solid #ccc;flex:none;align-self:flex-start}</style>
<div id=tabs role=tablist></div><div id=top></div><main><div id=list></div><canvas id=c width=600 height=700 aria-hidden=true></canvas></main>
<script>
window.log=[];const say=(id,e)=>log.push({id,trusted:e.isTrusted});
for(let i=0;i<50;i++){const b=document.createElement("button");b.role="tab";b.textContent="Tab "+i+" report";b.onclick=e=>{say("tab"+i,e);document.querySelectorAll("[role=tab]").forEach(t=>t.ariaSelected=t===b)};tabs.append(b)}
for(const [i,t] of ["Save","भेजो नहीं, सहेजें","設定","Настройки","Résumé","الإعدادات","ตั้งค่า","설정","Ajustes","搜索结果"].entries()){const b=document.createElement("button");b.textContent=t;b.onclick=e=>say("lang"+i,e);top_.append(b)}
for(let i=0;i<400;i++){const d=document.createElement("div");d.innerHTML="<span>file-"+i+".pdf</span>";for(const a of ["Open","Edit","Share"]){const b=document.createElement("button");b.textContent=a;b.onclick=e=>say(a+i,e);d.append(b)}list.append(d)}
const g=c.getContext("2d");window.icons=[];window.words=[];g.fillStyle="#fafafa";g.fillRect(0,0,600,700);
const colors=["#c0392b","#2980b9","#27ae60","#8e44ad","#333"];
for(let r=0;r<6;r++)for(let k=0;k<9;k++){const x=40+k*62,y=40+r*52;g.fillStyle=colors[(r+k)%5];g.beginPath();if((r+k)%2)g.arc(x,y,8,0,7);else g.rect(x-8,y-8,16,16);g.fill();icons.push({x,y})}
g.fillStyle="#111";g.font="600 20px Segoe UI";["Inventory","New Game","Difficulty","Multiplayer","Leave Match"].forEach((t,i)=>{g.fillText(t,60,410+i*52);words.push({t,x:60,y:392+i*52,w:g.measureText(t).width,h:26})});
c.onclick=e=>{const p={x:e.offsetX,y:e.offsetY};const i=icons.findIndex(q=>Math.hypot(q.x-p.x,q.y-p.y)<=9);const w=words.find(q=>p.x>=q.x&&p.x<=q.x+q.w&&p.y>=q.y&&p.y<=q.y+q.h);say(i>=0?"icon"+i:w?"word:"+w.t:"canvas",e)};
</script>`.replace("top_.append", "document.getElementById('top').append");

const user32 = ffi.load("user32.dll");
ffi.struct("SkyLast", { size: "uint32_t", time: "uint32_t" });
const lastInput = user32.func("int GetLastInputInfo(_Inout_ SkyLast *p)");
const ticks = ffi.load("kernel32.dll").func("uint32_t GetTickCount()");
const idle = () => {
  const p = { size: 8, time: 0 };
  return lastInput(p) ? ticks() - p.time : 0;
};
// The same small errors a model makes when it reads a position off a picture.
let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const off = (px) => (random() - 0.5) * 2 * px;

app
  .whenReady()
  .then(async () => {
    const area = screen.getPrimaryDisplay().workArea;
    const win = new BrowserWindow({
      x: area.x + 40,
      y: area.y + 40,
      width: Math.min(1700, area.width - 80),
      height: Math.min(1000, area.height - 80),
      show: false,
      alwaysOnTop: true,
      webPreferences: { backgroundThrottling: false },
    });
    const file = path.join(app.getPath("userData"), "page.html");
    fs.writeFileSync(file, page);
    await win.loadFile(file);
    if (!posted) {
      console.log("Waiting for the computer to be idle for 5 seconds…");
      const until = Date.now() + 45000;
      while (idle() < 5000 && Date.now() < until) await sleep(300);
      if (idle() < 5000) {
        console.log(
          "SKIPPED: the computer is in use, so real clicks were not sent.",
        );
        return app.exit(3);
      }
      win.show();
    } else win.showInactive();
    await sleep(900);

    const js = (code) => win.webContents.executeJavaScript(code);
    const bounds = win.getContentBounds();
    const physical = screen.dipToScreenRect(null, bounds);
    const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE());
    const toUnit = (p) => ({
      x: (p.x * 1000) / bounds.width,
      y: (p.y * 1000) / bounds.height,
    });
    const picture = async () => {
      const image = await win.webContents.capturePage();
      const { width: w, height: h } = image.getSize();
      const raw = image.toBitmap();
      const data = new Uint8Array(w * h);
      for (let i = 0, k = 0; i < data.length; i++, k += 4)
        data[i] = (raw[k + 2] * 3 + raw[k + 1] * 6 + raw[k]) / 10;
      return { data, w, h };
    };
    let seen = null;
    let tree = null;
    let seenTree = null;
    const dip = (p) => screen.dipToScreenPoint(p);
    const gate = createActionGate({
      platform: "win32",
      getTree: () => tree,
      getSeenTree: () => seenTree,
      setTree: (t) => (tree = t),
      readTree: () => ui.readWinUiTree(physical, "", { hwnd }),
      hitTest: (_, p) => ui.hitTestWinUi(physical, dip(p)),
      reveal: (label) => ui.revealWinUi(label, hwnd),
      readText: () => ui.readWinText(physical),
      aim: async (s) => {
        const now = await picture();
        const x = (s.x * now.w) / 1000;
        const y = (s.y * now.h) / 1000;
        const m = steady.shift(seen, now, x, y) || { dx: 0, dy: 0 };
        const icon = steady.mark(now, x + m.dx, y + m.dy);
        const unit = (p) => ({
          x: (p.x * 1000) / now.w,
          y: (p.y * 1000) / now.h,
        });
        return {
          ...unit({ x: x + m.dx, y: y + m.dy }),
          moved: !!(m.dx || m.dy),
          changed: !!m.changed,
          icon: icon && unit(icon),
        };
      },
      getActiveApp: () => "electron",
      requestConfirm: async () => ({ allowed: false, by: "user" }),
    });

    const results = {};
    const times = [];
    let userActive = false;
    const run = async (group, step, want) => {
      if (userActive || (only && !group.includes(only))) return;
      if (step.match) seenTree = tree;
      const r = (results[group] ??= {
        right: 0,
        wrong: 0,
        refused: 0,
        notes: [],
      });
      await js("log.length=0");
      const start = performance.now();
      const out = await gate.gateStep(step, bounds, null, false, () => true);
      let done = false;
      if (out.allowed) {
        const el = out.ctx.element;
        const at = dip(out.point || { x: 0, y: 0 });
        if (el?.r === "tab" && el.rid) done = await ui.selectWinUi(el.rid);
        if (!done && el?.offscreen) out.allowed = false;
        else if (!done) {
          // Never touch another window.
          if (out.hit && out.hit.app !== "electron") {
            userActive = true;
            return;
          }
          if (posted) driver.bgClick(at, "left", 1);
          else {
            const before = driver.getCursorPos();
            await driver.clickAt(at);
            await sleep(40);
            driver.move(before);
          }
        }
      }
      times.push(performance.now() - start);
      if (process.env.STRESS_TRACE)
        console.log(group, Math.round(times.at(-1)), out.message || "");
      await sleep(35);
      const log = await js("log");
      const got = log.map((l) => l.id).join(",");
      if (!out.allowed && !got) r.refused++;
      else if (got === want) r.right++;
      else r.wrong++;
      if (got !== want && want !== "")
        r.notes.push(
          `${want} -> ${got || out.message?.slice(0, 90) || "nothing"}`,
        );
      if (want === "" && !got) (r.right++, r.refused--);
    };

    await gate.gateStep(
      { action: "click", match: "Save" },
      bounds,
      null,
      false,
      () => true,
    );
    await sleep(300);
    for (let i = 0; i < 50; i += 3)
      await run(
        "50 tabs, by name",
        { action: "click", match: `Tab ${i} report` },
        "tab" + i,
      );
    const langs = [
      "Save",
      "भेजो नहीं, सहेजें",
      "設定",
      "Настройки",
      "Resume",
      "الإعدادات",
      "ตั้งค่า",
      "설정",
      "Ajustes",
      "搜索结果",
    ];
    for (const [i, t] of langs.entries())
      await run(
        "buttons in 10 languages",
        { action: "click", match: t },
        "lang" + i,
      );
    for (let i = 1; i < 20; i += 2)
      await run(
        "1,200 look-alike buttons",
        { action: "click", match: `Edit file-${i}.pdf` },
        "Edit" + i,
      );
    for (let i = 0; i < 4; i++)
      await run(
        "ambiguous names are not guessed",
        { action: "click", match: "Edit" },
        "",
      );

    // Only a slightly wrong position, on icons that no accessibility tool sees.
    const canvas = await js(
      "(()=>{const r=c.getBoundingClientRect();return{x:r.x+1,y:r.y+1}})()",
    );
    const icons = await js("icons");
    seen = await picture();
    for (let i = 0; i < icons.length; i += 2) {
      const p = icons[i];
      await run(
        "bare icons, aim up to 12 px off",
        {
          action: "click",
          ...toUnit({
            x: canvas.x + p.x + off(12),
            y: canvas.y + p.y + off(12),
          }),
        },
        "icon" + i,
      );
    }
    for (const w of [
      "Inventory",
      "New Game",
      "Difficulty",
      "Multiplayer",
      "Leave Match",
    ])
      await run(
        "words that are only pixels",
        { action: "click", match: w },
        "word:" + w,
      );

    // The page scrolls after the model looked.
    for (let i = 0; i < 12; i++) {
      await js(`list.scrollTop=${200 + i * 130}`);
      await sleep(90);
      seen = await picture();
      seenTree = await ui.readWinUiTree(physical, "", { hwnd });
      const n = Math.round((200 + i * 130) / 25) + 8;
      const p = await js(
        `(()=>{const r=list.children[${n}].querySelectorAll("button")[1].getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`,
      );
      await js(`list.scrollTop+=${[37, -62, 75, 110][i % 4]}`);
      await sleep(90);
      await run(
        "page scrolled before the click",
        { action: "click", ...toUnit(p) },
        "Edit" + n,
      );
    }

    // Another window covers the button.
    const cover = new BrowserWindow({
      ...bounds,
      width: 700,
      height: 300,
      y: bounds.y + 200,
      frame: false,
      alwaysOnTop: true,
      show: false,
    });
    await cover.loadURL(
      "data:text/html,<title>Cover</title><body style='background:gold'>In front",
    );
    cover.setAlwaysOnTop(true, "screen-saver");
    cover.showInactive();
    await sleep(500);
    const hidden = await js(
      "(()=>{const y=300;return [...list.children].findIndex(d=>d.getBoundingClientRect().top>y)})()",
    );
    await run(
      "a covered button is not clicked",
      { action: "click", match: `Open file-${hidden}.pdf` },
      "",
    );
    cover.destroy();

    // The user brought something else forward. Those are not misses.
    const all = Object.values(results);
    for (const [name, r] of Object.entries(results))
      console.log(
        `${r.wrong || r.refused ? "✖" : "✔"} ${name}: ${r.right} right, ${r.wrong} wrong, ${r.refused} not clicked` +
          (r.notes.length ? "\n    " + r.notes.slice(0, 6).join("\n    ") : ""),
      );
    times.sort((a, b) => a - b);
    console.log(
      `${all.reduce((n, r) => n + r.right, 0)} right of ${times.length}. Look, check and click: ${Math.round(times[times.length >> 1])} ms typical, ${Math.round(times[Math.floor(times.length * 0.95)])} ms slowest 5%.${userActive ? " Stopped early: another window came to the front." : ""}`,
    );
    ui.closeWinUi();
    win.destroy();
    const code = all.some((r) => r.wrong) ? 1 : 0;
    setTimeout(() => process.exit(code), 1500);
    app.exit(code);
  })
  .catch((e) => {
    console.error(e);
    app.exit(2);
  });
