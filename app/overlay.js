const svgNS = "http://www.w3.org/2000/svg";
const items = new Map();

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v != null) node.setAttribute(k, String(v));
  }
  return node;
}

function removeKey(key) {
  const rec = items.get(key);
  if (!rec) return;
  clearTimeout(rec.timer);
  rec.el.remove();
  items.delete(key);
}

function clearAllMarks({ id, ephemeral } = {}) {
  if (id) {
    removeKey(id);
    return;
  }
  for (const [key, rec] of items.entries()) {
    if (ephemeral && rec.persist) continue;
    removeKey(key);
  }
}

function pxBounds(s, defaultFull = false) {
  if (s.w != null && s.h != null) {
    return {
      x: (s.x * innerWidth) / 1000,
      y: (s.y * innerHeight) / 1000,
      w: (s.w * innerWidth) / 1000,
      h: (s.h * innerHeight) / 1000,
    };
  }
  if (defaultFull) return { x: 0, y: 0, w: innerWidth, h: innerHeight };
  return { x: 0, y: 0, w: 300, h: 150 };
}

function renderShapes(svg, shapes, box) {
  const px = (n) => box.x + (n * box.w) / 1000;
  const py = (n) => box.y + (n * box.h) / 1000;
  const pr = (n) => (n * Math.min(box.w, box.h)) / 1000;
  for (const sh of shapes) {
    const stroke = sh.color || "#38bdf8";
    const fill = sh.fill || (sh.type === "text" ? stroke : "none");
    const sw = sh.strokeWidth ?? 3;
    const base = {
      stroke: sh.type === "text" ? "none" : stroke,
      fill,
      "stroke-width": sh.type === "text" ? 0 : sw,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      ...(sh.opacity != null ? { opacity: sh.opacity } : {}),
    };
    if (sh.type === "circle") {
      svg.append(
        svgEl("circle", { ...base, cx: px(sh.x), cy: py(sh.y), r: pr(sh.r) }),
      );
    } else if (sh.type === "ellipse") {
      svg.append(
        svgEl("ellipse", {
          ...base,
          cx: px(sh.x),
          cy: py(sh.y),
          rx: (sh.rx * box.w) / 1000,
          ry: (sh.ry * box.h) / 1000,
        }),
      );
    } else if (sh.type === "rect") {
      svg.append(
        svgEl("rect", {
          ...base,
          x: px(sh.x),
          y: py(sh.y),
          width: (sh.w * box.w) / 1000,
          height: (sh.h * box.h) / 1000,
          rx: 6,
        }),
      );
    } else if (sh.type === "line") {
      svg.append(
        svgEl("line", {
          ...base,
          x1: px(sh.x),
          y1: py(sh.y),
          x2: px(sh.x2),
          y2: py(sh.y2),
        }),
      );
    } else if (sh.type === "polyline" || sh.type === "polygon") {
      const pts = sh.points.map((p) => `${px(p.x)},${py(p.y)}`).join(" ");
      svg.append(svgEl(sh.type, { ...base, points: pts }));
    } else if (sh.type === "path") {
      const nested = svgEl("svg", {
        x: box.x,
        y: box.y,
        width: box.w,
        height: box.h,
        viewBox: "0 0 1000 1000",
        preserveAspectRatio: "none",
      });
      nested.append(svgEl("path", { ...base, d: sh.d }));
      svg.append(nested);
    } else if (sh.type === "text") {
      const fonts = {
        handwriting: '"Noteworthy", "Bradley Hand", "Marker Felt", cursive',
        serif: '"Iowan Old Style", "New York", Georgia, serif',
        mono: '"SF Mono", ui-monospace, Menlo, monospace',
        sans: "system-ui, -apple-system, sans-serif",
      };
      const t = svgEl("text", {
        x: px(sh.x),
        y: py(sh.y),
        fill: sh.color || "#f8fafc",
        stroke: "rgba(15, 23, 42, 0.85)",
        "stroke-width": 5,
        "paint-order": "stroke",
        "stroke-linejoin": "round",
        "font-size": sh.size || 24,
        "font-weight": 700,
        "font-family": fonts[sh.font] || fonts.sans,
        "text-anchor": "middle",
        "dominant-baseline": "central",
        ...(sh.opacity != null ? { opacity: sh.opacity } : {}),
      });
      t.textContent = sh.text;
      svg.append(t);
    }
  }
}

function clampBadge(badge, cx, cy) {
  badge.style.left = Math.max(80, Math.min(cx, innerWidth - 80)) + "px";
  badge.style.top = Math.max(24, Math.min(cy, innerHeight - 24)) + "px";
}

function buildBoxLike(el, s) {
  let x, y, w, h;
  if (s.action === "circle" && s.r != null) {
    const rad = (s.r * Math.min(innerWidth, innerHeight)) / 1000;
    x = (s.x * innerWidth) / 1000 - rad;
    y = (s.y * innerHeight) / 1000 - rad;
    w = rad * 2;
    h = rad * 2;
  } else {
    x = (s.x * innerWidth) / 1000;
    y = (s.y * innerHeight) / 1000;
    w = ((s.w || 0) * innerWidth) / 1000;
    h = ((s.h || 0) * innerHeight) / 1000;
  }
  Object.assign(el.style, {
    left: x + "px",
    top: y + "px",
    width: w + "px",
    height: h + "px",
    ...(s.color ? { borderColor: s.color } : {}),
    ...(s.fill ? { background: s.fill } : {}),
    ...(s.strokeWidth ? { borderWidth: s.strokeWidth + "px" } : {}),
  });
  document.body.append(el);
  if (s.text) {
    const label = document.createElement("span");
    label.dir = "auto";
    label.textContent = s.text;
    if (s.color) label.style.background = s.color;
    el.append(label);
    const b = label.getBoundingClientRect();
    label.style.left = Math.min(0, innerWidth - b.right - 8) + "px";
    label.style.top =
      (b.top < 0 ? 8 - b.top : Math.min(0, innerHeight - b.bottom - 8)) + "px";
  }
}

function buildLineOrArrow(el, s, key) {
  const x1 = (s.x * innerWidth) / 1000;
  const y1 = (s.y * innerHeight) / 1000;
  const x2 = ((s.x2 != null ? s.x2 : s.x + s.w) * innerWidth) / 1000;
  const y2 = ((s.y2 != null ? s.y2 : s.y + s.h) * innerHeight) / 1000;
  const color = s.color || "#267bff";
  const sw = s.strokeWidth || 5;
  const svg = svgEl("svg", { width: "100%", height: "100%" });
  const markerId = "arrow-" + key.replace(/[^A-Za-z0-9_-]/g, "_");
  if (s.action === "arrow") {
    const defs = svgEl("defs");
    const marker = svgEl("marker", {
      id: markerId,
      markerWidth: 10,
      markerHeight: 8,
      refX: 8,
      refY: 4,
      orient: "auto",
      markerUnits: "strokeWidth",
    });
    marker.append(svgEl("polygon", { points: "0 0, 10 4, 0 8", fill: color }));
    defs.append(marker);
    svg.append(defs);
  }
  svg.append(
    svgEl("line", {
      x1,
      y1,
      x2,
      y2,
      stroke: "rgba(255,255,255,0.7)",
      "stroke-width": sw + 3,
      "stroke-linecap": "round",
    }),
  );
  svg.append(
    svgEl("line", {
      x1,
      y1,
      x2,
      y2,
      stroke: color,
      "stroke-width": sw,
      "stroke-linecap": "round",
      ...(s.action === "arrow" ? { "marker-end": `url(#${markerId})` } : {}),
    }),
  );
  el.append(svg);
  document.body.append(el);
  if (s.text) {
    const badge = document.createElement("div");
    badge.className = "sky-badge";
    badge.dir = "auto";
    badge.textContent = s.text;
    badge.style.background = color;
    el.append(badge);
    clampBadge(badge, (x1 + x2) / 2, (y1 + y2) / 2 - 22);
  }
}

function buildDraw(el, s) {
  const svg = svgEl("svg", { width: "100%", height: "100%" });
  const box = pxBounds(s, true);
  renderShapes(svg, s.shapes, box);
  el.append(svg);
  document.body.append(el);
}

function buildWidget(el, s) {
  if (s.color) el.style.borderTop = `3px solid ${s.color}`;
  if (s.bg) el.style.background = s.bg;
  if (s.w) el.style.width = (s.w * innerWidth) / 1000 + "px";
  if (s.title || s.emoji || s.badge) {
    const head = document.createElement("div");
    head.className = "widget-head";
    if (s.emoji) {
      const em = document.createElement("span");
      em.className = "widget-emoji";
      em.textContent = s.emoji;
      head.append(em);
    }
    if (s.title) {
      const title = document.createElement("span");
      title.className = "widget-title";
      title.textContent = s.title;
      head.append(title);
    }
    if (s.badge) {
      const badge = document.createElement("span");
      badge.className = "widget-badge";
      badge.textContent = s.badge;
      if (s.color) badge.style.background = s.color;
      head.append(badge);
    }
    el.append(head);
  }
  if (s.shapes?.length) {
    const wPx = s.w ? (s.w * innerWidth) / 1000 - 32 : 220;
    const hPx = s.h ? Math.max(80, (s.h * innerHeight) / 1000 - 80) : 150;
    const svg = svgEl("svg", {
      class: "widget-svg",
      viewBox: `0 0 ${wPx} ${hPx}`,
    });
    renderShapes(svg, s.shapes, { x: 0, y: 0, w: wPx, h: hPx });
    el.append(svg);
  }
  if (s.text) {
    const body = document.createElement("div");
    body.className = "widget-text";
    body.dir = "auto";
    body.textContent = s.text;
    el.append(body);
  }
  if (s.items?.length) {
    const ul = document.createElement("ul");
    ul.className = "widget-items";
    for (const item of s.items) {
      const li = document.createElement("li");
      if (item.done) li.className = "done";
      const box = document.createElement("span");
      box.className = "widget-check";
      box.textContent = item.done ? "✓" : "";
      const txt = document.createElement("span");
      txt.textContent = item.text;
      li.append(box, txt);
      ul.append(li);
    }
    el.append(ul);
  }
  document.body.append(el);
  const rect = el.getBoundingClientRect();
  const cx = (s.x * innerWidth) / 1000;
  const cy = (s.y * innerHeight) / 1000;
  const left = Math.max(
    12,
    Math.min(s.w ? cx : cx - rect.width / 2, innerWidth - rect.width - 12),
  );
  const top = Math.max(
    12,
    Math.min(s.h ? cy : cy - rect.height / 2, innerHeight - rect.height - 12),
  );
  el.style.left = left + "px";
  el.style.top = top + "px";
}

// Session colors win over each mark's own, so "yellow on black" applies to
// text already on screen and to whatever the model draws next.
sky.on("theme", ({ color = "", bg = "" } = {}) => {
  const root = document.documentElement;
  root.classList.toggle("theme-color", !!color);
  root.classList.toggle("theme-bg", !!bg);
  root.style.setProperty("--theme-color", color);
  root.style.setProperty("--theme-bg", bg);
});

// Long enough to read, without leaving a short update on screen.
function captionTime(text, phase) {
  const reading = 2500 + text.length * 65;
  return Math.max(phase === "working" ? 8000 : 4000, Math.min(20000, reading));
}
let captionTimer = null;
sky.on("caption", (msg) => {
  const el = document.getElementById("sky-caption");
  if (!el) return;
  clearTimeout(captionTimer);
  const text = (msg?.text || "").trim();
  if (!text || msg?.phase === "clear") {
    el.classList.remove("visible", "speaking", "working");
    return;
  }
  const textNode = el.querySelector(".cap-text");
  if (textNode) textNode.textContent = text;
  el.classList.toggle("speaking", msg.phase === "speaking");
  el.classList.toggle("working", msg.phase === "working");
  el.classList.add("visible");
  captionTimer = setTimeout(
    () => {
      el.classList.remove("visible", "speaking", "working");
    },
    captionTime(text, msg.phase),
  );
});

let aiCursorTimer = null;
let trailTimer = null;
let trailPoints = [];
sky.on("aiCursor", (msg) => {
  const cur = document.getElementById("sky-ai-cursor");
  const trail = document.getElementById("sky-drag-trail");
  const poly = document.getElementById("sky-drag-poly");
  if (!cur) return;
  clearTimeout(aiCursorTimer);
  if (msg?.action === "hide") {
    cur.classList.remove("visible", "clicking");
    if (trail) trail.classList.remove("visible");
    trailPoints = [];
    return;
  }
  const px = Math.max(
    0,
    Math.min(innerWidth, (Number(msg?.x) * innerWidth) / 1000),
  );
  const py = Math.max(
    0,
    Math.min(innerHeight, (Number(msg?.y) * innerHeight) / 1000),
  );
  cur.classList.toggle("instant", !!msg?.dragging);
  cur.style.transform = `translate3d(${px}px, ${py}px, 0)`;
  cur.classList.add("visible");
  if (msg?.label != null) {
    const tag = cur.querySelector(".ai-tag");
    if (tag) tag.textContent = msg.label || "Opensky";
  }
  if (msg?.clicking) {
    cur.classList.remove("clicking");
    void cur.offsetWidth;
    cur.classList.add("clicking");
  }
  if (msg?.dragging && trail && poly) {
    if (msg.trailReset) trailPoints = [];
    trailPoints.push(`${px.toFixed(1)},${py.toFixed(1)}`);
    if (trailPoints.length > 96) trailPoints.shift();
    poly.setAttribute("points", trailPoints.join(" "));
    trail.classList.add("visible");
    clearTimeout(trailTimer);
    trailTimer = setTimeout(() => {
      trail.classList.remove("visible");
      trailPoints = [];
    }, 650);
  }
  aiCursorTimer = setTimeout(() => {
    cur.classList.remove("visible", "clicking");
  }, 3200);
});

sky.on("clear", (opts) => clearAllMarks(opts));
sky.on("mark", (s) => {
  const key = s._key || s.id || `${s.action}:${Date.now()}:${Math.random()}`;
  const persist = !!s._persist;
  removeKey(key);
  const el = document.createElement("div");
  el.className = s.action;
  if (s.action === "label") {
    el.style.left = s.x / 10 + "vw";
    el.style.top = s.y / 10 + "vh";
    document.body.append(el);
    placeLabel(el, s);
  } else if (s.action === "box" || s.action === "circle") {
    buildBoxLike(el, s);
  } else if (s.action === "line" || s.action === "arrow") {
    buildLineOrArrow(el, s, key);
  } else if (s.action === "draw") {
    buildDraw(el, s);
  } else if (s.action === "widget") {
    buildWidget(el, s);
  }
  const ttl = s.ttl ?? (persist ? 0 : 12000);
  const timer = ttl > 0 ? setTimeout(() => removeKey(key), ttl) : null;
  items.set(key, { el, persist, timer });
});
