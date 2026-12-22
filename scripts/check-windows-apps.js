// Windows only. Checks bringing forward, closing and the taskbar on two small
// windows of its own. Run with node, so the helper sees them as another app.
const { spawn } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ui = require("../app/win-ui");
const bounds = { x: 0, y: 0, width: 2560, height: 1440 };
const results = [];
const ok = (name, good, note = "") => {
  results.push(!!good);
  console.log(`${good ? "✔" : "✖"} ${name}${good ? "" : ": " + note}`);
};
(async () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "sky-apps-")),
    "main.js",
  );
  fs.writeFileSync(
    file,
    `const {app,BrowserWindow}=require("electron");app.setPath("userData",__dirname);
app.whenReady().then(()=>{["Skycheck One","Skycheck Two"].forEach((t,i)=>{const w=new BrowserWindow({width:420,height:260,x:80+i*40,y:80+i*40});w.loadURL("data:text/html,<title>"+t+"</title><button>Hello "+t+"</button>");if(!i)w.on("focus",()=>{})})});setTimeout(()=>app.exit(),60000)`,
  );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [file], { env, stdio: "ignore" });
  const front = async () => (await ui.readWinUiTree(bounds))?.window;
  const act = (preset, app, strict) =>
    ui.runWinWindow({ preset, app, strict }, null);
  try {
    await ui.warmWinUi();
    let said = "";
    for (let i = 0; i < 40 && !/^Switched/.test(said); i++) {
      await sleep(250);
      said = await act("focus", "Skycheck One");
    }
    ok("bring a window forward", (await front()) === "Skycheck One", said);
    let good = 0;
    const notes = [];
    for (let i = 0; i < 6; i++) {
      const name = i % 2 ? "Skycheck One" : "Skycheck Two";
      if (i > 1) await act("minimize", name);
      await sleep(150);
      const note = await act("focus", name);
      if (/^Switched/.test(note) && (await front()) === name) good++;
      else notes.push(note);
    }
    ok(
      "6 times behind another window or minimized",
      good === 6,
      notes.join("|"),
    );
    const tree = await ui.readWinUiTree(bounds);
    const bar = (tree?.elements || []).filter((e) => e.r === "taskbar");
    if (tree?.taskbarHidden)
      console.log("- the taskbar hides itself right now");
    else ok("taskbar buttons are listed", bar.length > 3, String(bar.length));
    ok(
      "its own buttons are listed too",
      tree?.elements.some((e) => /^Hello Skycheck/.test(e.t)),
    );
    ok(
      "an app that is not running",
      /^App not running: Qwxyz/.test(await act("focus", "Qwxyz")),
    );
    ok(
      "closing one window leaves the other",
      /^Closed .*Skycheck Two.*1 more/.test(
        (said = await act("close", "Skycheck Two")),
      ),
      said,
    );
    ok(
      "a closed window is not running",
      /^App not running/.test(await act("focus", "Skycheck Two", true)),
    );
    if (process.argv.includes("--start")) {
      const driver = require("../app/native");
      driver.press("win");
      await sleep(900);
      const start = await ui.readWinUiTree(bounds);
      const buttons = start.elements.filter((e) => e.r === "taskbar").length;
      driver.press("escape");
      console.log(`- ${buttons} taskbar buttons while it is open`);
      ok(
        "the Start menu is noticed as being in front",
        /start|search/i.test(start?.app + start?.window),
        `${start?.app} ${start?.elements.length}`,
      );
    }
  } finally {
    child.kill();
    ui.closeWinUi();
  }
  process.exit(results.every(Boolean) ? 0 : 1);
})();
