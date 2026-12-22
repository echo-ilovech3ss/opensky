// Drawn only on pictures sent to the model, never on the user's screen.
globalThis.pictureNotes = {
  rulers(c, ctx, r) {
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
    if (r.cross) {
      const x = ((r.cross.x - r.x) * c.width) / r.w;
      const y = ((r.cross.y - r.y) * c.height) / r.h;
      for (const [color, width] of [
        ["#ffffff", 5],
        ["#ff1f4b", 2],
      ]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, 7);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          ctx.moveTo(x + dx * 10, y + dy * 10);
          ctx.lineTo(x + dx * 34, y + dy * 34);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  },
  // Numbers of drawn shapes, above each one so the drawing stays visible.
  tags(c, ctx, r) {
    if (!r.shapes?.length) return;
    ctx.save();
    ctx.font = "700 11px -apple-system, BlinkMacSystemFont, monospace";
    ctx.textBaseline = "middle";
    for (const s of r.shapes) {
      const x = ((s.x - r.x) * c.width) / r.w;
      const top = ((s.y - s.h / 2 - r.y) * c.height) / r.h;
      const text = String(s.id);
      const w = Math.ceil(ctx.measureText(text).width) + 6;
      const y = Math.max(1, top - 16);
      if (x < 0 || x > c.width || top < 0 || top > c.height) continue;
      ctx.fillStyle = "rgba(76, 29, 149, 0.9)";
      ctx.fillRect(x - w / 2, y, w, 14);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(text, x - w / 2 + 3, y + 7.5);
    }
    ctx.restore();
  },
  marks(c, ctx, arg) {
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
  },
};
