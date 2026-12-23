const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording;
let idlePrompt = defaultPrompt;
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  idlePrompt =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  refresh();
}
let voice = false,
  compact = false,
  busy = false,
  sessionState = "idle",
  confirming = null,
  confirmTick = null,
  // What Opensky is working on, in a few words. It stays until the next task.
  taskTitle = "",
  // A passing state that replaces the title, such as "Reconnecting…".
  linkText = "",
  hintText = "",
  hintTimer = null,
  usageText = "",
  usageTimer = null,
  livePhase = "idle",
  starting = false,
  // Whether the flower is unfolded into the bar you can type in.
  unfolded = false,
  stream,
  context,
  recorder,
  display,
  opening,
  version = 0;
const video = document.createElement("video");
video.muted = true;
// The window covers only what is drawn, so clicks beside the flower reach the
// app underneath.
const parts = ["voiceBloom", "task", "hint", "usage", "confirm"].map($);
parts.push(document.querySelector("main"));
let lastSize = "";
function fit() {
  const seen = parts.filter((el) => el.offsetHeight);
  if (!seen.length) return;
  const bottom = Math.max(...seen.map((el) => el.offsetTop + el.offsetHeight));
  if (!document.body.classList.contains("compact")) {
    lastSize = "";
    sky.send("resize", bottom + 22);
    return;
  }
  // Steps of 12 keep the window still while a title changes by a letter.
  const wide = Math.max(...seen.map((el) => el.offsetWidth)) + 36;
  const size = [Math.ceil(wide / 12) * 12, bottom + 16];
  if (String(size) === lastSize) return;
  lastSize = String(size);
  sky.send("compactSize", ...size);
}
const watcher = new ResizeObserver(fit);
for (const el of parts) watcher.observe(el);
const stateText = {
  paused: "Paused · You have control",
  confirming: "Waiting for you",
};
function closeConfirm() {
  confirming = null;
  clearInterval(confirmTick);
  $("confirm").hidden = true;
  refresh();
}
function answerConfirm(choice) {
  if (!confirming) return;
  sky.send("confirm", confirming.id, choice);
  closeConfirm();
}
// Main owns the real timer. This only shows how long is left.
function showConfirm(request) {
  closeConfirm();
  confirming = request;
  // The detail can quote text from another app, so it is never parsed as HTML.
  $("confirmTitle").textContent = tr(request.title);
  $("confirmDetail").textContent = request.detail;
  $("confirmAllow").textContent = request.requiresApproval
    ? tr("Allow")
    : tr("Do it now");
  const ends = performance.now() + request.seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((ends - performance.now()) / 1000));
    $("confirmTimer").textContent = request.requiresApproval
      ? tr("Needs your approval")
      : tr("Continues in {seconds} s", { seconds: left });
  };
  tick();
  if (!request.requiresApproval) confirmTick = setInterval(tick, 200);
  // A click already on its way to another app must not land on Allow.
  $("confirmAllow").disabled = true;
  setTimeout(() => {
    if (confirming === request) $("confirmAllow").disabled = false;
  }, 500);
  $("confirm").hidden = false;
  refresh();
}
$("confirmCancel").onclick = () => answerConfirm("cancel");
$("confirmAllow").onclick = () => answerConfirm("allow");
// New text fades in without layout or clip-path flicker.
function setCaption(node, text) {
  node.textContent = text;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.animate([{ opacity: 0.25 }, { opacity: 1 }], {
    duration: 180,
    easing: "ease-out",
  });
}
function narrow(pill, from) {
  return pill.animate(
    [{ minWidth: `${from}px` }, { minWidth: getComputedStyle(pill).minWidth }],
    { duration: 300, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" },
  );
}
// A submitted command melts away and drops out of the bar as a small flower.
function sendOff(text) {
  const ghost = $("ghost");
  ghost.textContent = text;
  for (const node of [ghost, $("drop")]) {
    node.classList.remove("go");
    void node.getBoundingClientRect();
    node.classList.add("go");
  }
}
function refresh() {
  const text = !!input.value.trim();
  $("go").classList.toggle("text", text);
  $("go").classList.toggle("voice", voice);
  $("go").title = text
    ? tr("Run command")
    : voice
      ? tr("End voice")
      : tr("Start voice");
  $("go").setAttribute("aria-label", $("go").title);
  const running = busy || voice || sessionState !== "idle";
  $("stop").hidden = !running;
  document.body.dataset.state = sessionState;
  $("state").textContent = stateText[sessionState]
    ? tr(stateText[sessionState])
    : voice
      ? prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm"
        ? tr("Sharing mic + screen")
        : wording?.listening || tr("Listening")
      : busy
        ? wording?.working || tr("Working")
        : "";
  $("identity").classList.toggle("listening", voice);
  const isCompact = (compact || voice) && $("settings").hidden;
  if (!isCompact) unfolded = false;
  const open = isCompact && (unfolded || text);
  const wasCompact = document.body.classList.contains("compact");
  if (isCompact && !wasCompact) {
    if (!text && document.activeElement === input) input.blur();
    document
      .querySelector("main")
      .getAnimations()
      .forEach((a) => a.cancel());
  }
  input.placeholder = isCompact
    ? tr(starting ? "Starting voice…" : "Talk or type")
    : idlePrompt;
  document.body.classList.toggle("compact", isCompact);
  document.body.classList.toggle("unfolded", open);
  document.body.classList.toggle("starting", starting);
  $("fold").hidden = !open;
  document.body.classList.toggle("draft", text);
  document.body.classList.toggle("active", !$("stop").hidden);
  const held = sessionState === "paused" || sessionState === "confirming";
  const vc = $("voiceCaption");
  // The pill names the task, never the single steps.
  const caption =
    linkText ||
    taskTitle ||
    (starting
      ? tr("Starting…")
      : busy
        ? wording?.working || tr("Working")
        : wording?.listening || tr("Listening"));
  if (caption !== vc.textContent) setCaption(vc, caption);
  vc.classList.toggle("shimmer", isCompact && !held && (busy || !!linkText));
  $("task").hidden = isCompact
    ? open && !taskTitle && !linkText
    : !taskTitle || !$("settings").hidden || !$("response").hidden;
  $("taskStop").hidden = !isCompact || open;
  const hint =
    sessionState === "paused"
      ? tr(stateText.paused)
      : confirming
        ? ""
        : hintText;
  $("hintText").textContent = hint;
  $("hint").hidden = !isCompact || !hint;
  $("usage").hidden = !isCompact || !usageText || !!hint || !!confirming;
  const bloom = $("voiceBloom");
  bloom.classList.toggle("speaking", livePhase === "speaking");
  bloom.classList.toggle("working", busy);
  bloom.classList.toggle("resting", !!linkText || starting);
  bloom.classList.toggle("error", livePhase === "error");
}
function hint(text) {
  clearTimeout(hintTimer);
  hintText = text || "";
  if (hintText)
    hintTimer = setTimeout(() => {
      hintText = "";
      refresh();
    }, 4000);
  refresh();
}
// "Weekly usage · 10%" under the task's name, for a moment.
function showUsage(text) {
  clearTimeout(usageTimer);
  usageText = text || "";
  $("usageText").textContent = usageText;
  if (usageText) usageTimer = setTimeout(() => showUsage(""), 15000);
  refresh();
}
function status(text) {
  $("response").hidden = !text;
  $("answer").textContent =
    wording && text === "Listening…"
      ? wording.listening + "…"
      : wording && text === "Done"
        ? wording.done
        : text;
  $("answer").scrollTop = $("answer").scrollHeight;
}
function fail(e) {
  status(
    e.message.replace(/^Error invoking remote method '[^']+': Error: /, ""),
  );
}
input.oninput = () => {
  refresh();
  sky.send("draft", !!input.value.trim());
  if (input.value.length === 1 && $("settings").hidden) sky.send("warm");
};
$("dismiss").onclick = () => status("");
function release() {
  version++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  shown = [];
  opening = null;
}
let playCtx = null,
  playMeter = null,
  playSinkId = "",
  nextPlayTime = 0;
const playingSources = new Set();
function stopAudioOut() {
  for (const src of playingSources) {
    try {
      src.stop();
    } catch {}
  }
  playingSources.clear();
  if (playCtx) nextPlayTime = playCtx.currentTime;
}
function playPcmChunks(chunks) {
  if (!Array.isArray(chunks) || !chunks.length) return;
  try {
    if (!playCtx || playCtx.state === "closed") {
      playCtx = new AudioContext({ sampleRate: 24000 });
      playMeter = playCtx.createAnalyser();
      playMeter.fftSize = 512;
      playMeter.connect(playCtx.destination);
      nextPlayTime = playCtx.currentTime;
      playSinkId = "";
    }
    const desiredSink = prefs?.speakerId || "";
    if (desiredSink !== playSinkId && typeof playCtx.setSinkId === "function") {
      playSinkId = desiredSink;
      playCtx.setSinkId(desiredSink).catch(() => {
        if (desiredSink) playCtx.setSinkId("").catch(() => {});
        playSinkId = "";
      });
    }
    if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
    for (const chunk of chunks) {
      if (!chunk?.data) continue;
      const bin = atob(chunk.data);
      const len = bin.length >> 1;
      if (!len) continue;
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const view = new DataView(bytes.buffer);
      const rate = chunk.rate || 24000;
      const buf = playCtx.createBuffer(1, len, rate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
      const src = playCtx.createBufferSource();
      src.buffer = buf;
      src.connect(playMeter);
      const startAt = Math.max(playCtx.currentTime + 0.015, nextPlayTime);
      src.start(startAt);
      nextPlayTime = startAt + buf.duration;
      playingSources.add(src);
      src.onended = () => playingSources.delete(src);
    }
  } catch {}
}
function reset() {
  stopAudioOut();
  release();
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = busy = compact = false;
  sessionState = "idle";
  closeConfirm();
  linkText = "";
  hintText = "";
  showUsage("");
  starting = false;
  livePhase = "idle";
  refresh();
}
async function startVoice(automatic) {
  const v = version;
  starting = true;
  let session;
  try {
    session = await sky.invoke("voice", automatic);
  } finally {
    if (v === version) starting = false;
  }
  if (v !== version || !session) return;
  voice = true;
  refresh();
  if (session.nativeMic) {
    if (v === version && session.capture) await capture();
    return;
  }
  const audio = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
  };
  const micId = session.micId || prefs?.micId || "";
  let mic;
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: micId ? { ...audio, deviceId: { exact: micId } } : audio,
    });
  } catch (e) {
    if (
      !micId ||
      (e?.name !== "OverconstrainedError" && e?.name !== "NotFoundError")
    )
      throw e;
    mic = await navigator.mediaDevices.getUserMedia({ audio });
  }
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  stream.getAudioTracks()[0].onended = () => {
    if (stream === mic) sky.send("stop");
  };
  context = new AudioContext({ sampleRate: session.rate || 24000 });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.port.onmessage = (e) => {
    if (voice && v === version) {
      sky.send("audio", e.data);
      hear(e.data);
    }
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
}
// The four bars beside "Talk or type" rise with your voice.
const bars = document.querySelectorAll(".waves i");
let heard = 0;
let heardFrames = 0;
function hear(buffer) {
  if (!document.body.classList.contains("unfolded")) return;
  const samples = new Int16Array(buffer);
  let sum = 0;
  for (const s of samples) sum += s * s;
  const level = Math.min(1, Math.sqrt(sum / (samples.length || 1)) / 5000);
  heard += (level - heard) * (level > heard ? 0.6 : 0.2);
  if (++heardFrames % 3) return;
  bars.forEach((bar, i) => {
    const lift = heard * (0.7 + 0.3 * Math.sin(heardFrames * 0.7 + i * 1.9));
    bar.style.transform = `scaleY(${(0.2 + 0.8 * lift).toFixed(2)})`;
  });
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("settings").hidden) return;
  if (input.value.trim()) {
    sky.send("command", input.value);
    const width = document.querySelector("main").offsetWidth;
    sendOff(input.value);
    input.value = "";
    narrow(document.querySelector("main"), width);
    sky.send("draft", false);
    refresh();
  } else if (voice) sky.send("stop");
  else await beginVoice();
};
async function beginVoice(automatic = false) {
  const requested = version;
  try {
    if (!prefs?.onboarded) {
      await openSettings();
      return;
    }
    await startVoice(automatic);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send("stop");
    setTimeout(() => fail(e), 60);
  }
}
$("stop").onclick = $("taskStop").onclick = () => sky.send("stop");
function unfold(open) {
  unfolded = open;
  if (!open) input.value = "";
  refresh();
  if (open) input.focus();
  else sky.send("fold");
}
$("fold").onclick = () => unfold(false);
// A click unfolds the flower into the bar, and a drag moves it.
$("voiceBloom").onpointerdown = (e) => {
  if (e.button) return;
  const from = { x: e.screenX, y: e.screenY };
  let moved = false;
  $("voiceBloom").setPointerCapture(e.pointerId);
  $("voiceBloom").onpointermove = (m) => {
    const dx = m.screenX - from.x;
    const dy = m.screenY - from.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    if (!moved) sky.send("drag", "start");
    moved = true;
    sky.send("drag", dx, dy);
  };
  $("voiceBloom").onpointerup = $("voiceBloom").onpointercancel = (up) => {
    $("voiceBloom").onpointermove = $("voiceBloom").onpointerup = null;
    $("voiceBloom").onpointercancel = null;
    if (!moved && up.type === "pointerup") unfold(true);
  };
};
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (!$("settings").hidden) $("back").click();
    else if (unfolded) unfold(false);
    // On Windows, Escape in this text box never counts toward stopping.
    else if (
      prefs?.platform !== "win32" ||
      (!busy && !voice && sessionState === "idle")
    )
      sky.send("hide");
  }
};
function capture() {
  if (display?.getVideoTracks()[0]?.readyState === "ended") {
    display = null;
    video.srcObject = null;
    opening = null;
  }
  if (opening) return opening;
  const v = version;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== version) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
const frameCanvas = document.createElement("canvas");
// The last few pictures the model was shown, in gray, to notice when the screen
// moved before a click. They never leave memory.
let shown = [];
function grayFrame(c, ctx) {
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  const gray = new Uint8Array(c.width * c.height);
  for (let i = 0, k = 0; i < gray.length; i++, k += 4)
    gray[i] = (data[k] * 3 + data[k + 1] * 6 + data[k + 2]) / 10;
  return { data: gray, w: c.width, h: c.height };
}
function aim(now, arg) {
  // The model answers about a picture it has already looked at for a moment.
  const at = performance.now();
  const seen = shown.findLast((f) => at - f.at > 350) || shown[0];
  const x = (arg.x * now.w) / 1000;
  const y = (arg.y * now.h) / 1000;
  const move = steady.shift(seen, now, x, y) || { dx: 0, dy: 0 };
  const px = x + move.dx;
  const py = y + move.dy;
  const icon = steady.mark(now, px, py);
  const unit = (p) => ({ x: (p.x * 1000) / now.w, y: (p.y * 1000) / now.h });
  return {
    ...unit({ x: px, y: py }),
    moved: !!(move.dx || move.dy),
    changed: !!move.changed,
    icon: icon && unit(icon),
  };
}
async function waitForVideoFrame(timeoutMs = 1000) {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0)
    return;
  await new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", onReady);
      resolve();
    };
    const onReady = () => {
      if (
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      )
        done();
    };
    const timer = setTimeout(() => {
      video.removeEventListener("loadeddata", onReady);
      reject(Error("Screen capture frame not ready."));
    }, timeoutMs);
    video.addEventListener("loadeddata", onReady);
  });
}
async function media(kind, arg) {
  await capture();
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  await waitForVideoFrame();
  const { videoWidth: w, videoHeight: h } = video;
  const isRegion = kind === "crop" || kind === "zoom";
  const c =
    isRegion || kind === "aim" || kind === "shapes"
      ? document.createElement("canvas")
      : frameCanvas;
  const r = isRegion ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const rawW = (w * r.w) / 1000;
  const rawH = (h * r.h) / 1000;
  const scale =
    kind === "crop"
      ? 1
      : kind === "zoom"
        ? Math.min(1, 1200 / Math.max(1, rawW, rawH))
        : Math.min(1, 1680 / Math.max(1, w, h));
  const width = Math.max(1, Math.round(rawW * scale));
  const height = Math.max(1, Math.round(rawH * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  const ctx = c.getContext("2d", { willReadFrequently: !isRegion });
  ctx.drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    rawW,
    rawH,
    0,
    0,
    c.width,
    c.height,
  );
  if (kind === "aim") return aim(grayFrame(c, ctx), arg);
  if (kind === "shapes") return drawnShapes.find(grayFrame(c, ctx), arg);
  if (kind === "frame")
    shown = [
      ...shown.slice(-2),
      { ...grayFrame(c, ctx), at: performance.now() },
    ];
  if (kind === "zoom") {
    pictureNotes.rulers(c, ctx, r);
    pictureNotes.tags(c, ctx, r);
    return c.toDataURL("image/jpeg", 0.9);
  }
  if (kind === "frame" && arg) {
    pictureNotes.marks(c, ctx, arg.marks);
    pictureNotes.tags(c, ctx, { ...r, shapes: arg.shapes });
  }
  return kind === "crop" ? c.toDataURL() : c.toDataURL("image/jpeg", 0.82);
}
sky.on("ui", async (name, data) => {
  if (name === "updateProgress") {
    $("checkUpdates").disabled = !!data;
    $("updateStatus").textContent = data || tr("Updates from GitHub");
    return;
  }
  switch (name) {
    case "sessionState":
      sessionState = data;
      refresh();
      break;
    case "confirm":
      showConfirm(data);
      break;
    case "confirmClear":
      if (confirming?.id === data) closeConfirm();
      break;
    case "openSettings":
      if ($("settings").hidden) openSettings();
      break;
    case "compact":
      compact = !!data;
      refresh();
      break;
    case "caption":
      livePhase = data?.phase || (voice ? "listening" : "idle");
      refresh();
      break;
    case "title":
      taskTitle = data || "";
      refresh();
      break;
    case "link":
      linkText = data || "";
      refresh();
      break;
    case "hint":
      hint(data);
      break;
    case "usage":
      showUsage(data);
      break;
    case "glass":
      glass.show(data);
      break;
    case "setup":
      input.value = data;
      refresh();
      if ($("settings").hidden) $("gear").click();
      break;
    case "reconnect":
      if ($("settings").hidden) openSettings(null, true);
      break;
    case "model":
      displayModel(prefs.provider, data);
      break;
    case "focus":
      if (document.body.classList.contains("compact")) unfold(true);
      input.focus();
      break;
    case "status":
      status(data);
      break;
    case "busy":
      busy = data;
      refresh();
      break;
    case "reset":
      reset();
      break;
    case "release":
      release();
      break;
    case "cancel":
      stopAudioOut();
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "audioOut":
      playPcmChunks(data);
      break;
    case "audioStop":
      stopAudioOut();
      break;
    case "media":
      try {
        sky.send("result", data.id, await media(data.kind, data.arg));
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
input.focus();
