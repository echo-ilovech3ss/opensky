// Text that writes itself behind a round dot.
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// Dark or light text, whichever reads better on the bubble.
function inkFor(color) {
  const channels = (/rgba?\(([^)]+)\)/.exec(color)?.[1] || "")
    .split(/[ ,/]+/)
    .map(Number);
  if (channels.length < 3 || channels[3] === 0) return "";
  const [r, g, b] = channels;
  return (r * 299 + g * 587 + b * 114) / 1000 > 125 ? "#0b1114" : "#ffffff";
}

// Fix the line breaks up front so words never jump lines while being typed.
function wrapped(node) {
  const text = node.textContent;
  const range = document.createRange();
  const leaf = node.firstChild;
  if (!leaf) return text;
  let out = "";
  let line = null;
  for (const word of text.matchAll(/\S+\s*/g)) {
    range.setStart(leaf, word.index);
    range.setEnd(leaf, word.index + 1);
    const top = range.getBoundingClientRect().top;
    if (line != null && top > line + 4 && !out.endsWith("\n"))
      out = out.trimEnd() + "\n";
    line = top;
    out += word[0];
  }
  return out || text;
}

// Types the text into node and calls done once. Returns a function that
// stops early and shows everything.
function typeText(node, text, { from = 0, done } = {}) {
  let frame = 0;
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    node.textContent = text;
    done?.();
  };
  const glyphs = [...text];
  if (calm.matches || from >= glyphs.length) {
    finish();
    return finish;
  }
  const left = glyphs.length - from;
  const span = Math.min(900, 90 + left * 6);
  const start = performance.now();
  const step = (now) => {
    const part = Math.min(1, Math.max(0, now - start) / span);
    if (part >= 1) return finish();
    node.textContent = glyphs.slice(0, from + Math.floor(left * part)).join("");
    frame = requestAnimationFrame(step);
  };
  node.textContent = glyphs.slice(0, from).join("");
  frame = requestAnimationFrame(step);
  return finish;
}
