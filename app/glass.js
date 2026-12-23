// Frosted glass behind the pills. Windows can only blur a whole rectangle, so
// the pills blur the live picture of the screen themselves. The bar is left out
// of that picture, and the picture never leaves this window.
const glass = (() => {
  const PAD = 20;
  const BLUR = 6.5;
  const WHITE = 0.64;
  const own = document.createElement("video");
  own.muted = true;
  const small = document.createElement("canvas");
  const plain = matchMedia("(prefers-reduced-transparency: reduce)");
  // The screen the picture shows, or null while the bar is hidden.
  let area = null;
  let ownStream = null;
  let opening = false;
  let retryAt = 0;
  let frames = 0;
  const panes = new Map();
  for (const el of parts) {
    if (el.id === "voiceBloom") continue;
    const canvas = document.createElement("canvas");
    canvas.className = "glass";
    canvas.setAttribute("aria-hidden", "true");
    el.prepend(canvas);
    panes.set(el, { canvas, key: "" });
  }
  for (const v of [video, own]) {
    const count = () => {
      frames++;
      draw();
      v.requestVideoFrameCallback(count);
    };
    v.requestVideoFrameCallback(count);
  }
  const live = (stream) => stream?.getVideoTracks()[0]?.readyState === "live";
  function close() {
    ownStream?.getTracks().forEach((t) => t.stop());
    ownStream = null;
    own.srcObject = null;
  }
  // Only while no task is running, because a task already has the picture.
  async function open() {
    if (opening || performance.now() < retryAt) return;
    opening = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: false,
      });
      ownStream = stream;
      if (!area || live(display)) return close();
      own.srcObject = stream;
      await own.play();
    } catch {
      close();
      retryAt = performance.now() + 30000;
    } finally {
      opening = false;
    }
  }
  function source() {
    if (!area || plain.matches || !$("settings").hidden) {
      close();
      return null;
    }
    if (live(display) && video.readyState >= 2) {
      close();
      return video;
    }
    if (live(ownStream)) return own.readyState >= 2 ? own : null;
    if (!live(display)) open();
    return null;
  }
  function paint(el, pane, picture) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const box = el.getBoundingClientRect();
    // From the middle, because the pill grows while it appears.
    const x = window.screenX + box.x + box.width / 2 - w / 2 - area.x;
    const y = window.screenY + box.y + box.height / 2 - h / 2 - area.y;
    if (x < 0 || y < 0 || x + w > area.width || y + h > area.height)
      return false;
    const dpr = window.devicePixelRatio;
    const key = [frames, x, y, w, h, dpr].join();
    if (key === pane.key) return true;
    pane.key = key;
    const k = picture.videoWidth / area.width;
    // Half size is enough for something this soft.
    const sw = (small.width = Math.ceil((w + PAD * 2) / 2));
    const sh = (small.height = Math.ceil((h + PAD * 2) / 2));
    const s = small.getContext("2d");
    // At the edge of the screen there is nothing further out to blur in.
    s.drawImage(picture, x * k, y * k, w * k, h * k, 0, 0, sw, sh);
    s.drawImage(
      picture,
      (x - PAD) * k,
      (y - PAD) * k,
      (w + PAD * 2) * k,
      (h + PAD * 2) * k,
      0,
      0,
      sw,
      sh,
    );
    const { canvas } = pane;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const c = canvas.getContext("2d");
    c.scale(canvas.width / w, canvas.height / h);
    c.filter = `blur(${BLUR * dpr}px) saturate(1.4)`;
    c.drawImage(small, -PAD, -PAD, w + PAD * 2, h + PAD * 2);
    c.filter = "none";
    c.fillStyle = `rgba(255,255,255,${WHITE})`;
    c.fillRect(0, 0, w, h);
    // Light catches the rim, most of all along the top.
    const rim = c.createLinearGradient(0, 0, 0, h);
    rim.addColorStop(0, "rgba(255,255,255,0.95)");
    rim.addColorStop(0.5, "rgba(255,255,255,0.3)");
    rim.addColorStop(1, "rgba(255,255,255,0.65)");
    c.strokeStyle = rim;
    c.lineWidth = 1;
    c.beginPath();
    const round = Math.min(
      parseFloat(getComputedStyle(el).borderRadius),
      h / 2,
    );
    c.roundRect(0.5, 0.5, w - 1, h - 1, round - 0.5);
    c.stroke();
    return true;
  }
  function draw() {
    const picture = source();
    let any = false;
    for (const [el, pane] of panes) {
      const on = !!picture && !!el.offsetHeight && paint(el, pane, picture);
      pane.canvas.classList.toggle("on", on);
      if (!on) pane.key = "";
      any ||= on;
    }
    document.body.classList.toggle("glassy", any);
  }
  // New pictures draw themselves. This follows the pills as they move.
  setInterval(draw, 40);
  return {
    show(screen) {
      area = screen || null;
      retryAt = 0;
      if (!area) close();
    },
  };
})();
