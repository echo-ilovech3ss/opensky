// Opensky's own pointer. The head is always the true position. The tail trails
// behind it, so a fast move stretches into a needle, lands as a dot and opens
// back into a pointer.
const aiPointer = (() => {
  const svg = document.getElementById("sky-ai-cursor");
  const [streak, rim, body] = svg.querySelectorAll("path");
  const press = svg.querySelector(".press");
  const longest = 130;
  let goal = null;
  let head = null;
  let tail = null;
  let open = 0;
  let frame = 0;
  let last = 0;
  let dragging = false;

  function draw() {
    const gap = Math.hypot(head.x - tail.x, head.y - tail.y);
    const flying = gap > 16;
    svg.style.transform = `translate3d(${head.x}px, ${head.y}px, 0)`;
    streak.style.display = flying ? "" : "none";
    press.style.display = flying ? "none" : "";
    if (flying) {
      const reach = Math.min(1, longest / gap);
      streak.setAttribute(
        "d",
        needlePath(
          {
            x: heart.x + (tail.x - head.x) * reach,
            y: heart.y + (tail.y - head.y) * reach,
          },
          heart,
        ),
      );
      return;
    }
    const d = pointerPath(open);
    rim.setAttribute("d", d);
    body.setAttribute("d", d);
  }

  function tick(now) {
    const passed = Math.min(50, now - last);
    last = now;
    const follow = (point, to, time) => {
      const part = 1 - Math.exp(-passed / time);
      point.x += (to.x - point.x) * part;
      point.y += (to.y - point.y) * part;
      return Math.hypot(to.x - point.x, to.y - point.y);
    };
    const ahead = follow(head, goal, 14);
    const behind = follow(tail, head, dragging ? 1 : 62);
    if (behind > 16) open = 0;
    else open += (1 - open) * (1 - Math.exp(-passed / 45));
    const still = ahead < 0.2 && behind < 0.3 && open > 0.995;
    if (still) {
      head = { ...goal };
      tail = { ...goal };
      open = 1;
    }
    draw();
    frame = still ? 0 : requestAnimationFrame(tick);
  }

  return {
    move(x, y, drag = false) {
      goal = { x, y };
      dragging = drag;
      const hidden = !svg.classList.contains("visible");
      if (hidden || calm.matches) {
        head = { x, y };
        tail = { x, y };
        open = calm.matches ? 1 : 0;
        draw();
      }
      svg.classList.add("visible");
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    },
    click() {
      const ring = document.createElement("div");
      ring.className = "sky-ring";
      ring.style.left = goal.x + "px";
      ring.style.top = goal.y + "px";
      document.body.append(ring);
      setTimeout(() => ring.remove(), 460);
      if (!calm.matches)
        press.animate(
          [{ scale: 1 }, { scale: 0.84, offset: 0.3 }, { scale: 1 }],
          { duration: 240, easing: "ease-out" },
        );
    },
    hide() {
      svg.classList.remove("visible");
    },
  };
})();
