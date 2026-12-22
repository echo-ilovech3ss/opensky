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
  liveCaption = "",
  livePhase = "idle",
  stream,
  context,
  recorder,
  display,
  opening,
  version = 0;
const video = document.createElement("video");
video.muted = true;
let lastCompactH = 124;
new ResizeObserver(() => {
  if (!document.body.classList.contains("compact")) {
    sky.send("resize", document.querySelector("main").offsetHeight + 32);
    return;
  }
  const mainH = document.querySelector("main").offsetHeight;
  const bloomH = $("voiceBloom")?.offsetHeight || 52;
  const nextH = Math.max(124, Math.min(360, Math.ceil(mainH + bloomH + 14)));
  if (Math.abs(nextH - lastCompactH) >= 4) {
    lastCompactH = nextH;
    sky.send("compactHeight", nextH);
  }
}).observe(document.querySelector("main"));
const stateText = {
  paused: "Paused · You have control",
  confirming: "Waiting for you",
};
function closeConfirm() {
  confirming = null;
  clearInterval(confirmTick);
  $("confirm").hidden = true;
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
}
$("confirmCancel").onclick = () => answerConfirm("cancel");
$("confirmAllow").onclick = () => answerConfirm("allow");
// New status text blurs in while the pill glides to its new width. Text that
// only grew, like live speech, stays still.
let pillGlide = null;
function setCaption(node, text) {
  const pill = document.querySelector("main");
  const grew = !!node.textContent && text.startsWith(node.textContent);
  const before = pill.getBoundingClientRect();
  pillGlide?.cancel();
  node.textContent = text;
  if (grew || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.animate(
    [
      { opacity: 0, filter: "blur(5px)" },
      { opacity: 1, filter: "blur(0)" },
    ],
    { duration: 240, easing: "ease-out" },
  );
  const after = pill.getBoundingClientRect();
  if (!before.width || before.height !== after.height) return;
  // Scaling the edges, not the width, keeps the text from wrapping mid-glide.
  const spare = (after.width - before.width) / 2;
  if (spare < -1) pillGlide = narrow(pill, before.width);
  else if (spare > 1)
    pillGlide = pill.animate(
      [
        { clipPath: `inset(-30px ${spare}px round 22px)` },
        { clipPath: "inset(-30px -30px round 22px)" },
      ],
      { duration: 280, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" },
    );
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
  $("stop").hidden = !busy && !voice && sessionState === "idle";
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
  input.placeholder = isCompact ? tr("Talk or type") : idlePrompt;
  document.body.classList.toggle("compact", isCompact);
  document.body.classList.toggle("draft", text);
  document.body.classList.toggle("active", !$("stop").hidden);
  const vc = $("voiceCaption");
  if (vc) {
    vc.hidden = !isCompact;
    const caption =
      (stateText[sessionState] && tr(stateText[sessionState])) ||
      liveCaption ||
      (voice
        ? livePhase === "speaking"
          ? tr("Speaking…")
          : livePhase === "working"
            ? tr("Working…")
            : tr("Listening…")
        : busy
          ? tr("Working…")
          : tr("Starting…"));
    const shown = liveCaption ? caption : caption.replace(/…$/, "");
    if (shown !== vc.textContent) setCaption(vc, shown);
    // The status glimmers while Opensky works without anything to say yet.
    vc.classList.toggle(
      "shimmer",
      sessionState !== "paused" &&
        sessionState !== "confirming" &&
        livePhase !== "speaking" &&
        (busy || livePhase === "working" || sessionState === "thinking"),
    );
  }
  const bloom = $("voiceBloom");
  if (bloom) {
    bloom.classList.toggle("speaking", livePhase === "speaking");
    bloom.classList.toggle("working", livePhase === "working" || busy);
    bloom.classList.toggle("error", livePhase === "error");
  }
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
  liveCaption = "";
  livePhase = "idle";
  lastCompactH = 124;
  refresh();
}
async function startVoice(automatic) {
  const v = version;
  const session = await sky.invoke("voice", automatic);
  if (v !== version || !session) return;
  voice = true;
  refresh();
  if (session.nativeMic) {
    if (v === version && session.capture) await capture();
    return;
  }
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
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
    if (voice && v === version) sky.send("audio", e.data);
  };
  context
    .createMediaStreamSource(stream)
    .connect(processor)
    .connect(context.destination);
  await context.resume();
  if (v === version && session.capture) await capture();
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
$("stop").onclick = () => sky.send("stop");
document.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    if (!$("settings").hidden) $("back").click();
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
    isRegion || kind === "aim" ? document.createElement("canvas") : frameCanvas;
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
  if (kind === "frame")
    shown = [
      ...shown.slice(-2),
      { ...grayFrame(c, ctx), at: performance.now() },
    ];
  if (kind === "zoom") {
    // Draw subtle global 0-1000 coordinate rulers only on the zoomed inspection JPEG
    ctx.save();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = 1;
    ctx.font = "600 13px -apple-system, BlinkMacSystemFont, monospace";
    for (let i = 1; i <= 3; i++) {
      const gx = Math.round(r.x + (r.w * i) / 4);
      const px = Math.round((c.width * i) / 4);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, c.height);
      ctx.stroke();
      const label = `x=${gx}`;
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(Math.max(0, px - tw / 2), 2, tw, 18);
      ctx.fillStyle = "#38bdf8";
      ctx.fillText(label, Math.max(4, px - tw / 2 + 4), 15);
    }
    for (let i = 1; i <= 3; i++) {
      const gy = Math.round(r.y + (r.h * i) / 4);
      const py = Math.round((c.height * i) / 4);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(c.width, py);
      ctx.stroke();
      const label = `y=${gy}`;
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(2, Math.max(0, py - 9), tw, 18);
      ctx.fillStyle = "#38bdf8";
      ctx.fillText(label, 6, Math.max(13, py + 4));
    }
    ctx.restore();
    return c.toDataURL("image/jpeg", 0.9);
  }
  if (kind === "frame" && Array.isArray(arg) && arg.length) {
    // Draw tiny numbered Set-of-Marks tags only on the JPEG sent to the model.
    ctx.save();
    ctx.font = "700 11px -apple-system, BlinkMacSystemFont, monospace";
    ctx.textBaseline = "middle";
    const placed = [];
    for (const m of arg) {
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
      const bw = Math.max(8, ((m.w || 20) * c.width) / 1000);
      const bh = Math.max(8, ((m.h || 20) * c.height) / 1000);
      const cx = (m.x * c.width) / 1000;
      const cy = (m.y * c.height) / 1000;
      const lx = Math.max(1, Math.min(c.width - 24, Math.round(cx - bw / 2)));
      const ly = Math.max(1, Math.min(c.height - 15, Math.round(cy - bh / 2)));
      if (
        placed.some((p) => Math.abs(p.x - lx) < 20 && Math.abs(p.y - ly) < 15)
      )
        continue;
      placed.push({ x: lx, y: ly });
      const text = String(m.id);
      const tw = Math.ceil(ctx.measureText(text).width) + 6;
      const th = 14;
      ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
      ctx.fillRect(lx, ly, tw, th);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";
      ctx.lineWidth = 1;
      ctx.strokeRect(lx + 0.5, ly + 0.5, tw - 1, th - 1);
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(text, lx + 3, ly + th / 2 + 0.5);
    }
    ctx.restore();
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
      if (!data || data.phase === "clear" || !data.text) {
        liveCaption = "";
        livePhase = voice ? "listening" : "idle";
      } else {
        liveCaption = data.text;
        livePhase = data.phase || "working";
      }
      refresh();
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
