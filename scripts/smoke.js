process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
setTimeout(() => {
  console.error("Smoke timeout");
  process.exit(1);
}, 35000).unref();
const {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  nativeImage,
  screen,
  systemPreferences,
} = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const dir = fs.mkdtempSync(
  require("node:path").join(require("node:os").tmpdir(), "opensky-test-"),
);
app.setPath("userData", dir);
app.getPreferredSystemLanguages = () => ["en-US"];
delete process.env.OPENAI_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
process.env.OPENSKY_CUSTOM_API_KEY = "synthetic-gateway-key";
process.env.OPENSKY_CUSTOM_BASE_URL = "https://gateway.example.com/team/v1/";
delete process.env.OPENROUTER_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};
// Gate the connection so compact voice mode can be checked before it is ready.
// No provider request, desktop capture or native microphone is needed.
let finishVoiceConnection;
let session;
require("../app/gemini").Gemini = class {
  rate = 16000;
  constructor(key, callbacks) {
    session = callbacks;
  }
  voiceReady() {
    return new Promise((resolve) => (finishVoiceConnection = resolve));
  }
  audio() {}
  close() {}
};
delete process.env.OPENSKY_NATIVE_MIC;
const start = performance.now();
// Keep local performance samples out of the public CI log.
const logTiming = (...args) => {
  if (!process.env.CI) console.log(...args);
};
require("../app/main");
let whisperReady = true;
ipcMain.removeHandler("gatewayModels");
ipcMain.handle("gatewayModels", (_, id) => ({
  models: [
    { id: "google/vision" },
    { id: "google/gemini-4-neon-fast" },
    { id: "openai/gpt-5.4-mini" },
  ],
  speech: id === "custom" || (id === "chatgpt" && whisperReady),
}));
ipcMain.removeHandler("localModels");
ipcMain.removeHandler("localSetup");
let guideData = {
  ollama: "qwen3-vl:4b-instruct",
  studio: "Qwen Local+adapter",
  speech: false,
};
ipcMain.handle("localSetup", () => guideData);
ipcMain.handle("localModels", (_, id) => ({
  models: id === "studio" ? ["Qwen Local+adapter"] : ["qwen3-vl:4b-instruct"],
  speech: id === "studio",
  error: "",
}));
app
  .whenReady()
  .then(async () => {
    let bar;
    for (let i = 0; i < 200; i++) {
      bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      );
      if (bar) break;
      await wait(50);
    }
    assert(bar, "Command window did not appear");
    const run = (code) => bar.webContents.executeJavaScript(code);
    const check = async (code) => {
      for (let i = 0; i < 160; i++) {
        if (await run(code)) return;
        await wait(25);
      }
      throw Error(
        "Timeout waiting for " +
          code +
          " " +
          (await run("document.body.innerText")),
      );
    };
    assert(bar.isVisible());
    logTiming(
      "Visible after initial wait",
      Math.round(performance.now() - start),
      bar.getBounds(),
    );
    await check('!$("settings").hidden && $("provider").value==="gemini"');
    await check(
      '$("language").value==="auto" && $("language").options.length>150',
    );
    // People using local commands can skip onboarding entirely. This
    // preference must work without a saved connection or an API key.
    await check('$("focusPanel").hidden === !prefs.focusAvailable');
    await check('!$("focusCode").checked');
    await run('$("tabOptions").click()');
    assert.equal(
      await run('$("pointerMode").value'),
      process.platform === "win32" ? "standard" : "sensitive",
    );
    await run(
      '$("pointerMode").value="controller"; $("pointerMode").onchange()',
    );
    assert.equal(
      await run('sky.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert.equal(
      JSON.parse(
        fs.readFileSync(
          require("node:path").join(dir, "preferences.json"),
          "utf8",
        ),
      ).pointerMode,
      "controller",
    );
    await run('$("tabConnection").click()');
    console.log("Controller preference saved without a provider");
    for (let i = 0; i < 100 && bar.getBounds().height <= 300; i++)
      await wait(50);
    assert(bar.getBounds().height > 300);
    if (process.env.SKY_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/sky4-connect.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Google Gemini API key")',
    );
    assert.equal(await run("modelId()"), "gemini-4-live");
    // Review a suggestion without saving, enabling voice or moving a key.
    await run('$("key").value="unsaved";$("chooseSetup").click()');
    await check(
      'page==="Guide" && !$("guideChoices").hidden && $("settingsActions").hidden',
    );
    await run('$("settings").requestSubmit()');
    assert(await run('page==="Guide" && !voice && !stream'));
    await run('document.querySelector("[data-route=live]").click()');
    await check('$("guideModel").textContent==="gemini-4-live"');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'page==="Connection" && $("key").value==="unsaved" && !$("autoListen").checked',
      ),
    );
    await run('$("chooseSetup").click();suggest("live","routerlive")');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'selected()==="routerlive" && !$("key").value && modelId()==="google/gemini-3.8-live"',
      ),
    );
    await run('$("chooseSetup").click();suggest("local")');
    await check(
      '$("guideModel").textContent==="qwen3-vl:4b-instruct" && $("guideStatus").textContent.includes("Text only")',
    );
    await run('$("guideBack").click();$("guideBack").click()');
    assert(await run('selected()==="routerlive" && page==="Connection"'));
    guideData = { ollama: "", studio: "", speech: false };
    await run('$("chooseSetup").click();suggest("local")');
    await check('!$("guideInstall").hidden');
    await run('$("useSetup").onclick()');
    assert(
      await run('selected()==="ollama" && !modelId() && !$("model").hidden'),
    );
    await run('$("chooseSetup").click();suggest("chat")');
    await check('$("guideStatus").textContent.includes("Sign in")');
    await run('$("guideBack").click();$("guideBack").click()');
    ipcMain.removeHandler("account");
    ipcMain.handle("account", () => [
      { id: "native", audio: true, tiers: [] },
      { id: "vision", audio: false, tiers: [{ id: "priority", name: "Fast" }] },
    ]);
    await run('$("provider").value="chatgpt";loadProvider()');
    await check(
      '!$("chatVoice").hidden && !$("localVoice").checked && canSpeak()',
    );
    await run(
      '$("modelList").value="vision";$("modelList").onchange();$("speed").value="priority"',
    );
    assert.equal(await run("canSpeak()"), false);
    await run('$("autoListen").checked=true;$("localVoice").click()');
    await check(
      'canSpeak() && !$("autoListen").checked && $("localState").textContent==="Whisper ready"',
    );
    whisperReady = false;
    await run('$("rescan").onclick()');
    assert(
      await run(
        '!canSpeak() && modelId()==="vision" && $("speed").value==="priority"',
      ),
    );
    await run('$("modelList").value="native";$("modelList").onchange()');
    assert.equal(await run("canSpeak()"), false);
    await run('$("localVoice").click()');
    await check('canSpeak() && $("localPanel").hidden');
    whisperReady = true;
    await run('$("chooseSetup").click();suggest("chat")');
    await check(
      '!$("useSetup").disabled && $("guideStatus").textContent.includes("Whisper ready")',
    );
    await run('$("useSetup").onclick()');
    await check(
      'chatWhisper() && canSpeak() && !$("autoListen").checked && !voice',
    );
    console.log("Setup recommendations, key isolation and consent passed");
    await run('$("provider").value="vercel";loadProvider()');
    assert(await run('$("chatVoice").hidden'));
    assert.equal(await run("modelId()"), "google/gemini-4-neon-fast");
    await run(
      '$("modelList").value="openai/gpt-5.4-mini"; $("modelList").onchange()',
    );
    assert.equal(await run("modelId()"), "openai/gpt-5.4-mini");
    assert.equal(await run("canSpeak()"), false);
    assert.equal(await run('$("localPanel").hidden'), false);
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Vercel AI Gateway API key")',
    );
    await run('$("provider").value="custom";loadProvider()');
    await check(
      '!$("customBase").hidden && $("modelList").hidden && !$("model").hidden && canSpeak()',
    );
    assert.equal(
      await run('$("baseUrl").value'),
      "https://gateway.example.com/team/v1",
    );
    assert(
      await run(
        '$("key").disabled && $("key").placeholder.includes("OPENSKY_CUSTOM_API_KEY")',
      ),
    );
    assert(
      !(await run('JSON.stringify(prefs).includes("synthetic-gateway-key")')),
    );
    await run(
      '$("baseUrl").value="http://remote.example.com/v1";$("baseUrl").oninput();$("settings").requestSubmit()',
    );
    await check(
      '!$("connectionPage").hidden && $("setupError").textContent.includes("HTTPS")',
    );
    for (const [provider, model, label] of [
      ["gemini", "gemini-4-live", "Google Gemini"],
      ["routerlive", "google/gemini-3.8-live", "OpenRouter"],
    ]) {
      await run(
        `$("autoListen").checked=true;$("provider").value="${provider}";loadProvider()`,
      );
      assert.equal(await run("modelId()"), model);
      assert.equal(await run('$("keyLabel").textContent'), label + " API key");
      assert(
        await run(
          '!$("autoListen").checked && $("notice").textContent.includes("silence")',
        ),
      );
      await run('$("settings").requestSubmit()');
      await check(`$("setupError").textContent.includes("${label} API key")`);
    }
    await run('$("provider").value="api";loadProvider()');
    await run('$("key").value="fake-test";$("settings").requestSubmit()');
    await check('!$("permissionPage").hidden');
    await wait(150);
    if (process.env.SKY_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/sky4-perms.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("back").click()');
    await check('$("settings").hidden');
    const send = (value) =>
      run(
        'document.getElementById("prompt").value=' +
          JSON.stringify(value) +
          ';document.getElementById("command").requestSubmit()',
      );
    const t = performance.now();
    await send("label Hello");
    await check('document.getElementById("answer").textContent==="Done"');
    logTiming(
      "Label dispatch observed within",
      Math.round(performance.now() - t),
      "ms",
    );
    const overlay = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    // The bar and overlay receive separate IPC messages. The bar can display
    // Done before the overlay renderer has inserted the label.
    const waitForLabel = (text) =>
      overlay.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const expected = ${JSON.stringify(text)}
        const observer = new MutationObserver(check)
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error("Missing overlay label " + expected))
        }, 4000)
        function check() {
          if (document.body.innerText !== expected) return
          observer.disconnect()
          clearTimeout(timer)
          resolve(true)
        }
        observer.observe(document.body, { childList: true, subtree: true })
        check()
      })`);
    await waitForLabel("Hello");
    assert(
      await overlay.webContents.executeJavaScript(`
      [[500,400],[0,0],[1000,1000],[5,998],[995,1]].every(([x,y])=>{
        const el=document.createElement("div");
        el.className="label";
        el.style.left=x/10+"vw";
        el.style.top=y/10+"vh";
        document.body.append(el);
        placeLabel(el,{x,y,text:"Start timer"});
        const label=el.firstChild.getBoundingClientRect();
        const inside=label.left>=7 && label.right<=innerWidth-7 &&
          label.top>=7 && label.bottom<=innerHeight-7;
        const visible=label.bottom<y*innerHeight/1000 ||
          label.top>y*innerHeight/1000;
        el.remove();
        return inside && visible;
      })`),
    );
    const times = [];
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      await send("label Test" + i);
      await waitForLabel("Test" + i);
      times.push(performance.now() - begin);
    }
    if (process.env.OPENSKY_SAMPLE_TIMES)
      logTiming(
        JSON.stringify({ labelMs: times.map((t) => Number(t.toFixed(3))) }),
      );
    times.sort((a, b) => a - b);
    logTiming(
      "Warm submit to overlay DOM (20 samples), median",
      ((times[9] + times[10]) / 2).toFixed(1),
      "ms, p95",
      times[18].toFixed(1),
      "ms",
    );
    await send("What is this?");
    await check('!$("settings").hidden && $("prompt").value==="What is this?"');
    assert.equal(await run('$("pointerMode").value'), "controller");
    for (const id of ["studio", "minicpm", "ollama"]) {
      await run('$("provider").value="' + id + '";loadProvider()');
      await check(
        '!$("localPanel").hidden && $("api").hidden && !$("save").disabled',
      );
      assert.equal(await run("canSpeak()"), id !== "ollama");
      if (id === "studio") {
        assert.equal(await run("modelId()"), "Qwen Local+adapter");
        await run('$("language").value="ig";$("language").onchange()');
        await check(
          '!canSpeak() && !$("micRow").hidden && $("languageHint").textContent.includes("Text only")',
        );
        await run('$("language").value="ar";$("language").onchange()');
        await check(
          'canSpeak() && $("languageExamples").textContent.includes("مرر")',
        );
      }
      if (id === "minicpm")
        assert.equal(
          await run('$("capability").textContent'),
          "Live audio + video",
        );
    }
    await run('$("settings").requestSubmit();$("settings").requestSubmit()');
    await check('$("settings").hidden');
    assert.equal(
      await run('sky.invoke("settings").then(p=>p.provider)'),
      "ollama",
    );
    await check('input.lang==="ar" && input.placeholder.includes("مرر")');
    assert.equal(await run('sky.invoke("settings").then(p=>p.language)'), "ar");
    assert.equal(
      await run('sky.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert(!overlay.isVisible());
    await send("label مرحبًا");
    await check('$("answer").textContent==="تم"');
    await waitForLabel("مرحبًا");
    assert.equal(
      await overlay.webContents.executeJavaScript(
        "getComputedStyle(document.querySelector('.label span')).direction",
      ),
      "rtl",
    );
    console.log("Language selection and RTL labels passed");
    console.log("Settings, overlay and offline error passed");
    // Use real settings IPC in this isolated profile. No custom server is contacted.
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    await run(
      '$("model").value="@org/vision+local";$("autoListen").checked=true;save(false)',
    );
    await check(
      '$("settings").hidden && $("activeModel").textContent.includes("@org/vision+local")',
    );
    await run("openSettings()");
    await check('$("autoListen").checked && $("key").disabled');
    await run('$("baseUrl").value+="/";$("baseUrl").oninput()');
    assert(await run('$("autoListen").checked && $("key").disabled'));
    await run(
      '$("baseUrl").value="https://gateway.example.com/other/v1";$("baseUrl").oninput()',
    );
    assert(
      await run(
        '!$("autoListen").checked && $("autoListen").disabled && !$("key").disabled',
      ),
    );
    await run(
      '$("key").value="unsaved";$("baseUrl").value="http://127.0.0.1:8081/v1/";$("baseUrl").oninput()',
    );
    assert.equal(await run('$("key").value'), "");
    await run('$("rescan").click()');
    await check('canSpeak() && modelId()==="@org/vision+local"');
    await run("save(false)");
    await run("openSettings()");
    assert(
      await run(
        '!$("autoListen").checked && !$("autoListen").disabled && !$("key").disabled',
      ),
    );
    assert.equal(await run('$("baseUrl").value'), "http://127.0.0.1:8081/v1");
    await run('$("back").click()');
    console.log(
      "Custom gateway validation, credential isolation and keyless save passed",
    );
    // Exercise video, downsampling, cropping and recording without capturing the user's desktop.
    bar.hide();
    const proof = await run(`(async()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')
      const timer=setInterval(()=>{
        ctx.fillStyle='#fff';ctx.fillRect(0,0,1920,1080)
        ctx.fillStyle='#000';ctx.fillRect(0,0,100,100)
        for(let i=0;i<8;i++)ctx.fillRect(600+(i%4)*80,500+(i>>2)*80,24,24)
      },40)
      setTimeout(()=>clearInterval(timer),2000)
      return canvas.captureStream(24)
    }
    const frame=await media('frame')
    const icons=await media('shapes',{skip:[],texts:[]})
    const list=icons.flat(2).map((s,i)=>({...s,id:2001+i}))
    const tagged=await media('frame',{marks:[],shapes:list})
    const crop=await media('crop',{x:0,y:0,w:500,h:500})
    const data=await media('record',1)
    release()
    return [frame.slice(0,15),crop.slice(0,14),data.byteLength,icons.map(g=>g.map(r=>r.length)),icons[0]?.[1]?.[2],tagged!==frame]
  })()`);
    bar.showInactive();
    assert.equal(proof[0], "data:image/jpeg");
    assert.equal(proof[1], "data:image/png");
    assert(proof[2] > 100);
    // Icons that are only pixels: two rows of four, with exact centers.
    assert.deepEqual(proof[3], [[4, 4]]);
    assert(Math.abs(proof[4].x - (772 / 1920) * 1000) < 1);
    assert(Math.abs(proof[4].y - (592 / 1080) * 1000) < 1.5);
    assert(proof[5]);
    // Route a synthetic screenshot through the real command without replacing
    // the user's clipboard. Verify the PNG carried by Electron's ClipboardItem.
    // This test records a canvas. Keep actual pointer and keyboard activity
    // on the developer's desktop out of this isolated media check.
    const originalCursor = screen.getCursorScreenPoint;
    const driver =
      process.platform === "linux" ? null : require("../app/native");
    const originalTyping = driver?.typing;
    const originalWrite = clipboard.write;
    let items;
    const intercept = async (entries) => {
      items = entries;
    };
    try {
      assert.equal(typeof originalWrite, "function");
      // Exercise the actual action guard with simulated controller drift.
      let offset = 12;
      let firstRead = true;
      screen.getCursorScreenPoint = () => {
        const x = firstRead ? 1 : 1 + offset;
        firstRead = false;
        return { x, y: 1 };
      };
      if (driver) driver.typing = () => false;
      clipboard.write = intercept;
      assert.equal(clipboard.write, intercept);
      bar.hide();
      await send("screenshot");
      await check('$("answer").textContent==="Screenshot copied"');
      const png = await items[0].getType("image/png");
      const bytes = Buffer.from(await png.arrayBuffer());
      assert.deepEqual(nativeImage.createFromBuffer(bytes).getSize(), {
        width: 1920,
        height: 1080,
      });
      firstRead = true;
      offset = 17;
      items = null;
      await send("screenshot");
      await check('$("answer").textContent==="Paused · You took control"');
      assert.equal(items, null);
      console.log(
        "Controller drift accepted and deliberate takeover stopped input",
      );
    } finally {
      screen.getCursorScreenPoint = originalCursor;
      if (driver) driver.typing = originalTyping;
      clipboard.write = originalWrite;
      bar.showInactive();
    }
    console.log("Screenshot clipboard item passed");
    // Exercise the actual main-process voice handler with a pending connection.
    // Microphone permission and media are synthetic, while window bounds and
    // renderer layout are the actual Electron/macOS implementations.
    const originalMicStatus = systemPreferences.getMediaAccessStatus;
    const originalTrusted = systemPreferences.isTrustedAccessibilityClient;
    try {
      process.env.GEMINI_API_KEY = "google-test";
      systemPreferences.getMediaAccessStatus = () => "granted";
      systemPreferences.isTrustedAccessibilityClient = () => false;
      await run(`sky.invoke("save", {
        provider:"gemini", model:"gemini-4-live",
        preferences:"", language:"en", autoListen:false
      })`);
      await run(`(async()=>{prefs=await sky.invoke("settings");
        setUiLanguage("en"); applyLanguage(prefs);
        const source=new AudioContext();
        const dest=source.createMediaStreamDestination();
        navigator.mediaDevices.getUserMedia=async()=>dest.stream;
        window.pendingVoice=beginVoice();})()`);
      await check(
        'document.body.classList.contains("compact") && $("answer").textContent==="Connecting to Gemini Live…"',
      );
      const assertCompact = async (phase) => {
        const bounds = bar.getBounds();
        const area = screen.getPrimaryDisplay().workArea;
        // Small, so clicks beside the flower reach the app underneath.
        assert(
          bounds.width <= 200 && bounds.height <= 100,
          phase + JSON.stringify(bounds),
        );
        assert(
          Math.abs(bounds.x + bounds.width / 2 - area.x - area.width / 2) <= 1,
        );
        assert.equal(bounds.y, area.y + 4);
        assert.equal(bar.isResizable(), false);
        assert(
          await run(
            '["response","gear","identity"].every(id=>!$(id).offsetHeight)',
          ),
        );
        assert(
          await run(
            '$("voiceBloom").offsetHeight>0 && $("voiceCaption").offsetWidth>0',
          ),
        );
        // Stop is on screen with nothing in front of it.
        assert(
          await run(`(()=>{const b=$("taskStop").getBoundingClientRect();
            return b.left>=0 && b.right<=innerWidth && b.bottom<=innerHeight &&
              document.elementFromPoint(b.x+b.width/2,b.y+b.height/2).closest("#taskStop")===$("taskStop")})()`),
        );
        logTiming("Compact voice " + phase, bounds);
      };
      await assertCompact("connecting");
      // The connection starts a moment after the compact bar appears.
      for (let i = 0; i < 40 && !finishVoiceConnection; i++) await wait(50);
      assert.equal(typeof finishVoiceConnection, "function");
      finishVoiceConnection();
      await run("window.pendingVoice");
      await check('voice && $("answer").textContent==="Listening…"');
      // This week's use shows under the name for a moment, with room for it.
      await check(
        '$("usageText").textContent==="Weekly usage · 0 min" && $("usage").offsetHeight>0',
      );
      await wait(100);
      assert(
        await run('$("usage").getBoundingClientRect().bottom<=innerHeight'),
      );
      await run('showUsage("")');
      await wait(100);
      await assertCompact("listening");
      // The task's name, a dropped connection, a note that waits for an answer
      // and a long wait that ends when the user speaks.
      session.setTitle("Resume AWS project");
      await check('$("voiceCaption").textContent==="Resume AWS project"');
      session.status("Reconnecting…");
      await check(
        '$("voiceCaption").textContent==="Reconnecting…" && $("voiceBloom").classList.contains("resting")',
      );
      session.status("Working…");
      await check(
        '$("voiceCaption").textContent==="Resume AWS project" && $("voiceCaption").classList.contains("shimmer")',
      );
      const note = () =>
        overlay.webContents.executeJavaScript(
          `(()=>{const n=document.getElementById("sky-caption");
            return n.classList.contains("visible")?n.innerText.trim():""})()`,
        );
      await session.act([
        { action: "say", text: "Press Enter in the terminal." },
      ]);
      await wait(700);
      assert.equal(await note(), "Press Enter in the terminal.");
      const waited = performance.now();
      const long = session.act([{ action: "wait", seconds: 30 }]);
      await wait(300);
      session.wake();
      assert.match(String(await long), /user said something/);
      assert(performance.now() - waited < 3000);
      if (process.platform === "win32")
        assert.match(
          String(
            await session.act([
              { action: "wait", seconds: 2, until: "zxqv never here 8841" },
            ]),
          ),
          /was not on screen after 2 s/,
        );
      assert.equal(await note(), "Press Enter in the terminal.");
      assert(overlay.isVisible());
      session.status("Thinking…");
      await wait(200);
      assert.equal(await note(), "");
      session.setTitle("Test");
      session.done("Listening…");
      await check('!$("voiceCaption").classList.contains("shimmer")');
      let resizeCount = 0;
      const resized = () => resizeCount++;
      ipcMain.on("resize", resized);
      try {
        await run('status("Long response ".repeat(100)); refresh();');
        await wait(100);
        assert.equal(resizeCount, 0, "compact renderer sent resize IPC");
        ipcMain.emit("resize", {}, 600);
        screen.emit("display-metrics-changed", {}, screen.getPrimaryDisplay(), [
          "workArea",
        ]);
        await wait(100);
        await assertCompact("after response and display change");
      } finally {
        ipcMain.removeListener("resize", resized);
      }
      // The flower unfolds into the bar and back around the same middle.
      await run("unfold(true)");
      await check('$("prompt").offsetWidth>0 && !$("voiceBloom").offsetWidth');
      await wait(100);
      const wide = bar.getBounds();
      const middle = screen.getPrimaryDisplay().workArea;
      assert(wide.width >= 260 && wide.width <= 300, JSON.stringify(wide));
      assert(
        Math.abs(wide.x + wide.width / 2 - middle.x - middle.width / 2) <= 1,
      );
      await run('$("fold").click()');
      await wait(100);
      await assertCompact("folded");
      await run('$("taskStop").click()');
      await check('!voice && !document.body.classList.contains("compact")');
      assert.equal(bar.getBounds().width, 480);
      assert.equal(
        bar.getBounds().y,
        screen.getPrimaryDisplay().workArea.y + 12,
      );
      console.log(
        "Compact voice connection, listening, display changes and Stop passed",
      );
    } finally {
      delete process.env.GEMINI_API_KEY;
      systemPreferences.getMediaAccessStatus = originalMicStatus;
      systemPreferences.isTrustedAccessibilityClient = originalTrusted;
    }
    // Test launch and teardown with a synthetic microphone and no external provider.
    ipcMain.removeHandler("voice");
    let rate = 24000;
    ipcMain.handle("voice", async () => {
      await run(`(()=>{
        const source=new AudioContext()
        const dest=source.createMediaStreamDestination()
        navigator.mediaDevices.getUserMedia=async()=>dest.stream
      })()`);
      return { capture: false, rate };
    });
    // Persist the opt-in, then reload the actual renderer to test cold initialization.
    await run(
      'sky.invoke("save",{provider:"chatgpt",model:"test-model",preferences:"",language:"auto",autoListen:true})',
    );
    const loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await check('voice && $("state").textContent==="Listening"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    console.log("Automatic listening with synthetic audio and Stop passed");
    // Simulate a worklet rejecting after Stop and a successful restart.
    await run(`{
      const original = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function () {
        AudioWorklet.prototype.addModule = original;
        return new Promise((_,reject)=>{ window.abortOld = () => reject(Error("stale worklet")); });
      };
      window.oldStart = beginVoice(); void 0;
    }`);
    await check('typeof window.abortOld==="function"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    await run("beginVoice()");
    await run("window.abortOld(); window.oldStart");
    await run('sky.invoke("settings")');
    await check('voice && stream && context?.state==="running"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    // Exercise both Live sample rates through the actual renderer worklet.
    for (const [provider, sampleRate] of [
      ["gemini", 16000],
      ["routerlive", 24000],
    ]) {
      rate = sampleRate;
      const block = new Promise((resolve) =>
        ipcMain.once("audio", (_, data) => resolve(data.byteLength)),
      );
      await run(`prefs.provider="${provider}";beginVoice()`);
      await check('voice && $("state").textContent==="Sharing mic + screen"');
      assert.equal(await block, (rate / 50) * 2);
      await run('$("stop").click()');
      await check("!voice && !stream && !context");
    }
    console.log("Gemini Live indicators, PCM rates and Stop passed");
    ipcMain.removeHandler("permissions");
    let mic = "allow";
    let prompts = 0;
    ipcMain.handle("permissions", (_, action) => {
      if (action === "mic") {
        prompts++;
        mic = "ready";
      }
      return { input: "ready", screen: "ready", mic, detail: "Test device" };
    });
    await run(
      'prefs.platform="darwin"; $("settings").hidden=false; tabs("Permissions")',
    );
    await check(
      '!$("micRow").hidden && $("micPerm").textContent.includes("Allow")',
    );
    await run('$("checkAll").click()');
    await check('$("micPerm").textContent.includes("Ready")');
    assert.equal(prompts, 1);
    mic = "settings";
    await run('window.dispatchEvent(new Event("focus"))');
    await check(
      '$("micPerm").textContent.includes("Settings") && !$("micPerm").disabled',
    );
    assert.equal(prompts, 1);
    console.log("Microphone permission request and revocation refresh passed");
    await run(
      'setUiLanguage("ko-KR"); applyLanguage(prefs); refreshVoice(); refreshPermissions()',
    );
    await check(
      'document.documentElement.lang==="ko" && $("micPerm").textContent==="설정 ↗"',
    );
    assert.equal(await run('$("micRow").hidden'), false);
    assert.equal(await run('$("prompt").placeholder'), "컴퓨터 제어");
    assert.equal(
      await run(
        '$("provider").querySelector("option[value=custom]").textContent',
      ),
      "OpenAI 호환 API",
    );
    console.log("Korean settings and microphone recovery passed");
    console.log("Synthetic capture, crop and recording passed");
    app.exit(process.exitCode || 0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
