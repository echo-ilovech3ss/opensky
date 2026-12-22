// An open, hand-drawn style arrow that draws itself from the bubble to the
// exact point the model gave.
function labelArrow(from, to) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.classList.add("label-arrow");
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const wing = (turn) => {
    const a = angle + Math.PI + turn;
    return `${to.x + Math.cos(a) * 13} ${to.y + Math.sin(a) * 13}`;
  };
  for (const d of [
    `M${from.x} ${from.y}L${to.x} ${to.y}`,
    `M${wing(0.72)}L${to.x} ${to.y}L${wing(-0.72)}`,
  ]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("pathLength", "1");
    svg.append(path);
  }
  return svg;
}

function placeLabel(el, step, wait = 0) {
  const pill = document.createElement("span");
  pill.dir = "auto";
  if (step.size) pill.classList.add("size-" + step.size);
  if (step.font) pill.classList.add("font-" + step.font);
  if (step.emoji) {
    const em = document.createElement("em");
    em.className = "label-emoji";
    em.style.fontStyle = "normal";
    em.textContent = step.emoji;
    pill.append(em);
  }
  const words = document.createElement("b");
  words.className = "label-text";
  words.textContent = step.text || "";
  pill.append(words);
  const bg = step.bg || "";
  const bare = bg === "transparent" || bg === "none";
  if (bare) {
    pill.classList.add("bare");
    el.classList.add("no-pin");
  } else if (bg || (step.color && !step.variant)) {
    pill.style.background = bg || step.color;
    el.style.setProperty("--pin-bg", bg || step.color);
  }
  const floating =
    step.variant === "banner" ||
    step.variant === "tag" ||
    step.size === "xl" ||
    step.size === "hero";
  if (floating) el.classList.add("no-pin");
  el.replaceChildren(pill);
  if (step.color && (bare || step.bg || floating))
    pill.style.color = step.color;
  else if (!bare)
    pill.style.color = inkFor(getComputedStyle(pill).backgroundColor);
  const x = (step.x * innerWidth) / 1000;
  const y = (step.y * innerHeight) / 1000;
  const w = pill.offsetWidth;
  const h = pill.offsetHeight;
  const clamp = (value, max) => Math.max(8, Math.min(value, max - 8));
  let left, top;
  if (floating || bare) {
    left = clamp(x - w / 2, innerWidth - w) - x;
    top = clamp(y - h / 2, innerHeight - h) - y;
  } else {
    // Sit diagonally off the target so the arrow has room and the target
    // stays readable.
    const aside = 34;
    const below = y < h + aside + 8 && y < innerHeight / 2;
    const flip = x + aside + w > innerWidth - 8 && x - aside - w >= 8;
    left = clamp(flip ? x - aside - w : x + aside, innerWidth - w) - x;
    top = clamp(below ? y + aside : y - aside - h, innerHeight - h) - y;
    const nearX = Math.max(left + 14, Math.min(0, left + w - 14));
    const from = {
      x: left > 0 ? left - 3 : left + w < 0 ? left + w + 3 : nearX,
      y: below ? top - 3 : top + h + 3,
    };
    if (from.x !== nearX) from.y += below ? 8 : -8;
    const gap = Math.hypot(from.x, from.y);
    // A bubble pushed onto its own target has no room for an arrow.
    if (gap > 16)
      el.append(
        labelArrow(from, { x: (from.x / gap) * 3, y: (from.y / gap) * 3 }),
      );
  }
  pill.style.left = left + "px";
  pill.style.top = top + "px";
  const text = wrapped(words);
  const dot = document.createElement("i");
  dot.className = "type-dot";
  const typed = document.createElement("span");
  words.replaceChildren(typed, dot);
  el.classList.add("typing");
  el.setAttribute("aria-label", step.text || "");
  let stop = null;
  const timer = setTimeout(
    () => {
      el.classList.add("open");
      stop = typeText(typed, text, {
        done() {
          el.classList.remove("typing");
          el.classList.add("typed");
        },
      });
    },
    calm.matches ? 0 : wait + 110,
  );
  return () => {
    clearTimeout(timer);
    stop?.();
  };
}
