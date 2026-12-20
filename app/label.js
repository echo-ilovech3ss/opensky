function placeLabel(el, step) {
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
  if (step.text) pill.append(document.createTextNode(step.text));
  const bg = step.bg || "";
  const bare = bg === "transparent" || bg === "none";
  if (bare) {
    pill.classList.add("bare");
    el.classList.add("no-pin");
  } else if (bg) {
    pill.style.background = bg;
    el.style.setProperty("--pin-bg", bg);
  } else if (step.color && !step.variant) {
    pill.style.background = step.color;
    el.style.setProperty("--pin-bg", step.color);
  }
  if (
    step.color &&
    (bare || step.bg || step.variant === "banner" || step.variant === "tag")
  ) {
    pill.style.color = step.color;
  }
  const floating =
    step.variant === "banner" ||
    step.variant === "tag" ||
    step.size === "xl" ||
    step.size === "hero";
  if (floating) el.classList.add("no-pin");
  el.replaceChildren(pill);
  const x = (step.x * innerWidth) / 1000;
  const y = (step.y * innerHeight) / 1000;
  const w = pill.offsetWidth;
  const h = pill.offsetHeight;
  const clamp = (value, max) => Math.max(8, Math.min(value, max - 8));
  if (floating) {
    pill.style.left = clamp(x - w / 2, innerWidth - w) - x + "px";
    pill.style.top = clamp(y - h / 2, innerHeight - h) - y + "px";
    return;
  }
  const offset = 32;
  const below = y < h + offset + 8 && y < innerHeight / 2;
  el.classList.toggle("below", below);
  pill.style.left = clamp(x - w / 2, innerWidth - w) - x + "px";
  pill.style.top =
    clamp(below ? y + offset : y - offset - h, innerHeight - h) - y + "px";
}
