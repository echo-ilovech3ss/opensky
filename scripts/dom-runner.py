#!/usr/bin/env python3
"""Headless Chromium DOM bridge (JSON-lines over stdin/stdout) for real click benchmarking."""
import base64
import json
import sys
from playwright.sync_api import sync_playwright

W, H = 1280, 720

READ_TREE_JS = """() => {
  const W = window.innerWidth, H = window.innerHeight;
  const modal = document.querySelector('[role="dialog"]');
  const norm = (v, size) => Math.max(0, Math.min(1000, Math.round(v * 1000 / size)));
  const sel = 'button, a, input, textarea, select, [role="tab"], [role="button"]';
  const els = [];
  let offAbove = 0, offBelow = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cy < 0) { offAbove++; continue; }
    if (cy > H) { offBelow++; continue; }
    if (cx < 0 || cx > W) continue;
    const tag = el.tagName.toLowerCase();
    let role = tag === 'textarea' ? 'textarea' : tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : 'input') : tag === 'select' ? 'combobox' : (el.getAttribute('role') || 'button');
    let label = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || '').replace(/\\s+/g, ' ').trim();
    const row = el.closest('tr');
    if (row) {
      const rowName = row.querySelector('td strong')?.innerText?.trim();
      if (rowName && label) label = label + ' (' + rowName + ')';
    }
    const inModal = !!(modal && modal.contains(el));
    const occluded = !!(modal && !modal.contains(el));
    if (occluded) continue;
    els.push({
      r: role,
      t: label.slice(0, 60),
      x: norm(cx, W),
      y: norm(cy, H),
      w: Math.max(1, norm(r.width, W)),
      h: Math.max(1, norm(r.height, H)),
      id: el.id || '',
      inModal,
      occluded,
    });
  }
  const tabs = [...document.querySelectorAll('[role="tab"]')].map(t => t.innerText.trim());
  const active = document.activeElement;
  const focused = active && active !== document.body ? {
    r: active.tagName.toLowerCase() === 'textarea' ? 'textarea' : active.tagName.toLowerCase() === 'input' ? 'input' : 'control',
    t: (active.getAttribute('aria-label') || active.innerText || '').trim().slice(0, 60),
    x: 0, y: 0,
  } : null;
  return {
    app: 'chromium-sim',
    window: document.title || 'App',
    url: 'https://sim.local/',
    tabs,
    focused,
    elements: els.slice(0, 85),
    offscreenAbove: offAbove,
    offscreenBelow: offBelow,
  };
}"""

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": W, "height": H})
        sys.stdout.write(json.dumps({"ready": True}) + "\n")
        sys.stdout.flush()
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req = json.loads(line)
            cmd = req.get("cmd")
            try:
                if cmd == "load":
                    page.set_content(req["html"], wait_until="load")
                    resp = {"ok": True}
                elif cmd == "tree":
                    resp = {"ok": True, "tree": page.evaluate(READ_TREE_JS)}
                elif cmd == "frame":
                    tree = page.evaluate(READ_TREE_JS)
                    page.evaluate("""(els) => {
                      let layer = document.getElementById('__som_layer');
                      if (layer) layer.remove();
                      layer = document.createElement('div');
                      layer.id = '__som_layer';
                      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:999999';
                      els.forEach((e, idx) => {
                        const tag = document.createElement('span');
                        tag.textContent = '#' + (idx + 1);
                        tag.style.cssText = 'position:fixed;left:' + (e.x * window.innerWidth / 1000 - 12) + 'px;top:' + Math.max(0, e.y * window.innerHeight / 1000 - e.h * window.innerHeight / 2000 - 10) + 'px;background:#facc15;color:#000;font:700 9px sans-serif;padding:0 3px;border-radius:3px;border:1px solid #000';
                        layer.appendChild(tag);
                      });
                      document.body.appendChild(layer);
                    }""", tree["elements"])
                    jpg = page.screenshot(type="jpeg", quality=82)
                    page.evaluate("() => document.getElementById('__som_layer')?.remove()")
                    resp = {"ok": True, "tree": tree, "frame": "data:image/jpeg;base64," + base64.b64encode(jpg).decode()}
                elif cmd == "click":
                    px = req["x"] * W / 1000.0
                    py = req["y"] * H / 1000.0
                    hit = page.evaluate("""([x, y]) => {
                      const el = document.elementFromPoint(x, y);
                      if (!el) return null;
                      const t = el.closest('button,a,input,textarea,select,[role="tab"],[role="button"]') || el;
                      return { tag: t.tagName.toLowerCase(), id: t.id || '', text: (t.getAttribute('aria-label') || t.innerText || '').trim().slice(0, 60) };
                    }""", [px, py])
                    page.mouse.click(px, py)
                    resp = {"ok": True, "hit": hit}
                elif cmd == "type":
                    page.keyboard.insert_text(req["text"])
                    resp = {"ok": True}
                elif cmd == "press":
                    k = req["key"].replace("primary+", "Control+").replace("return", "Enter").replace("enter", "Enter")
                    page.keyboard.press(k)
                    resp = {"ok": True}
                elif cmd == "scroll":
                    page.evaluate("(dy) => window.scrollBy(0, dy)", req.get("dy", 400))
                    resp = {"ok": True}
                elif cmd == "events":
                    resp = {"ok": True, "events": page.evaluate("() => window.__events || []")}
                elif cmd == "zoom":
                    x = max(0, int(req["x"] * W / 1000))
                    y = max(0, int(req["y"] * H / 1000))
                    w = max(20, min(W - x, int(req["w"] * W / 1000)))
                    h = max(20, min(H - y, int(req["h"] * H / 1000)))
                    jpg = page.screenshot(type="jpeg", quality=90, clip={"x": x, "y": y, "width": w, "height": h})
                    resp = {"ok": True, "image": base64.b64encode(jpg).decode()}
                elif cmd == "quit":
                    break
                else:
                    resp = {"ok": False, "err": "unknown cmd"}
            except Exception as e:
                resp = {"ok": False, "err": str(e)}
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
        browser.close()

if __name__ == "__main__":
    main()
