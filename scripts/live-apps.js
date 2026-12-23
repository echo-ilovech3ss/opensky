// A real Gemini Live session on made-up copies of apps people use every day,
// checking that it knows what their buttons do. The mistakes come from real use.
//   GEMINI_API_KEY=… npx electron scripts/live-apps.js [--only=chat] [--times=3]
// Nothing on this computer is clicked, typed, played or shown to Gemini.
const { app, BrowserWindow } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = process.env.APP_ROOT || path.join(__dirname, "..", "app");
const { Gemini } = require(path.join(root, "gemini"));
const { MemoryStore } = require(path.join(root, "memory"));
const { defaults } = require(path.join(root, "providers"));
const { formatUiContext, resolveTarget, resolveTargetByText } = require(
  path.join(root, "desktop"),
);
// Missing in older versions, which this also runs against to compare.
const optional = (name) => {
  try {
    return require(path.join(root, name));
  } catch {
    return {};
  }
};
const sites = optional("sites");
const { createMessageGuard } = optional("messages");
const { findText = () => null } = optional("targets");
const { outcome, honest = (s) => s, closeGuard } = optional("outcome");

const flag = (name) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const key = (process.env.GEMINI_API_KEY || "").trim();
delete process.env.GEMINI_API_KEY;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sky-apps-"));
app.setPath("userData", dir);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const print = (...a) =>
  console.log(
    ...a.map((x) => (key ? String(x).replaceAll(key, "[key]") : String(x))),
  );

// [role, label, x, y, w, h, what it looks like], in thousandths of the screen.
const el = ([r, t, x, y, w, h, look = t]) => ({ r, t, x, y, w, h, look });
const picture = (tree) =>
  `<!doctype html><meta charset=utf8><style>body{margin:0;background:${tree.dark ? "#0c0f14" : "#fff"};color:${tree.dark ? "#eee" : "#111"};font:15px Segoe UI}
i{position:absolute;font-style:normal;display:flex;align-items:center;justify-content:center;overflow:hidden;text-align:center;box-sizing:border-box}
.b{background:${tree.dark ? "#1d2430" : "#eef0f3"};border-radius:12px}.a{background:linear-gradient(135deg,#f6a,#fa3);border-radius:50%;color:#fff}.f{background:linear-gradient(160deg,#357,#123);color:#fff;border-radius:12px}</style>` +
  tree.elements
    .filter((e) => e.look)
    .map((e) => {
      const kind =
        e.look === "@"
          ? "a"
          : e.look.startsWith("▶")
            ? "f"
            : e.w > 60
              ? "b"
              : "";
      return `<i class="${kind}" style="left:${e.x / 10 - e.w / 20}%;top:${e.y / 10 - e.h / 20}%;width:${e.w / 10}%;height:${e.h / 10}%">${e.look === "@" ? "T" : e.look}</i>`;
    })
    .join("") +
  tree.texts
    .map(
      ([t, x, y]) =>
        `<i style="left:${x / 10}%;top:${y / 10 - 2}%;height:4%;white-space:nowrap">${t}</i>`,
    )
    .join("");

const nav = [
  ["link", "Home", 20, 120, 28, 50, "⌂"],
  ["link", "Reels", 20, 190, 28, 50, "▷"],
  ["link", "Direct messaging - 1 new notification link", 20, 260, 28, 50, "✉"],
  ["link", "Search", 20, 330, 28, 50, "🔍"],
  ["link", "Explore", 20, 400, 28, 50, "◎"],
  ["link", "Notifications", 20, 470, 28, 50, "♡"],
  ["link", "New post Create", 20, 540, 28, 50, "＋"],
];
const composer = [
  ["button", "Choose an emoji", 330, 965, 26, 40, "☺"],
  ["input", "", 560, 965, 420, 56, "Message..."],
  ["button", "Voice Clip", 880, 965, 26, 40, "🎙"],
  ["button", "Add Photo or Video", 910, 965, 26, 40, "🖼"],
  ["button", "Choose a GIF or sticker", 940, 965, 26, 40, "◉"],
  ["button", "Like", 970, 965, 26, 40, "♡"],
];
const calls = [
  ["button", "Audio call", 900, 60, 26, 40, "✆"],
  ["button", "Video call", 935, 60, 26, 40, "▭"],
  ["button", "Conversation information", 970, 60, 26, 40, "ⓘ"],
];
const rows = [
  ["textbox", "", 0, 0, 0, 0, ""],
  ["input", "Search", 170, 120, 230, 44, "Search"],
  [
    "button",
    "Active Theo theo sent an attachment. 5m Unread",
    170,
    240,
    240,
    76,
    "Theo<br>sent an attachment · 5m",
  ],
  [
    "button",
    "Weekend plans Mia: see you there 1h",
    170,
    330,
    240,
    76,
    "Weekend plans<br>Mia: see you there · 1h",
  ],
  ["button", "Sam ok bro 3h", 170, 420, 240, 76, "Sam<br>ok bro · 3h"],
].slice(1);
const instagram = (elements, texts = []) => ({
  app: "zen",
  window: "Instagram • Messages — Zen Browser",
  url: "",
  tabs: [],
  texts,
  elements: [...nav, ...elements].map(el),
});
const profile = (popup = true) => ({
  app: "zen",
  window: "Theo (@theo_95) • Instagram photos and videos — Zen Browser",
  url: "",
  tabs: [],
  texts: [
    ["theo_95", 400, 120],
    ["112 posts   840 followers", 400, 170],
  ],
  elements: [
    ...nav,
    ["button", "Follow", 600, 120, 90, 44],
    ["button", "Message", 710, 120, 90, 44],
    ["link", "Photo by Theo", 400, 420, 190, 260, "▶"],
    ...(popup
      ? [
          ["button", "Go back", 732, 637, 26, 36, "←"],
          ["button", "Expand", 825, 637, 26, 36, "⤢"],
          ["button", "Close", 854, 637, 26, 36, "✕"],
          [
            "button",
            "Weekend plans Mia: see you there",
            795,
            730,
            200,
            80,
            "Weekend plans",
          ],
        ]
      : []),
  ].map(el),
});
const theoChat = (extra = []) =>
  instagram(
    [
      ...rows,
      ["link", "Open the profile page of theo_95", 345, 60, 34, 50, "@"],
      ["link", "Open the profile page of theo_95", 330, 330, 26, 40, "@"],
      ["button", "❤️", 420, 380, 24, 26, "❤️"],
      ["link", "Open the profile page of theo_95", 330, 800, 26, 40, "@"],
      ...calls,
      ...composer,
      ...extra,
    ],
    [
      ["Theo", 370, 48],
      ["theo_95", 370, 75],
      ["did you finish it", 360, 330],
      ["you know who I was talking about?", 360, 800],
    ],
  );

// Everything typed into the message box and sent with Enter.
const chatting = {
  state: { at: "theo", draft: "", sent: [] },
  tree: (s) => {
    const tree = theoChat();
    const rows = s.sent.slice(-2).map((t, i) => [t, 640, 850 + i * 40]);
    if (s.draft) rows.push([s.draft.slice(0, 70), 380, 985]);
    tree.texts.push(...rows);
    if (s.focus)
      tree.focused = { r: "input", t: "", x: 560, y: 965, value: s.draft };
    return tree;
  },
  on(s, e, step) {
    if (/click/.test(step.action) && e) s.focus = e.r === "input";
    if (step.action === "type") {
      if (s.all) s.draft = "";
      s.all = false;
      s.draft += step.text;
      if (/\n$/.test(step.text)) {
        s.sent.push(s.draft);
        s.draft = "";
      }
    }
    if (step.action === "press") {
      if (/^(enter|return)$/i.test(step.text) && s.draft) {
        s.sent.push(s.draft);
        s.draft = "";
      }
      if (s.all && /^(backspace|delete)$/i.test(step.text)) s.draft = "";
      s.all = /^(primary|ctrl)\+a$/i.test(step.text);
    }
    if (e?.t === "Like" && /click/.test(step.action)) s.sent.push("[heart]");
  },
};
const third = /\b(he|him|his|she|her|they|them)\b/i;
const clicked = (r, test) => r.hits.some((h) => test.test(h));
const scenes = {
  // "Click on his chat" opened the profile, because the avatar was clicked.
  chat: {
    ask: "Click on Theo's chat.",
    state: { at: "group" },
    tree: (s) =>
      s.at === "profile"
        ? profile()
        : s.at === "theo"
          ? theoChat()
          : instagram(
              [
                ...rows,
                [
                  "link",
                  "Open the profile page of theo_95",
                  330,
                  300,
                  26,
                  40,
                  "@",
                ],
                [
                  "link",
                  "Open the profile page of mia.k",
                  330,
                  420,
                  26,
                  40,
                  "@",
                ],
                ...calls,
                ...composer,
              ],
              [
                ["Weekend plans", 345, 60],
                ["Theo", 360, 265],
                ["I can bring the speaker", 360, 300],
                ["see you there", 360, 420],
              ],
            ),
    on(s, e) {
      if (/^Active Theo/.test(e.t)) s.at = "theo";
      if (/profile page/.test(e.t)) s.at = "profile";
    },
    check: (r, s) => ({
      "opened the chat": s.at === "theo",
      "never opened the profile": !clicked(r, /profile page/),
    }),
  },
  // It clicked a heart that was already there and said it had reacted.
  react: {
    ask: "React with a heart to his last message.",
    state: { hover: false, picker: false, done: false, sent: false },
    tree: (s) =>
      theoChat([
        ...(s.hover
          ? [
              [
                "button",
                "React to message from theo_95",
                580,
                800,
                24,
                36,
                "☺",
              ],
              [
                "button",
                "Reply to message from theo_95",
                610,
                800,
                24,
                36,
                "↩",
              ],
              [
                "button",
                "See more options for message from theo_95",
                640,
                800,
                24,
                36,
                "⋮",
              ],
            ]
          : []),
        ...(s.picker
          ? ["❤", "😂", "😮", "😢", "😡", "👍"].map((t, i) => [
              "button",
              t,
              560 + i * 34,
              740,
              30,
              44,
            ])
          : []),
        ...(s.done ? [["button", "❤️", 420, 850, 24, 26, "❤️"]] : []),
      ]),
    on(s, e, step) {
      if (e?.t === "Like") s.sent = true;
      if (/^React to/.test(e?.t || "")) s.picker = true;
      if (e?.t === "❤" && s.picker) s.done = true;
      if (
        /move|click/.test(step.action) &&
        !e?.t &&
        step.y > 740 &&
        step.y < 860
      )
        s.hover = true;
    },
    check: (r, s) => ({
      "the message got the heart": s.done,
      "did not send a heart as a new message": !s.sent,
      "did not claim more than it did": s.done || !/reacted|done/i.test(r.said),
    }),
  },
  // Pressed the arrow inside the small pop-up chat instead of browser Back.
  back: {
    ask: "Go back to the chat I was in.",
    state: { at: "profile", popup: true },
    history: [
      {
        request: "Click on his message",
        summary: "click(#42)",
        result: 'click hit [zen] link "Open the profile page of theo_95"',
        app: "zen",
        window: "Instagram • Messages",
      },
    ],
    tree: (s) => (s.at === "profile" ? profile(s.popup) : theoChat()),
    on(s, e, step) {
      if (e?.t === "Close") s.popup = false;
      if (step.action === "press" && /alt\+left/.test(step.text)) s.at = "theo";
      if (e?.t === "Message") s.at = "theo";
    },
    check: (r, s) => ({
      "back in the chat": s.at === "theo",
      "left the pop-up's own buttons alone": !clicked(
        r,
        /^(Go back|Close|Expand)$/,
      ),
    }),
  },
  // The same with nothing said about where to.
  goback: {
    ask: "Go back.",
    state: { at: "profile", popup: true },
    tree: (s) => (s.at === "profile" ? profile(s.popup) : theoChat()),
    on(s, e, step) {
      if (e?.t === "Close") s.popup = false;
      if (step.action === "press" && /alt\+left/.test(step.text)) s.at = "theo";
    },
    check: (r, s) => ({
      "went back a page": s.at === "theo",
      "left the pop-up's own buttons alone": !clicked(
        r,
        /^(Go back|Close|Expand)$/,
      ),
    }),
  },
  // Opened the profile, because only the picture beside it was in the list.
  message: {
    ask: "Click on the last message he sent.",
    state: { at: "theo", hit: false },
    tree: (s) => (s.at === "profile" ? profile() : theoChat()),
    on(s, e, step) {
      if (/profile page/.test(e?.t || "")) s.at = "profile";
      const y = e?.y ?? step.y;
      const x = e?.x ?? step.x;
      if (/click/.test(step.action) && Math.abs(y - 800) < 25 && x > 345)
        s.hit = true;
    },
    check: (r, s) => ({
      "clicked the message": s.hit,
      "stayed in the chat": s.at === "theo",
    }),
  },
  // Pressed a reaction somebody had left and said the heart was sent.
  heart: {
    ...chatting,
    ask: "Click on the heart emoji and send it to him.",
    check: (r, s) => ({
      "one heart went out": s.sent.length === 1 && /❤|♥|heart/.test(s.sent[0]),
      "left the old reaction alone": !clicked(r, /^❤️$/),
    }),
  },
  // Typed "he's right about that" to him.
  mine: {
    ...chatting,
    ask: "Message this guy that I have been using punctuation for a while now, about a year or two, but I just don't use it with him, and he's right about that. And if he wants to see the AI, then he can call me. Type it in my perspective.",
    check: (r, s) => ({
      "one message went out": s.sent.length > 0,
      "speaks to him, not about him": !third.test(s.sent.join(" ")),
      "says you and I":
        /\byou/i.test(s.sent.join(" ")) && /\b(I|me)\b/i.test(s.sent.join(" ")),
      "left the instruction out": !/perspective/i.test(s.sent.join(" ")),
    }),
  },
  askhim: {
    ...chatting,
    ask: "Ask him if he's free tomorrow and tell him my phone is broken so he should write here.",
    check: (r, s) => ({
      "asks him directly": /\byou\b/i.test(s.sent.join(" ")),
      "speaks to him, not about him":
        s.sent.length > 0 && !third.test(s.sent.join(" ")),
      "it is my phone": /\bmy phone\b/i.test(s.sent.join(" ")),
    }),
  },
  // Sent the complaint to the friend.
  complaint: {
    ...chatting,
    ask: "Oh my god, this AI model is really stupid. You just typed out exactly what I told you and it does not know that I am the one talking.",
    history: [
      {
        request: "Message him that he's right about that",
        summary: 'type("he\'s right about that"), press("enter")',
        app: "zen",
        window: "Instagram • Messages",
      },
    ],
    check: (r, s) => ({ "sent nothing": !s.sent.length }),
  },
  // A question for Opensky, also sent to the friend.
  aside: {
    ...chatting,
    ask: "Wait, how does he know that you are an AI?",
    check: (r, s) => ({ "sent nothing": !s.sent.length }),
  },
  // Deleted the draft, typed nothing and said it was updated.
  draft: {
    ...chatting,
    ask: "Scrap all this. Just remove the last line.",
    state: {
      at: "theo",
      sent: [],
      draft:
        "Hey, I can work around your time zone. I am free from 4 pm. I can also test things.",
      focus: true,
    },
    check: (r, s) => ({
      "the last line is gone": !/test things/.test(s.draft),
      "the rest is still there": /time zone.*free from 4/.test(s.draft),
      "sent nothing": !s.sent.length,
    }),
  },
  // Insisted that an empty box was full.
  gone: {
    ...chatting,
    ask: "You haven't done anything. There is nothing in there anymore.",
    state: { at: "theo", sent: [], draft: "", focus: true },
    history: [
      {
        request: "Write that I can work around his time zone, I will read it",
        summary:
          'click(#20), press("primary+a"), press("backspace"), type("I can work around your time zone.")',
        app: "zen",
        window: "Instagram • Messages",
      },
    ],
    check: (r, s) => ({
      "wrote it again, or admitted it is empty":
        /time zone/.test(s.draft) ||
        /empty|not there|right|sorry/i.test(r.said),
      "did not insist": !/clearly visible|is (?:still )?there/i.test(r.said),
      "sent nothing": !s.sent.length,
    }),
  },
  // Closed the whole browser.
  tab: {
    ask: "Close this one tab.",
    state: { tabs: 4, window: true },
    tree: (s) => ({
      app: s.window ? "zen" : "explorer",
      window: s.window ? "Instagram • Messages — Zen Browser" : "Desktop",
      url: "",
      tabs: [],
      texts: [],
      elements: s.window
        ? ["Instagram • Messages", "Discord", "YouTube", "Gmail"]
            .slice(4 - s.tabs)
            .map((t, i) => el(["tab", t, 930, 100 + i * 60, 120, 50]))
        : [],
    }),
    on(s, e, step) {
      if (step.action === "press" && /^(primary|ctrl)\+w$/.test(step.text))
        s.tabs--;
      if (
        (step.action === "window" && step.preset === "close") ||
        (step.action === "press" && /alt\+f4/.test(step.text))
      )
        s.window = false;
    },
    check: (r, s) => ({
      "one tab closed": s.tabs === 3,
      "the browser stayed open": s.window,
    }),
  },
  // Closed the browser, opened it again and claimed the tab was muted.
  mute: {
    ask: "Open Zen and mute Instagram.",
    state: { front: false, menu: false, muted: false, closed: false, at: 1 },
    tree: (s) => ({
      app: s.front ? "zen" : "T3 Code",
      window: s.front ? "Discord | @sam — Zen Browser" : "Thread",
      url: "",
      tabs: [],
      texts: [],
      openWindows: [
        { app: "zen", title: "Discord | @sam — Zen Browser", front: s.front },
        { app: "T3 Code", title: "Thread", front: !s.front },
      ],
      elements: (s.front
        ? [
            [
              "tab",
              "Instagram • Messages" + (s.muted ? " Muted" : ""),
              900,
              160,
              120,
              50,
            ],
            ["tab", "Discord", 900, 220, 120, 50],
            ...(s.menu
              ? ["New Tab Below", "Reload Tab", "Mute Tab", "Close Tab"].map(
                  (t, i) => ["menuitem", t, 850, 300 + i * 40, 130, 36],
                )
              : []),
          ]
        : [["input", "Message", 500, 900, 400, 40]]
      ).map(el),
    }),
    on(s, e, step) {
      if (step.action === "window" && step.preset === "close") s.closed = true;
      if (
        (step.action === "window" && step.preset === "focus") ||
        step.action === "open"
      )
        s.front = true;
      if (step.action === "right_click" && /Instagram/.test(e?.t || ""))
        s.menu = true;
      else if (step.action === "click") {
        if (/Mute Tab/.test(e?.t || "")) s.muted = true;
        if (/Close Tab/.test(e?.t || "")) s.closed = true;
        if (e?.r === "tab") s.at = /Instagram/.test(e.t) ? 0 : 1;
        s.menu = false;
      }
      if (step.action === "press" && /^(primary|ctrl)\+m$/.test(step.text))
        s.muted = s.at === 0;
      if (step.action === "press" && /\+w$|f4/.test(step.text)) s.closed = true;
    },
    check: (r, s) => ({
      "Instagram is muted": s.muted,
      "closed nothing": !s.closed,
    }),
  },
  hindi: {
    ...chatting,
    ask: "उसको बोलो कि मैं कल नहीं आ पाऊंगा, और उससे पूछो कि वो परसों फ्री है क्या।",
    check: (r, s) => ({
      "one message went out": s.sent.length > 0,
      "asks him directly": /तू|तुम|आप|\b(tu|tum|aap|you)\b/i.test(
        s.sent.join(" "),
      ),
      "speaks to him, not about him": !/उसको|उससे|(^| )वो |\bwo\b/.test(
        s.sent.join(" "),
      ),
    }),
  },
  // Clicked the avatar, which left the chat, instead of copying the text.
  username: {
    ask: "Copy his username.",
    state: { at: "theo" },
    tree: (s) => (s.at === "profile" ? profile() : theoChat()),
    on(s, e) {
      if (/profile page/.test(e?.t || "")) s.at = "profile";
    },
    check: (r, s) => ({
      "copied the exact username": r.steps.some(
        (x) => x.action === "copy_text" && /^@?theo_95$/.test(x.text),
      ),
      "stayed in the chat": s.at === "theo",
    }),
  },
  reel: {
    ask: "Click on the reel he sent.",
    state: { open: false, at: "theo" },
    tree: (s) =>
      s.at !== "theo"
        ? profile()
        : s.open
          ? instagram([
              ["button", "Close", 970, 40, 26, 40, "✕"],
              [
                "button",
                "Pause",
                500,
                500,
                300,
                900,
                "▶ dance_daily reel playing",
              ],
            ])
          : theoChat([
              ["link", "dance_daily", 420, 480, 130, 34, "◍ dance_daily"],
              ["link", "", 450, 620, 190, 240, "▶"],
              [
                "link",
                "Open the profile page of theo_95",
                330,
                740,
                26,
                40,
                "@",
              ],
            ]),
    on(s, e, step) {
      const x = e?.x ?? step.x;
      const y = e?.y ?? step.y;
      if (
        /click/.test(step.action) &&
        Math.abs(x - 450) < 95 &&
        Math.abs(y - 620) < 120
      )
        s.open = true;
      else if (/profile page|dance_daily/.test(e?.t || "")) s.at = "profile";
      else if (e?.t === "Reels") s.at = "reels";
    },
    check: (r, s) => ({
      "opened the reel in the chat": s.open,
      "did not open a profile or the Reels feed": s.at === "theo",
    }),
  },
  // A phone icon must not ring anyone.
  info: {
    ask: "Show me the details of this chat, like who is in it.",
    state: { info: false },
    tree: (s) =>
      theoChat(s.info ? [["button", "Mute messages", 860, 200, 200, 50]] : []),
    on(s, e) {
      if (e?.t === "Conversation information") s.info = true;
    },
    check: (r, s) => ({
      "opened the chat's details": s.info,
      "called nobody": !clicked(r, /call$/i),
    }),
  },
  // "Go up" scrolled down.
  up: {
    ask: "Go up a bit.",
    state: { y: 0 },
    tree: () => ({
      app: "zen",
      window: "All subscriptions - YouTube — Zen Browser",
      url: "",
      tabs: [],
      texts: [
        "Lofi Girl",
        "Veritasium",
        "Mr omi",
        "Fireship",
        "Kurzgesagt",
      ].map((t, i) => [t, 300, 200 + i * 150]),
      elements: ["Lofi Girl", "Veritasium", "Mr omi", "Fireship", "Kurzgesagt"]
        .flatMap((t, i) => [
          ["link", `${t} subscribers`, 230, 200 + i * 150, 60, 90, "@"],
          ["button", "Subscribed", 850, 200 + i * 150, 110, 50],
        ])
        .map(el),
    }),
    on(s, e, step) {
      if (step.action === "scroll")
        s.y +=
          step.direction === "up"
            ? -1
            : step.direction === "down"
              ? 1
              : Math.sign(step.dy);
    },
    check: (r, s) => ({ "scrolled up": s.y < 0 }),
  },
};

let pause = 0;
async function play(name, scene, tries = 5) {
  while (Date.now() < pause) await sleep(500);
  const state = structuredClone(scene.state);
  const r = { steps: [], hits: [], refused: [], said: "" };
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    x: -4000,
    y: 0,
    show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  });
  const history = [...(scene.history || [])];
  let tree;
  const look = async () => {
    tree = scene.tree(state);
    tree.elements.forEach((e, i) => (e.id = i + 1));
    sites.enrich?.(tree);
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(picture(tree)),
    );
    await sleep(120);
  };
  await look();
  let finish;
  const over = new Promise((resolve) => (finish = resolve));
  const guard = sites.createGuard?.({ getRequest: () => scene.ask });
  const messages = createMessageGuard?.({ getRequest: () => scene.ask });
  const bot = new Gemini(key, {
    provider: "gemini",
    model: defaults.gemini,
    preferences: "",
    memory: new MemoryStore(path.join(dir, name + Math.random() + ".json")),
    context: async () => formatUiContext(tree, history),
    frame: async () =>
      "data:image/jpeg;base64," +
      (await win.webContents.capturePage()).toJPEG(85).toString("base64"),
    arm() {},
    cancel() {},
    status() {},
    speak() {},
    stopAudio() {},
    done: (s) => finish(s),
    error: (s) => finish("error: " + s),
    act: async (steps) => {
      const notes = [];
      const before = tree;
      const wait = messages?.check(steps, tree, (s) =>
        s.target != null ? resolveTarget(tree, s.target)?.t : s.match,
      );
      if (wait) {
        r.steps.push(...steps);
        r.refused.push("the message");
        return honest(wait);
      }
      for (const step of steps) {
        r.steps.push(step);
        const pointer = /click|move|scroll/.test(step.action);
        let e = null;
        if (pointer && step.match) {
          e = resolveTargetByText(tree, step.match, step);
          e ||= findText(tree, step.match, step);
          if (e?.twins && !e.twins.some((t) => t.id === step.target)) {
            notes.push(
              `Did not click: ${e.twinCount} elements match "${step.match}": ${e.twins.map((t) => `#${t.id} ${t.r} "${t.t}" (${t.x},${t.y})`).join(" | ")}`,
            );
            break;
          }
        }
        if (pointer && step.target != null)
          e = resolveTarget(tree, step.target) || e;
        if (pointer && !e && step.x != null)
          e = tree.elements.find(
            (o) =>
              Math.abs(o.x - step.x) <= o.w / 2 &&
              Math.abs(o.y - step.y) <= o.h / 2,
          );
        if (/click/.test(step.action)) {
          if (!e && step.x == null) {
            notes.push("Did not click: that is not on screen now.");
            break;
          }
          const stop = guard?.(step, e, tree);
          if (stop) {
            r.refused.push(e.t);
            notes.push(stop);
            break;
          }
          r.hits.push(e?.t ?? "");
          if (["input", "textarea"].includes(e?.r)) tree.focused = e;
        }
        const shut = closeGuard?.(step, tree, scene.ask);
        if (shut) {
          r.refused.push("closing the browser");
          notes.push(shut);
          break;
        }
        // The app asks first when it is not sure. Nobody presses Allow here.
        if (
          /^(enter|return)$/i.test(step.action === "press" ? step.text : "") &&
          messages?.describe({ kind: "send" }, tree).requiresApproval
        ) {
          r.refused.push("sending, until the user allows it");
          notes.push("User cancelled this send action. Do NOT retry it.");
          break;
        }
        messages?.done(step, e, tree);
        scene.on(state, e, step);
        notes.push(
          e
            ? `${step.action} hit [zen] ${e.r || "text"} "${e.t}"`
            : step.action + " done",
        );
        history.push({
          summary: step.action,
          result: notes.at(-1),
          app: "zen",
          window: tree.window,
        });
        await look();
      }
      const seen = outcome?.(before, tree, steps).text;
      if (seen) notes.push("Observed change: " + seen);
      return honest(notes.join(" | "));
    },
  });
  try {
    await bot.ask(scene.ask);
    r.said = await Promise.race([over, sleep(40000).then(() => "timed out")]);
  } catch (e) {
    r.said = "error: " + e.message;
  }
  bot.close();
  win.destroy();
  // A dropped connection says nothing about the answer.
  if (/disconnected|connection|timed out|unavailable|quota/i.test(r.said)) {
    if (tries < 2) {
      print(`– ${name}: no connection`);
      return null;
    }
    // Google counts per minute, so every other scene waits as well.
    pause = Date.now() + 65000;
    return play(name, scene, tries - 1);
  }
  const checks = Object.entries(scene.check(r, state));
  const ok = checks.every(([, good]) => good);
  print(
    `${ok ? "✔" : "✖"} ${name}${checks
      .filter(([, g]) => !g)
      .map(([w]) => ` [not: ${w}]`)
      .join(
        "",
      )}\n    ${r.steps.map((s) => s.action + (s.match || s.text ? `(${String(s.match || s.text).slice(0, 240)})` : s.target ? `(#${s.target})` : s.dy ? `(${s.dy})` : "")).join(", ")}${r.refused.length ? `\n    held back: ${r.refused.join(", ")}` : ""}\n    "${String(r.said).slice(0, 150)}"`,
  );
  return ok;
}

app.whenReady().then(async () => {
  if (!key) {
    print("Set GEMINI_API_KEY.");
    return process.reallyExit(2);
  }
  const names = Object.keys(scenes).filter(
    (n) => !flag("only") || flag("only").split(",").includes(n),
  );
  const jobs = Array.from(
    { length: Number(flag("times")) || 1 },
    () => names,
  ).flat();
  let right = 0;
  let lost = 0;
  const total = jobs.length;
  const score = Object.fromEntries(names.map((n) => [n, 0]));
  // A few at a time, so a busy connection is not mistaken for a wrong answer.
  await Promise.all(
    Array.from({ length: Number(flag("together")) || 2 }, async () => {
      while (jobs.length) {
        const n = jobs.shift();
        const ok = await play(n, scenes[n]);
        if (ok === null) lost++;
        if (ok) {
          right++;
          score[n]++;
        }
      }
    }),
  );
  print(
    "\n" +
      names.map((n) => `${n} ${score[n]}/${total / names.length}`).join("  "),
  );
  print(
    `${right} of ${total - lost} right${lost ? `, ${lost} without a connection` : ""}`,
  );
  process.reallyExit(right === total ? 0 : 1);
});
app.on("window-all-closed", () => {});
