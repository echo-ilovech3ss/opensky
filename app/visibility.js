// Only restore a window we parked ourselves. User-initiated hides take priority.
class Visibility {
  constructor(win) {
    this.win = win;
  }
  park(point, force = false) {
    if (!this.win.isVisible() || (!force && this.win.isFocused())) return false;
    if (point) {
      const b = this.win.getBounds();
      if (
        point.x < b.x ||
        point.y < b.y ||
        point.x >= b.x + b.width ||
        point.y >= b.y + b.height
      )
        return false;
    }
    this.parked = true;
    this.win.hide();
    return true;
  }
  dodge(point, area, margin = 16) {
    if (!this.win.isVisible() || !point || !area) return false;
    const b = this.win.getBounds();
    if (
      point.x < b.x - margin ||
      point.y < b.y - margin ||
      point.x >= b.x + b.width + margin ||
      point.y >= b.y + b.height + margin
    )
      return false;
    const leftX = Math.round(area.x + margin);
    const rightX = Math.round(area.x + area.width - b.width - margin);
    const nextX =
      point.x < area.x + area.width / 2
        ? Math.max(leftX, rightX)
        : Math.min(leftX, rightX);
    const nextY = Math.max(
      area.y + 8,
      Math.min(b.y, area.y + area.height - b.height - 8),
    );
    this.win.setBounds({
      x: nextX,
      y: nextY,
      width: b.width,
      height: b.height,
    });
    return true;
  }
  restore() {
    if (!this.parked) return;
    this.parked = false;
    if (!this.win.isDestroyed() && !this.win.isVisible())
      this.win.showInactive();
  }
}
module.exports = { Visibility };
