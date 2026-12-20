const $ = (id) => document.getElementById(id);
const input = $("prompt");
const defaultPrompt = input.placeholder;
let wording;
function applyLanguage(settings) {
  const entry = settings.languages.find((l) => l.id === settings.language);
  wording = entry?.status;
  input.lang = $("answer").lang = entry?.id || "";
  input.placeholder =
    entry?.examples && entry.id !== "en"
      ? "“" + entry.examples[0] + "”"
      : tr(defaultPrompt);
  refresh();
}
let voice = false,
  compact = false,
  busy = false,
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
  const nextH = Math.max(124, Math.min(220, Math.ceil(mainH + bloomH + 14)));
  if (Math.abs(nextH - lastCompactH) >= 4) {
    lastCompactH = nextH;
    sky.send("compactHeight", nextH);
  }
}).observe(document.querySelector("main"));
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
  $("stop").hidden = !busy && !voice;
  $("state").textContent = voice
    ? prefs?.liveModels?.[prefs.provider] || prefs?.provider === "minicpm"
      ? tr("Sharing mic + screen")
      : wording?.listening || tr("Listening")
    : busy
      ? wording?.working || tr("Working")
      : "";
  $("identity").classList.toggle("listening", voice);
  const isCompact = (compact || voice) && $("settings").hidden;
  document.body.classList.toggle("compact", isCompact);
  const vc = $("voiceCaption");
  if (vc) {
    vc.hidden = !isCompact;
    vc.textContent =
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
  opening = null;
}
let playCtx = null,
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
      src.connect(playCtx.destination);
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
    input.value = "";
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
    else sky.send("hide");
  }
};
function capture() {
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
  const { videoWidth: w, videoHeight: h } = video;
  const isRegion = kind === "crop" || kind === "zoom";
  const c = isRegion ? document.createElement("canvas") : frameCanvas;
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
  const ctx = c.getContext("2d");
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
