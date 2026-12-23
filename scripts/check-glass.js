// Checks the frosted pills on the real screen of a Windows computer, over a test
// window of our own. Only colors of that window are compared, nothing is saved.
//   npx electron scripts/check-glass.js
setTimeout(() => (console.error("Timeout"), process.reallyExit(1)), 45000);
const { app, BrowserWindow, screen } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "sky-glass-"),
);
app.setPath("userData", dir);
require("../app/main");

const load = async (ms) => {
  app.getAppMetrics();
  await wait(ms);
  return app.getAppMetrics().reduce((n, p) => n + p.cpu.percentCPUUsage, 0);
};
app
  .whenReady()
  .then(async () => {
    let bar;
    while (!bar) {
      await wait(50);
      bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      );
    }
    const run = (code) => bar.webContents.executeJavaScript(code);
    const area = screen.getPrimaryDisplay().bounds;
    const back = new BrowserWindow({
      x: area.x + Math.round(area.width / 2) - 450,
      y: area.y,
      width: 900,
      height: 400,
      frame: false,
      focusable: false,
      show: false,
    });
    await back.loadURL("data:text/html,<body style='margin:0'>");
    back.setAlwaysOnTop(true, "floating");
    back.showInactive();
    bar.moveTop();
    const paint = (css) =>
      back.webContents.executeJavaScript(
        `document.body.style.cssText=${JSON.stringify("margin:0;height:100vh;background:" + css)};void 0`,
      );
    await paint("#30a050");
    await run(`$("settings").hidden=true;$("command").hidden=false;voice=true;busy=true;
    taskTitle="Resume AWS project";showUsage("Weekly usage · 10%");refresh();void 0`);
    // The bar first asks for its own size.
    await wait(400);
    bar.setBounds({
      x: area.x + Math.round(area.width / 2) - 90,
      y: area.y + 60,
      width: 180,
      height: 130,
    });
    // Colors along the middle of the task's glass, away from the rim.
    const colors = () =>
      run(`(()=>{const c=document.querySelector("#task .glass");
      if(!c.classList.contains("on"))return null;
      const d=c.getContext("2d").getImageData(0,c.height>>1,c.width,1).data;
      const out=[];for(let i=12;i<c.width-12;i++)out.push([d[i*4],d[i*4+1],d[i*4+2]]);
      return {out,x:screenX+c.getBoundingClientRect().x+12}})()`);
    const until = async (ok) => {
      const start = performance.now();
      for (;;) {
        const now = await colors();
        if (now && ok(now)) return Math.round(performance.now() - start);
        if (performance.now() - start > 6000)
          throw Error("No glass: " + JSON.stringify(now?.out.slice(0, 2)));
        await wait(8);
      }
    };
    const greenish = ({ out }) => out.every(([r, g]) => g - r > 12);
    console.log("✔ glass appears after", await until(greenish), "ms");
    await wait(600);
    const { out } = await colors();
    const spread = Math.max(
      ...[0, 1, 2].map(
        (k) =>
          Math.max(...out.map((c) => c[k])) - Math.min(...out.map((c) => c[k])),
      ),
    );
    // Its own dark text or white pill in the picture would show as unevenness.
    assert(spread <= 6, "The bar shows up in its own glass: " + spread);
    console.log(
      "✔ the bar is not in its own glass, color varies by",
      spread,
      "of 255",
    );
    const lag = [];
    for (const [css, ok] of [
      ["#c03030", ({ out }) => out.every(([r, g]) => r - g > 12)],
      ["#30a050", greenish],
      ["#c03030", ({ out }) => out.every(([r, g]) => r - g > 12)],
      ["#30a050", greenish],
    ]) {
      await paint(css);
      lag.push(await until(ok));
      await wait(200);
    }
    console.log("✔ follows a change behind it in", lag.join(", "), "ms");
    // One hard edge behind the pill has to appear at the same place in the glass.
    const pill = await colors();
    const edge = Math.round(pill.x + 60);
    await paint(
      `linear-gradient(90deg,#c03030 ${edge - back.getBounds().x}px,#30a050 0)`,
    );
    await wait(700);
    const now = await colors();
    const turn = now.out.findIndex(([r, g]) => g >= r);
    const miss = Math.abs(
      now.x + turn / (await run("devicePixelRatio")) - edge,
    );
    assert(miss <= 3, "The glass is shifted by " + miss + " px");
    console.log("✔ lines up with the screen within", miss.toFixed(1), "px");
    await back.webContents.executeJavaScript(
      `document.body.animate([{backgroundPosition:"0 0"},{backgroundPosition:"900px 0"}],{duration:900,iterations:Infinity});void 0`,
    );
    const on = await load(5000);
    await run("glass.show(null);void 0");
    await wait(500);
    const off = await load(5000);
    console.log(
      `CPU of one core: ${on.toFixed(1)}% with glass, ${off.toFixed(1)}% without`,
    );
    assert.equal(await run(`document.querySelectorAll(".glass.on").length`), 0);
    process.reallyExit(0);
  })
  .catch((e) => {
    console.error(e);
    process.reallyExit(1);
  });
