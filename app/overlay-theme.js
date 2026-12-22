// Session colours for on-screen text ("make your text yellow on black").
const named = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  green: [0, 128, 0],
  lime: [0, 255, 0],
  blue: [0, 0, 255],
  navy: [0, 0, 128],
  yellow: [255, 255, 0],
  orange: [255, 165, 0],
  purple: [128, 0, 128],
  pink: [255, 192, 203],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  teal: [0, 128, 128],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  brown: [165, 42, 42],
  gold: [255, 215, 0],
};
const defaults = { bg: "#ffffff" };

// Returns null for a colour we can't judge, including anything see-through.
function rgb(value) {
  const text = String(value || "")
    .trim()
    .toLowerCase();
  if (Object.hasOwn(named, text)) return named[text];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  }
  const parts = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(text);
  return parts ? parts.slice(1).map((n) => Math.min(255, +n)) : null;
}

function contrast(a, b) {
  const light = [a, b].map((value) => {
    const channels = rgb(value);
    if (!channels) return null;
    const [r, g, blue] = channels.map((n) => {
      const c = n / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  });
  if (light.includes(null)) return null;
  const [high, low] = light.sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function applyTheme(current, step) {
  if (step.text === "reset")
    return { theme: null, note: "Reset on-screen text colors." };
  const theme = {
    color: step.color || current?.color || "",
    bg: step.bg || current?.bg || "",
  };
  // Without a text colour, the overlay picks dark or light ink to suit.
  const ratio = theme.color
    ? contrast(theme.color, theme.bg || defaults.bg)
    : null;
  return {
    theme,
    note:
      ratio != null && ratio < 3
        ? `Changed on-screen text colors, but contrast is only ${ratio.toFixed(1)}:1 and may be hard to read. Tell the user and offer a clearer pair.`
        : "Changed on-screen text colors for this session.",
  };
}

module.exports = { applyTheme, contrast };
