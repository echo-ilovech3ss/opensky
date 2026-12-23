// Finding the right element when a window holds hundreds of them, in any
// language: ranking, stable numbers, label matching and look-alikes.

const inputRoles = new Set(["textarea", "input", "search", "combobox"]);
const controlRoles = new Set([
  "button",
  "tab",
  "menuitem",
  "checkbox",
  "radio",
  "slider",
]);

// Letters, digits and the vowel signs that Hindi, Thai and others depend on.
// Accents on Latin letters are dropped so "résumé" matches "resume".
function plain(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{Mn}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u200b-\u200f\u2060\ufeff\u064b-\u0652\u0640]/gu, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

// Elements the model reads first. Only the first part of a crowded window is
// listed and numbered on the picture. All of it stays searchable by label.
function tier(e) {
  if (e.disabled || e.occluded) return 6;
  if (e.offscreen) return 5;
  if (e.inModal) return 0;
  if (inputRoles.has(e.r)) return 1;
  if (controlRoles.has(e.r)) return 2;
  if (e.r === "link") return 3;
  return 4;
}

// Links often hold a copy of themselves. Keep the more useful one.
function withoutTwins(elements) {
  const kept = new Map();
  for (const e of elements) {
    // Two tabs out of view can share a title and still be two tabs.
    if (!e.t || e.offscreen) {
      kept.set(Symbol(), e);
      continue;
    }
    const key = `${e.t}|${Math.round(e.x / 6)}|${Math.round(e.y / 6)}`;
    const other = kept.get(key);
    if (!other || tier(e) < tier(other)) kept.set(key, e);
  }
  return [...kept.values()];
}

function rank(elements) {
  return withoutTwins(elements)
    .map((e, i) => ({ e, i, tier: tier(e) }))
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        Math.round(a.e.y / 12) - Math.round(b.e.y / 12) ||
        a.e.x - b.e.x ||
        a.i - b.i,
    )
    .map(({ e }) => e);
}

const lastId = 2000;
// An element keeps its number while it exists, so "#12" still means the same
// button after a list reorders or a menu opens between looking and clicking.
class StableIds {
  constructor() {
    this.known = new Map();
    this.next = 1;
    this.round = 0;
  }
  assign(elements) {
    this.round++;
    const used = new Set();
    for (const e of elements) {
      const entry = e.rid && this.known.get(e.rid);
      if (!entry) continue;
      entry.round = this.round;
      e.id = entry.id;
      used.add(e.id);
    }
    // Forget elements that have been gone for a while.
    for (const [rid, entry] of this.known)
      if (this.round - entry.round > 40) this.known.delete(rid);
      else used.add(entry.id);
    if (used.size > lastId - 400) {
      this.known.clear();
      used.clear();
      for (const e of elements) if (e.id) used.add(e.id);
    }
    for (const e of elements) {
      if (e.id) {
        if (e.rid) this.known.set(e.rid, { id: e.id, round: this.round });
        continue;
      }
      do {
        e.id = this.next;
        this.next = this.next >= lastId ? 1 : this.next + 1;
      } while (used.has(e.id));
      used.add(e.id);
      if (e.rid) this.known.set(e.rid, { id: e.id, round: this.round });
    }
    return elements;
  }
}

const ids = new StableIds();
function arrangeTree(tree, numbers = ids) {
  tree.elements = numbers.assign(rank(tree.elements || []));
  return tree;
}

const idOf = (tree, index) => tree.elements[index].id ?? index + 1;

// What sits on the same line, which is how people tell twins apart:
// "the Delete next to invoice.pdf".
function rowText(tree, el) {
  const reach = Math.max(9, (el.h || 0) / 2 + 3);
  const own = plain(el.t);
  const near = [];
  const add = (t, x, y) => {
    if (Math.abs(y - el.y) > reach) return;
    const words = plain(t);
    if (words && words !== own) near.push({ t, away: Math.abs(x - el.x) });
  };
  for (const [t, x, y] of tree.texts || []) add(t, x, y);
  for (const e of tree.elements) if (e !== el) add(e.t, e.x, e.y);
  return near
    .sort((a, b) => a.away - b.away)
    .slice(0, 6)
    .map((n) => n.t);
}

// Labels that appear more than once on screen say nothing on their own.
const repeats = new WeakMap();
function countsOf(tree) {
  let counts = repeats.get(tree);
  if (counts) return counts;
  counts = new Map();
  const add = (t) => {
    const label = plain(t);
    if (label) counts.set(label, (counts.get(label) || 0) + 1);
  };
  for (const e of tree.elements) add(e.t);
  // Text inside a control repeats the control's own name.
  const named = new Set(tree.elements.map((e) => plain(e.t)));
  for (const [t] of tree.texts || []) if (!named.has(plain(t))) add(t);
  repeats.set(tree, counts);
  return counts;
}
// The words that tell this element from others with the same label.
function rowName(tree, el) {
  if (!tree?.elements || !el?.t || el.r === "tab" || el.offscreen) return "";
  const counts = countsOf(tree);
  if ((counts.get(plain(el.t)) || 0) < 2) return "";
  return rowText(tree, el).find((t) => counts.get(plain(t)) === 1) || "";
}

function scoreLabel(label, query, words) {
  if (label === query) return 100;
  if (label.startsWith(query)) return 80;
  // Very short text inside a longer word is a coincidence, not a match.
  if (query.length > 1 && label.includes(query))
    return 60 + Math.min(15, Math.round((query.length / label.length) * 15));
  if (words.length < 2) return 0;
  const hits = words.filter((w) => w.length >= 2 && label.includes(w)).length;
  return hits >= Math.ceil(words.length * 0.6)
    ? Math.round((hits / words.length) * 50)
    : 0;
}

// Every plausible element for a label, best first.
function findByLabel(tree, wanted) {
  if (!tree?.elements?.length || typeof wanted !== "string") return [];
  // The list shows look-alikes as: "Open" in the row "file-4.pdf". Models
  // copy that wording, and people say it too.
  const query = plain(wanted);
  if (!query) return [];
  const said = query.split(/ (?:in the row(?: of)?|beside|next to) /);
  if (said.length === 2 && said[0] && said[1]) {
    const exact = findByLabel(tree, said.join(" "));
    if (exact.length) return exact;
  }
  const words = query.split(" ");
  const found = [];
  tree.elements.forEach((el, i) => {
    if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) return;
    if (el.disabled || el.occluded) return;
    const label = plain(el.t);
    if (!label) return;
    let score = scoreLabel(label, query, words);
    if (score < 100 && words.length > 1) {
      // "Delete invoice.pdf": the button says Delete, its row says the rest.
      const own = new Set(label.split(" "));
      const rest = words.filter((w) => !own.has(w));
      if (rest.length && rest.length < words.length && own.size <= 3) {
        const row = plain(rowText(tree, el).join(" "));
        const around = new Set(row.split(" "));
        // "7" must not find file-17. Longer words may be part of another.
        if (
          rest.every((w) => around.has(w) || (w.length > 2 && row.includes(w)))
        )
          score = Math.max(score, 98);
      }
    }
    if (!score) return;
    if (inputRoles.has(el.r)) score += 30;
    else if (["button", "link", "tab", "menuitem"].includes(el.r)) score += 25;
    if (el.inModal) score += 20;
    found.push({ el, score, label, id: idOf(tree, i) });
  });
  return found.sort((a, b) => b.score - a.score);
}

const away = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// near is the model's own idea of where the element is. It settles twins.
function pickByLabel(tree, wanted, near = null) {
  const found = findByLabel(tree, wanted);
  if (!found.length) return null;
  const top = found.filter((f) => f.score === found[0].score);
  const twins = top.filter(
    (f) =>
      f !== top[0] &&
      (f.el.offscreen || top[0].el.offscreen || away(f.el, top[0].el) > 8),
  );
  if (!twins.length) return { ...top[0].el, id: top[0].id };
  if (near && Number.isFinite(near.x) && Number.isFinite(near.y)) {
    const sorted = [...top].sort((a, b) => away(a.el, near) - away(b.el, near));
    const [first, second] = sorted;
    // The guess must clearly favour one of them.
    if (
      away(first.el, near) < 60 &&
      away(first.el, near) * 1.6 < away(second.el, near)
    )
      return { ...first.el, id: first.id };
  }
  return {
    ...top[0].el,
    id: top[0].id,
    twins: top.slice(0, 8).map((f) => ({
      id: f.id,
      r: f.el.r,
      t: f.el.t,
      x: f.el.x,
      y: f.el.y,
      offscreen: f.el.offscreen,
      row: rowName(tree, f.el),
    })),
    twinCount: top.length,
  };
}

function describeTwins(wanted, el) {
  const list = el.twins
    .map(
      (t) =>
        `#${t.id} ${t.r} "${t.t}" ${t.offscreen ? "(scrolled out of view)" : `(${Math.round(t.x)},${Math.round(t.y)})`}${t.row ? ` beside "${t.row}"` : ""}`,
    )
    .join(" | ");
  return `Did not click: ${el.twinCount} elements match "${wanted}": ${list}${el.twinCount > el.twins.length ? " | …" : ""}. Click the right one with target:<id>, or add the words beside it to match. Ask the user if you can't tell which.`;
}

// Did the point really land on the element we chose?
function landedOn(el, hitResult, tree = null) {
  const app = tree?.app;
  const hit = hitResult?.hit;
  if (!hit || !el) return true;
  // The frame of its own window says nothing about what is in front.
  if (
    ["pane", "window"].includes(hit.r) &&
    !hit.t &&
    app &&
    hitResult.app === app
  )
    return true;
  if (el.rid && hit.rid) {
    if (el.rid === hit.rid) return true;
  }
  const a = plain(el.t);
  const b = plain(hit.t);
  // Editors lay nameless layers over their text box, such as a placeholder.
  // Clicking one is how a person puts the caret there.
  if (
    inputRoles.has(el.r) &&
    !b &&
    ["group", "pane", "custom", "statictext", "text", "document"].includes(
      hit.r,
    ) &&
    app &&
    hitResult.app === app
  )
    return true;
  // Two different buttons called "Edit" are not the same button.
  if (
    el.rid &&
    hit.rid &&
    a === b &&
    el.r === hit.r &&
    // Same place, but the list knows both: they moved since it was read.
    (tree?.elements?.some((e) => e.rid === hit.rid) ||
      (hit.w &&
        (Math.abs(hit.x - el.x) > (el.w + hit.w) / 4 + 1 ||
          Math.abs(hit.y - el.y) > (el.h + hit.h) / 4 + 1)))
  )
    return false;
  if (a && b && (a === b || a.includes(b) || b.includes(a))) return true;
  if (!el.w || !el.h) return true;
  // A nameless part inside the element, such as its icon.
  // An open menu can answer for the entries inside it.
  if (
    hit.r === "menu" &&
    ["menuitem", "listitem", "checkbox", "radio"].includes(el.r) &&
    hit.w &&
    Math.abs(hit.x - el.x) <= (hit.w - el.w) / 2 + 2 &&
    Math.abs(hit.y - el.y) <= (hit.h - el.h) / 2 + 2
  )
    return true;
  const inside =
    Math.abs(hit.x - el.x) <= el.w / 2 + 2 &&
    Math.abs(hit.y - el.y) <= el.h / 2 + 2 &&
    (hit.w || 0) <= el.w + 4 &&
    (hit.h || 0) <= el.h + 4;
  return inside && (!b || !a);
}

// Nudges a point the model read off the picture onto the control it was meant
// for. scale turns the 0 to 1000 units into pixels, which are not square.
function snapPoint(tree, point, scale, reach = 12) {
  if (!tree?.elements?.length || !scale?.width || !scale?.height) return null;
  const ux = scale.width / 1000;
  const uy = scale.height / 1000;
  const boxes = [];
  for (const el of tree.elements) {
    if (el.disabled || el.occluded || el.offscreen || !el.w || !el.h) continue;
    const left = el.x - el.w * (el.r === "tab" ? 0.3 : 0.5);
    const dx = Math.max(left - point.x, 0, point.x - left - el.w) * ux;
    const dy = Math.max(Math.abs(point.y - el.y) - el.h / 2, 0) * uy;
    boxes.push({ el, left, away: Math.hypot(dx, dy), area: el.w * el.h });
  }
  boxes.sort((a, b) => a.away - b.away || a.area - b.area);
  const best = boxes[0];
  if (!best || best.away > reach) return null;
  if (best.away) {
    // Halfway between two controls is a guess. Leave it to the picture.
    const next = boxes.find((b) => b.el !== best.el && b.away > 0);
    if (next && next.away < best.away * 1.5 + 2) return null;
  }
  // Stay where the model pointed, but clear of the edge.
  const { el } = best;
  const inset = (size, unit) => Math.min(size / 2, 5 / unit);
  const px = inset(el.w, ux);
  const py = inset(el.h, uy);
  const small = el.w * ux <= 60 && el.h * uy <= 60 && el.r !== "tab";
  return {
    el,
    x: small
      ? el.x
      : Math.min(best.left + el.w - px, Math.max(best.left + px, point.x)),
    y: small
      ? el.y
      : Math.min(el.y + el.h / 2 - py, Math.max(el.y - el.h / 2 + py, point.y)),
    moved: best.away > 0,
  };
}

// The model answered about an older picture. Finds the control that was under
// its point then, and where that same control is now.
// Returns null when nothing was there, or { gone } when it no longer exists.
function followPoint(before, now, point) {
  if (!before?.elements?.length || !now?.elements || before === now)
    return null;
  let best = null;
  for (const el of before.elements) {
    if (!el.rid || el.offscreen || el.occluded) continue;
    const left = el.x - el.w * (el.r === "tab" ? 0.3 : 0.5);
    if (
      point.x < left ||
      point.x > left + el.w ||
      Math.abs(point.y - el.y) > el.h / 2
    )
      continue;
    if (!best || el.w * el.h < best.w * best.h) best = el;
  }
  if (!best) return null;
  const same = now.elements.find((el) => el.rid === best.rid);
  if (!same || same.offscreen) return { gone: best };
  const x = same.x + point.x - best.x;
  const y = same.y + point.y - best.y;
  return {
    el: same,
    x: same.w >= best.w ? x : same.x,
    y: same.h >= best.h ? y : same.y,
    moved: Math.abs(same.x - best.x) > 1 || Math.abs(same.y - best.y) > 1,
  };
}

// Finds words that are only pixels. lines hold [word, left, top, width, height].
// Returns one point, or null when nothing or more than one place matches.
// Whether the words are anywhere in the picture, however often.
function pictureHas(lines, wanted) {
  const tight = (text) => plain(text).replace(/ /g, "");
  const query = tight(wanted);
  return (
    !!query &&
    (lines || []).some((line) =>
      line
        .map(([text]) => tight(text))
        .join("")
        .includes(query),
    )
  );
}
// Text that can't be pressed, like a message in a chat. People point at it too.
function findText(tree, wanted, near = null) {
  const query = plain(wanted);
  if (query.replace(/ /g, "").length < 2) return null;
  const all = (tree?.texts || []).map(([t, x, y]) => ({ t, x, y }));
  const same = all.filter((e) => plain(e.t) === query);
  const list = same.length
    ? same
    : query.length > 5
      ? all.filter((e) => ` ${plain(e.t)} `.includes(` ${query} `))
      : [];
  if (list.length < 2) return list[0] || null;
  if (!near || !Number.isFinite(near.x)) return null;
  return [...list].sort((a, b) => away(a, near) - away(b, near))[0];
}

function findInPicture(lines, wanted, near = null) {
  const query = plain(wanted);
  if (query.replace(/ /g, "").length < 2) return null;
  // Scripts without spaces are read one character at a time.
  const tight = query.replace(/ /g, "");
  const found = [];
  for (const line of lines || []) {
    const words = line
      .map(([text, x, y, w, h]) => ({
        text: plain(text).replace(/ /g, ""),
        x,
        y,
        w,
        h,
      }))
      .filter((w) => w.text);
    for (let i = 0; i < words.length; i++) {
      let text = "";
      for (let j = i; j < words.length && text.length < tight.length; j++) {
        text += words[j].text;
        if (text !== tight) continue;
        const part = words.slice(i, j + 1);
        const left = Math.min(...part.map((w) => w.x));
        const right = Math.max(...part.map((w) => w.x + w.w));
        const top = Math.min(...part.map((w) => w.y));
        const bottom = Math.max(...part.map((w) => w.y + w.h));
        found.push({
          x: (left + right) / 2,
          y: (top + bottom) / 2,
          w: right - left,
          h: bottom - top,
          // A label stands alone. The same words inside a sentence do not.
          alone: part.length === words.length,
        });
      }
    }
  }
  // Several recognizers can read the same word.
  const places = found.filter(
    (f, i) => !found.slice(0, i).some((g) => away(f, g) < 6),
  );
  const alone = places.filter((p) => p.alone);
  const list = alone.length ? alone : places;
  if (list.length === 1) return list[0];
  if (near && Number.isFinite(near.x) && list.length) {
    const [a, b] = [...list].sort((p, q) => away(p, near) - away(q, near));
    if (away(a, near) < 60 && away(a, near) * 1.6 < away(b, near)) return a;
  }
  return null;
}

module.exports = {
  followPoint,
  snapPoint,
  findInPicture,
  findText,
  pictureHas,
  plain,
  rank,
  StableIds,
  arrangeTree,
  idOf,
  rowText,
  rowName,
  findByLabel,
  pickByLabel,
  describeTwins,
  landedOn,
};
