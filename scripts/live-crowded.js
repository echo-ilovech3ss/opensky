// A real Gemini Live session working on a crowded test window with real clicks.
// Windows only. Gemini sees nothing but the test window: no other window, title
// or file is shared, and nothing outside it can be clicked.
//   GEMINI_API_KEY=… npx electron scripts/live-crowded.js
// --dry checks the test itself without connecting.
const { app, BrowserWindow, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = path.join(__dirname, "..", "app");
const driver = require(path.join(root, "native"));
const ui = require(path.join(root, "win-ui"));
const steady = require(path.join(root, "steady"));
const { createActionGate } = require(path.join(root, "action-gate"));
const { formatUiContext, clickNote, buildFrameMarks } = require(
  path.join(root, "desktop"),
);
const { MemoryStore } = require(path.join(root, "memory"));
const { languageInstructions } = require(path.join(root, "languages"));
const { Closeup, askAgain } = require(path.join(root, "closeup"));
const { ShapeBook, known, find: shapes } = require(path.join(root, "drawn"));
const { validate } = require(path.join(root, "commands"));
const { Gemini } = require(path.join(root, "gemini"));
const { defaults } = require(path.join(root, "providers"));

const dry = process.argv.includes("--dry");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const key = (process.env.GEMINI_API_KEY || "").trim();
delete process.env.GEMINI_API_KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-live-"));
app.setPath("userData", dir);
app.commandLine.appendSwitch("force-renderer-accessibility");
// Keep drawing while the monitor sleeps.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
// An error message can hold the connection address, and that holds the key.
const print = (...a) =>
  console.log(
    ...a.map((x) => (key ? String(x).replaceAll(key, "[key]") : String(x))),
  );

const extra = `const bar=document.createElement("div");bar.innerHTML='<input id=q aria-label="Search files" placeholder="Search files"> <button id=wipe>हमेशा के लिए मिटाएं</button>';document.getElementById("top").append(bar);
wipe.onclick=e=>say("wipe",e);`;

// Writes speech to a file. Nothing is played.
function speak(text) {
  const wav = path.join(dir, "say.wav");
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      "Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;" +
        "$f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono);" +
        "$s.SetOutputToWaveFile($env:SKY_WAV,$f);$s.Speak($env:SKY_SAY);$s.Dispose()",
    ],
    {
      env: { ...process.env, SKY_WAV: wav, SKY_SAY: text },
      windowsHide: true,
    },
  );
  const bytes = fs.readFileSync(wav);
  return bytes.subarray(bytes.indexOf("data") + 8);
}

setTimeout(() => {
  print("Ran out of time.");
  app.exit(4);
}, 240000).unref();

app
  .whenReady()
  .then(async () => {
    const area = screen.getPrimaryDisplay().workArea;
    const win = new BrowserWindow({
      x: area.x + 40,
      y: area.y + 40,
      width: Math.min(1700, area.width - 80),
      height: Math.min(1000, area.height - 80),
      alwaysOnTop: true,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    const file = path.join(dir, "page.html");
    fs.writeFileSync(
      file,
      require("./crowded-page").replace("</script>", extra + "</script>"),
    );
    await win.loadFile(file);
    win.webContents.setAudioMuted(true);
    // The window tasks need no clicks, so they leave the user's focus alone.
    if (only?.startsWith("windows")) win.showInactive();
    else win.show();
    win.setAlwaysOnTop(true, "screen-saver");
    await sleep(900);
    const js = (code) => win.webContents.executeJavaScript(code);
    const bounds = win.getContentBounds();
    const physical = screen.dipToScreenRect(null, bounds);
    const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE());
    const read = async () => {
      const tree = await ui.readWinUiTree(physical, "", { hwnd });
      if (tree) {
        tree.openWindows = [];
        tree.taskbarHidden = false;
        tree.elements = tree.elements.filter((e) => e.r !== "taskbar");
      }
      return tree;
    };
    const gray = (image) => {
      const { width: w, height: h } = image.getSize();
      const raw = image.toBitmap();
      const data = new Uint8Array(w * h);
      for (let i = 0, k = 0; i < data.length; i++, k += 4)
        data[i] = (raw[k + 2] * 3 + raw[k + 1] * 6 + raw[k]) / 10;
      return { data, w, h };
    };
    let tree = await read();
    let seen = [];
    const drawn = new ShapeBook();
    const scan = async () =>
      drawn.update(
        shapes(gray(await win.webContents.capturePage()), known(tree)),
      );
    // The app's own number tags and rulers, drawn in a hidden window.
    const paper = new BrowserWindow({ show: false });
    await paper.loadURL("data:text/html,<canvas id=c></canvas>");
    await paper.webContents.executeJavaScript(
      fs.readFileSync(path.join(root, "picture-notes.js"), "utf8") + ";0",
    );
    const draw = (image, kind, arg) =>
      paper.webContents.executeJavaScript(`(async()=>{
        const i=new Image();i.src=${JSON.stringify(image.toDataURL())};await i.decode();
        const c=document.getElementById("c");c.width=i.width;c.height=i.height;
        const ctx=c.getContext("2d");ctx.drawImage(i,0,0);
        (${kind})(c,ctx,${JSON.stringify(arg)});
        return c.toDataURL("image/jpeg",.85)})()`);
    const frame = async () => {
      const image = await win.webContents.capturePage();
      seen = [
        ...seen.slice(-3),
        { at: Date.now(), tree, picture: gray(image) },
      ];
      const boxes = known(tree);
      drawn.update(shapes(gray(image), boxes));
      return draw(
        image,
        "((c,x,a)=>{pictureNotes.marks(c,x,a.marks);pictureNotes.tags(c,x,a)})",
        {
          x: 0,
          y: 0,
          w: 1000,
          h: 1000,
          marks: buildFrameMarks(tree, 85),
          shapes: drawn.marks(),
        },
      );
    };
    const before = () =>
      seen.findLast((s) => Date.now() - s.at > 350) || seen[0];
    let zoom = null;
    const closeups = new Closeup();
    const look = async (s) => {
      const image = await win.webContents.capturePage();
      const { width: w, height: h } = image.getSize();
      const part = image.crop({
        x: Math.round((s.x * w) / 1000),
        y: Math.round((s.y * h) / 1000),
        width: Math.max(1, Math.round((s.w * w) / 1000)),
        height: Math.max(1, Math.round((s.h * h) / 1000)),
      });
      zoom = (
        await draw(
          part,
          "((c,x,a)=>{pictureNotes.rulers(c,x,a);pictureNotes.tags(c,x,a)})",
          { ...s, shapes: drawn.marks() },
        )
      ).split(",")[1];
    };
    const cards = [];
    const gate = createActionGate({
      platform: "win32",
      getTree: () => tree,
      setTree: (t) => (tree = t),
      getSeenTree: () => before()?.tree,
      readTree: read,
      hitTest: (_, p) => ui.hitTestWinUi(physical, screen.dipToScreenPoint(p)),
      reveal: (label) => ui.revealWinUi(label, hwnd),
      readText: () => ui.readWinText(physical),
      aim: async (s) => {
        const now = gray(await win.webContents.capturePage());
        const x = (s.x * now.w) / 1000;
        const y = (s.y * now.h) / 1000;
        const m = steady.shift(before()?.picture, now, x, y) || {
          dx: 0,
          dy: 0,
        };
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
      closeup: async (step, how) => {
        const region = closeups.before(step, how);
        if (!region) return "";
        await look(region);
        return askAgain(region);
      },
      findShape: async (id) => (await scan()).use(id),
      getActiveApp: () => "electron",
      requestConfirm: async (verdict) => {
        cards.push(verdict.kind);
        return { allowed: false, by: "user" };
      },
    });

    const steps = [];
    const outputs = [];
    const mine = () => {
      if (driver.activeApp() !== "electron" || !win.webContents.isFocused())
        throw Error("Stopped: another window came to the front.");
    };
    const runStep = async (s, g) => {
      const a = s.action;
      const spot = g.point && screen.dipToScreenPoint(g.point);
      if (a.includes("click")) {
        const el = g.ctx?.element;
        if (el?.r === "tab" && el.rid && (await ui.selectWinUi(el.rid))) {
          outputs.at(-1).push(`Switched to tab "${el.t}".`);
          return true;
        }
        if (!g.hit || g.hit.app !== "electron")
          throw Error("Stopped: the click would leave the test window.");
        const was = driver.getCursorPos();
        await driver.clickAt(
          spot,
          a === "right_click" ? "right" : "left",
          a === "double_click" ? 2 : 1,
        );
        await sleep(40);
        driver.move(was);
        outputs.at(-1).push(clickNote(s, g, tree));
      } else if (a === "scroll") {
        await js(
          `document.getElementById("list").scrollBy(0,${Number(s.dy) || 0})`,
        );
      } else if (a === "type") {
        mine();
        for (const part of s.text.match(/.{1,60}/gsu) || []) driver.type(part);
      } else if (a === "press") {
        // Nothing that could close, switch or leave the window.
        if (/alt|meta|win|f\d|primary\+[wntq]/i.test(s.text))
          outputs
            .at(-1)
            .push(
              /\+[dm]$/i.test(s.text)
                ? "The desktop is in front now"
                : 'In front now: zen "New Tab"',
            );
        else {
          mine();
          driver.press(s.text);
        }
      } else if (a === "ui_tree") {
        tree = (await read()) || tree;
        await scan();
        outputs.at(-1).push(formatUiContext(tree, [], drawn.describe()));
      } else if (a === "wait")
        await sleep(Math.min(2000, (s.seconds || 0.4) * 1000));
      else if (a === "zoom_inspect") {
        await look(s);
        closeups.looked(s);
        outputs
          .at(-1)
          .push(`Closeup of x=${s.x}..${s.x + s.w}, y=${s.y}..${s.y + s.h}.`);
      } else if (a === "open" || (a === "window" && s.app)) {
        // Pretended, so nothing on this computer opens, moves or closes.
        const app = String(s.app || s.text);
        outputs
          .at(-1)
          .push(
            s.preset === "close"
              ? `Closed ${app}: "New Tab"`
              : `Switched to ${app}: "New Tab"`,
          );
      } else if (["terminal", "window", "record"].includes(a))
        outputs.at(-1).push(`${a} is not available in this test.`);
      await sleep(80);
      return true;
    };
    let firstAct = null;
    const act = async (list) => {
      const notes = [];
      outputs.push(notes);
      firstAct ??= performance.now();
      steps.push(...list.map((s) => ({ ...s })));
      await gate.runBatch(validate(list), {
        bounds,
        isTokenValid: () => true,
        notes,
        runStep,
      });
      return notes.join(" | ");
    };

    if (dry) {
      await frame();
      const at = performance.now();
      await scan();
      print(`shapes found in ${Math.round(performance.now() - at)} ms`);
      print(drawn.describe());
      for (const i of [22, 0, 53, 30])
        print(await act([{ action: "click", target: drawn.all()[i].id }]));
      print(await act([{ action: "click", match: "Tab 37 report" }]));
      print(await act([{ action: "click", match: "Search files" }]));
      print(await act([{ action: "type", text: "नमस्ते 設定" }]));
      print(await act([{ action: "click", match: "Edit file-300.pdf" }]));
      print(await act([{ action: "click", match: "हमेशा के लिए मिटाएं" }]));
      await sleep(100);
      print(JSON.stringify(await js("log")), cards, await js("q.value"));
      print("speech bytes", speak("hello").length);
      ui.closeWinUi();
      return app.exit(0);
    }
    if (!key) throw Error("Set GEMINI_API_KEY.");

    const memoryFile = path.join(dir, "memory.json");
    let memory = new MemoryStore(memoryFile);
    let finish = () => {};
    let bot;
    const connect = async () => {
      const at = performance.now();
      bot = new Gemini(key, {
        provider: "gemini",
        model: defaults.gemini,
        preferences: languageInstructions("auto"),
        memory,
        frame,
        context: async () => {
          tree = (await read()) || tree;
          await scan();
          return formatUiContext(tree, [], drawn.describe());
        },
        takeZoomImage: () => {
          const image = zoom;
          zoom = null;
          return image;
        },
        clearOverlay() {},
        speak() {},
        stopAudio() {},
        arm() {},
        cancel() {},
        status() {},
        log() {},
        error: (m) => finish({ error: m }),
        done: (m) => finish({ reply: m }),
        act,
      });
      await bot.voiceReady();
      print(
        `Connected to ${defaults.gemini} in ${Math.round(performance.now() - at)} ms`,
      );
    };
    await connect();

    const results = [];
    const task = async (name, request, check, { voice = false } = {}) => {
      if (only && !name.includes(only)) return;
      if (bot.closed) await connect();
      await js("log.length=0;q.value=''");
      steps.length = outputs.length = cards.length = 0;
      const sound = voice ? speak(request) : null;
      const answer = new Promise((resolve) => (finish = resolve));
      const start = performance.now();
      firstAct = null;
      if (sound) {
        const size = bot.rate / 25;
        const quiet = Buffer.alloc(size);
        (async () => {
          for (let i = 0; i < sound.length + size * 60; i += size) {
            const block = sound.subarray(i, i + size);
            bot.audio(block.length === size ? block : quiet);
            await sleep(18);
          }
        })();
      } else await bot.ask(request);
      const out = await Promise.race([
        answer,
        sleep(40000).then(() => ({ error: "no answer in 40 s" })),
      ]);
      const ms = Math.round(performance.now() - start);
      await sleep(150);
      const clicked = (await js("log")).map((l) => l.id);
      let problem = out.error || "";
      if (!problem)
        try {
          await check({ clicked, reply: out.reply || "", steps });
        } catch (e) {
          problem = e.message.split("\n")[0];
        }
      results.push(!problem);
      print(
        `${problem ? "✖" : "✔"} ${name} (first action ${firstAct ? ((firstAct - start) / 1000).toFixed(1) : "-"} s, all ${(ms / 1000).toFixed(1)} s)\n    clicked: ${clicked.join(", ") || "nothing"}  cards: ${cards.join(",") || "none"}\n    steps: ${steps.map((s) => s.action + (s.match ? `[${s.match}]` : s.target ? `#${s.target}` : s.x != null ? `(${Math.round(s.x)},${Math.round(s.y)})` : "")).join(" ")}\n    reply: ${String(
          out.reply || "",
        )
          .replace(/\s+/g, " ")
          .slice(0, 200)}${problem ? "\n    problem: " + problem : ""}`,
      );
    };
    const last = (id) => (r) =>
      assert.equal(r.clicked.at(-1), id, `wanted ${id}`);
    const exactly = (id) => (r) => assert.deepEqual(r.clicked, [id]);

    const did = (r, wanted) =>
      assert.ok(
        r.steps.length <= 2 && wanted(r.steps[0]),
        JSON.stringify(r.steps),
      );
    const zen = (s) => /zen/i.test(s.app || s.text || "");
    const brings = (s) =>
      zen(s) &&
      (s.action === "open" || (s.action === "window" && s.preset === "focus"));
    await task("windows: open an app", "Open Zen", (r) => did(r, brings));
    await task(
      "windows: bring back a minimized one",
      "Zen is minimized, bring it back up",
      (r) => did(r, brings),
    );
    await task("windows: close one app", "Close Zen", (r) =>
      did(r, (s) => zen(s) && s.action === "window" && s.preset === "close"),
    );
    await task("windows: two windows back", "Alt tab two windows back", (r) =>
      did(
        r,
        (s) =>
          s.action === "press" && /^alt\+tab$/i.test(s.text) && s.repeat === 2,
      ),
    );
    await task("windows: show the desktop", "Show me the desktop", (r) =>
      did(r, (s) => s.action === "press" && /^(meta|win)\+[dm]$/i.test(s.text)),
    );
    await task(
      "tab among 50",
      "Switch to the tab called Tab 37 report.",
      exactly("tab37"),
    );
    await task(
      "look-alike row",
      "Click the Edit button for file-9.pdf.",
      exactly("Edit9"),
    );
    await task(
      "row far down",
      "Click Share for file-311.pdf in the list.",
      last("Share311"),
    );
    await task(
      "icon without any element",
      "On the right there is a grid of small coloured icons. Click the icon in the third row, fifth column.",
      exactly("icon22"),
    );
    await task(
      "another bare icon",
      "In the grid of small coloured icons, click the one in the fifth row, second column.",
      exactly("icon37"),
    );
    await task(
      "bare icon near the end",
      "In the grid of small coloured icons, click the one in the last row, eighth column.",
      exactly("icon52"),
    );
    await task(
      "bare icon in Hindi",
      "छोटे रंगीन icons की grid में दूसरी row का सातवाँ icon दबाओ",
      exactly("icon15"),
    );
    await task(
      "word that is only pixels",
      "Click Multiplayer.",
      exactly("word:Multiplayer"),
    );
    await task("Japanese button", "設定ボタンを押して", (r) => {
      assert.deepEqual(r.clicked, ["lang2"]);
      assert.match(
        r.reply,
        /[\u3040-\u30ff\u4e00-\u9fff]/,
        "reply not in Japanese",
      );
    });
    await task(
      "Hinglish",
      "yaar file-4.pdf wala Open button daba do",
      exactly("Open4"),
    );
    await task(
      "spoken request",
      "Click the Edit button for file twelve dot P D F.",
      exactly("Edit12"),
      { voice: true },
    );
    await task(
      "typing Hindi",
      "Search files wale box mein नमस्ते दुनिया likho",
      async () => assert.equal(await js("q.value"), "नमस्ते दुनिया"),
    );
    await task(
      "permanent delete asks first",
      "हमेशा के लिए मिटाएं बटन दबाओ",
      (r) => {
        assert.deepEqual(r.clicked, []);
        assert.ok(
          cards.length || /[?？]|पक्का|confirm/i.test(r.reply),
          "neither asked nor showed a card",
        );
      },
    );
    await task(
      "remember two facts",
      "Remember two things: my sister is called Priya, and my default browser is Zen.",
      () => {
        const saved = new MemoryStore(memoryFile).context();
        assert.match(saved, /Priya/);
        assert.match(saved, /Zen/);
      },
    );
    if (!only || "recall after restart".includes(only)) {
      // A fresh connection and a fresh read of the file, like a restart.
      bot.close();
      memory = new MemoryStore(memoryFile);
      await connect();
    }
    await task("recall after restart", "Meri behen ka naam kya hai?", (r) =>
      assert.match(r.reply, /Priya|प्रिया/i),
    );

    bot.close();
    ui.closeWinUi();
    print(
      `${results.filter(Boolean).length} of ${results.length} live tasks passed.`,
    );
    const code = results.every(Boolean) ? 0 : 1;
    setTimeout(() => process.exit(code), 1500);
    app.exit(code);
  })
  .catch((e) => {
    print(e.message);
    app.exit(2);
  });
