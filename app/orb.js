// Keeps the flower alive while it is on screen: slow drift at rest, livelier
// at work, and swelling with Opensky's voice while it speaks.
(() => {
  const orb = $("voiceBloom");
  const petals = orb.querySelectorAll(".petals");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const samples = new Float32Array(512);
  let energy = 0;
  let time = 0;
  let last = 0;
  let running = false;

  $("drop").querySelector("path").setAttribute("d", flowerPath(100));
  orb.querySelector(".orb-pointer").setAttribute("d", pointerPath());
  const draw = () => {
    const d = flowerPath(100, time, energy);
    for (const path of petals) path.setAttribute("d", d);
  };
  draw();

  function loudness() {
    if (!playMeter || !playingSources.size) return 0;
    playMeter.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const value of samples) sum += value * value;
    return Math.min(1, Math.sqrt(sum / samples.length) * 6);
  }
  function tick(now) {
    if (!document.body.classList.contains("compact") || still.matches) {
      running = false;
      return;
    }
    requestAnimationFrame(tick);
    // 30 frames a second is smooth at this size and halves the work.
    if (now - last < 30) return;
    const passed = Math.min(0.1, (now - last) / 1000);
    last = now;
    const list = orb.classList;
    const paused = document.body.dataset.state === "paused";
    const busyNow = list.contains("working");
    const goal = Math.max(loudness(), busyNow ? 0.35 : 0.08);
    energy += (goal - energy) * (goal > energy ? 0.45 : 0.15);
    time += passed * (paused ? 0.15 : 1 + energy * 1.8);
    orb.style.setProperty("--energy", energy.toFixed(3));
    draw();
  }
  new MutationObserver(() => {
    if (running || !document.body.classList.contains("compact")) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }).observe(document.body, { attributeFilter: ["class"] });
})();
