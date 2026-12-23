const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { sites, siteOf, inChat, enrich, createGuard } = require("../app/sites");
const { doubt, createMessageGuard } = require("../app/messages");
const { askedLanguage, savedLanguage } = require("../app/reply-language");
const { formatUiContext, scrollNote } = require("../app/desktop");
const { createActionGate } = require("../app/action-gate");
const { validate } = require("../app/commands");
const { landedOn } = require("../app/targets");
const {
  boxNote,
  outcome,
  honest,
  closeGuard,
  untrue,
} = require("../app/outcome");
const { Gemini } = require("../app/gemini");
const { MemoryStore } = require("../app/memory");

const page = (window, extra = {}) => ({
  app: "zen",
  window,
  url: "",
  elements: [],
  texts: [],
  ...extra,
});
const at = (r, t, x, y, w = 30, h = 40, id) => ({ r, t, x, y, w, h, id });
const enter = { action: "press", text: "enter" };
const insta = "Instagram • Messages — Zen Browser";

test("the app in front is recognised, a page about it is not", () => {
  const id = (t) => siteOf(t)?.id;
  assert.equal(id(page(insta)), "instagram");
  assert.equal(id(page("(3) Discord | @mia — Zen Browser")), "discord");
  assert.equal(id(page("Home / X — Mozilla Firefox")), "x");
  assert.equal(id({ app: "WhatsApp", window: "WhatsApp" }), "whatsapp");
  assert.equal(id(page("Discord vs Slack - YouTube — Zen Browser")), "youtube");
  assert.equal(
    id(page("whatever", { url: "https://www.instagram.com/direct/inbox/" })),
    "instagram",
  );
  assert.equal(id(page("delete instagram - Google Search — Zen")), undefined);
  assert.equal(
    id({ app: "Code", window: "instagram.js - Visual Studio Code" }),
    undefined,
  );
  assert.equal(
    id(page("news", { url: "https://example.com/instagram" })),
    undefined,
  );
  assert.equal(id(null), undefined);
  assert.equal(inChat(page(insta)), true);
  assert.equal(inChat(page("Instagram — Zen Browser")), false);
});

test("the list says what a button does, only where that app is open", () => {
  const elements = () => [
    at("link", "Open the profile page of mia", 330, 300, 26, 40, 1),
    at("input", "", 560, 965, 420, 56, 2),
    at("button", "Like", 970, 965, 26, 40, 3),
  ];
  const tree = enrich(
    page(insta, { elements: elements(), texts: [["see you there", 380, 300]] }),
  );
  const text = formatUiContext(tree);
  assert.match(text, /opens mia's profile and leaves this page/);
  assert.match(text, /"Message box"/);
  assert.match(text, /SENDS a heart/);
  assert.match(text, /"see you there" \(380,300\)/);
  assert.match(text, /How Instagram works/);
  const other = formatUiContext(
    enrich(page("Notes", { elements: elements() })),
  );
  assert.doesNotMatch(other, /How .* works|SENDS|Message box/);
  // The nameless box it stands for still counts as hit.
  assert.equal(
    landedOn(tree.elements[1], {
      app: "zen",
      hit: { r: "input", t: "", x: 560, y: 965, w: 420, h: 56 },
    }),
    true,
  );
  for (const s of sites) assert.ok(s.about.length < 1900, s.id);
});

test("a click that would surprise is held back once, unless asked for", () => {
  let request = "Click on his message";
  let time = 0;
  const guard = createGuard({ getRequest: () => request, now: () => time });
  const click = { action: "click" };
  const avatar = at("link", "Open the profile page of mia", 330, 300);
  const tree = page(insta, { elements: [avatar] });
  assert.match(guard(click, avatar, tree), /not the chat or the message/);
  assert.equal(guard(click, avatar, tree), "", "asked again on purpose");
  assert.match(guard(click, avatar, tree), /Did not click/);
  time += 31000;
  assert.match(guard(click, avatar, tree), /Did not click/, "too long ago");
  request = "Open her profile";
  assert.equal(guard(click, avatar, tree), "");

  request = "show me the chat";
  const held = (e, t = tree) =>
    !!createGuard({ getRequest: () => request })(click, e, t);
  assert.ok(held(at("button", "Audio call", 900, 60)));
  assert.ok(held(at("button", "Like", 970, 965)));
  assert.ok(held(at("button", "❤️", 420, 380)));
  assert.ok(!held(at("button", "Send", 970, 965)));
  assert.ok(!held(at("button", "Mia see you there 1h", 170, 330)));
  const picker = ["❤", "😂", "😮", "😢"].map((t, i) =>
    at("button", t, 560 + i * 34, 740),
  );
  assert.ok(!held(picker[0], page(insta, { elements: picker })));
  const profile = page("Mia • Instagram photos and videos — Zen Browser");
  request = "Go back";
  assert.ok(held(at("button", "Go back", 732, 637), profile));
  request = "Close the little pop-up";
  assert.ok(!held(at("button", "Close", 854, 637), profile));
  assert.equal(
    createGuard({ getRequest: () => "call Mia" })(
      click,
      at("button", "Audio call", 900, 60),
      tree,
    ),
    "",
  );
});

test("messages are written by the user, to the reader", () => {
  const kind = (text, request) => doubt(text, request)?.kind;
  const told =
    "Message this guy that I don't use it with him, and he's right about that, and he can call me.";
  assert.equal(
    kind("I don't use it with him, and he's right about that", told),
    "reader",
  );
  assert.equal(
    kind("I don't use it with you, and you're right about that", told),
    undefined,
  );
  assert.equal(kind("The user says he is late", "tell him I am late"), "voice");
  assert.equal(kind("I'm late", "tell him I am late"), undefined);
});

test("what the user says to Opensky is not a message", () => {
  const kind = (text, request) => doubt(text, request)?.kind;
  for (const said of [
    "This AI model is really stupid and does not know what I say",
    "You typed out exactly what I just told you",
    "How does he know that you are an AI?",
    "भाई यह मॉडल क्या मैं क्या बोलूं",
  ])
    assert.equal(kind(said, said), "talk", said);
  for (const [text, said] of [
    [
      "yes I do know him",
      "Speak in English. And message them that yes, I do know him.",
    ],
    ["are you free tomorrow", "ask are you free tomorrow"],
    ["मैं कल नहीं आऊंगा", "उसको बोलो मैं कल नहीं आऊंगा"],
    ["main kal nahi aaunga", "usko bol do main kal nahi aaunga"],
    ["no puedo ir mañana", "dile que no puedo ir mañana"],
    [
      "I have been using it for a while",
      ["Message him.", "I have been using it for a while"],
    ],
  ])
    assert.equal(kind(text, said), undefined, text);
  // An older request in the same task does not cover a later complaint.
  assert.equal(
    kind("you typed out exactly what I just said now", [
      "Message this guy that I have been using punctuation for two years",
      "you typed out exactly what I just said now",
    ]),
    "talk",
  );
});

test("typing into a search box or the address bar is not a message", () => {
  const guard = createMessageGuard({ getRequest: () => "where is Mia" });
  const type = [{ action: "type", text: "Mia" }, enter];
  for (const t of ["Search", "Email or Phone Number", "Password"]) {
    guard.done({ action: "click" }, { r: "input", t });
    assert.equal(guard.check(type, page(insta)), "", t);
  }
  guard.done({ action: "click" }, { r: "input", t: "Message box" });
  assert.match(guard.check(type, page(insta)), /Did not type/);
  guard.done({ action: "press", text: "primary+l" });
  assert.equal(guard.check(type, page(insta)), "");
});

test("a yes is enough, a complaint is not", () => {
  assert.equal(doubt("You're right", "yes, send it"), null);
  assert.equal(doubt("You're right", "haan theek hai"), null);
  assert.equal(
    doubt("You're right", "this model is stupid, you typed what I told you")
      ?.kind,
    "talk",
  );
});

test("only chats are checked, and the card shows the words", () => {
  const said = "this model really does not understand me";
  const guard = createMessageGuard({ getRequest: () => said });
  const one = { action: "type", text: said };
  const type = [one, enter];
  assert.equal(guard.check(type, page("Notes")), "");
  assert.equal(guard.check([one], page(insta)), "", "a draft is never held");
  assert.equal(
    guard.check(
      type,
      page(insta, { focused: { r: "input", t: "Search", x: 170, y: 120 } }),
    ),
    "",
  );
  assert.match(guard.check(type, page(insta)), /talking to you/);
  assert.equal(guard.check(type, page(insta)), "");
  guard.done(one, null, page(insta));
  const card = guard.describe({ kind: "send", detail: "Enter" }, page(insta));
  assert.equal(card.detail, `“${said}” (Instagram)`);
  assert.equal(card.requiresApproval, true, "never sent by a countdown");
  guard.done({ action: "press", text: "enter" });
  const plain = { kind: "send", detail: "Enter" };
  assert.equal(guard.describe(plain, page(insta)), plain);
});

test("a message on Instagram waits on a card with its text", async () => {
  const cards = [];
  const box = at("input", "", 560, 965, 420, 56, 1);
  const tree = () =>
    enrich(
      page(insta, {
        elements: [{ ...box }],
        focused: { r: "input", t: "", x: 560, y: 965 },
      }),
    );
  let now = tree();
  const said = [];
  const gate = createActionGate({
    platform: "win32",
    focusSettleMs: 0,
    getTree: () => now,
    setTree: (t) => (now = t),
    readTree: async () => tree(),
    getActiveApp: () => "zen",
    messages: createMessageGuard({ getRequest: () => "tell her I am late" }),
    requestConfirm: async (v) => (cards.push(v.detail), { allowed: true }),
  });
  const result = await gate.runBatch(
    [
      { action: "type", text: "I am late" },
      { action: "press", text: "enter" },
    ],
    {
      bounds: { x: 0, y: 0, width: 1000, height: 1000 },
      runStep: async (s) => void said.push(s.action),
    },
  );
  assert.equal(result.stopped, false);
  assert.deepEqual(said, ["type", "press"]);
  assert.deepEqual(cards, ["“I am late” (Instagram)"]);
});

test("a click without a place presses nothing, except after a move", async () => {
  const run = async (steps) => {
    const done = [];
    const notes = [];
    const gate = createActionGate({
      platform: "win32",
      getCursor: async () => ({ x: 5, y: 5 }),
    });
    await gate.runBatch(steps, {
      bounds: { x: 0, y: 0, width: 1000, height: 1000 },
      getLast: () => ({ x: 5, y: 5 }),
      notes,
      runStep: async (s) => void done.push(s.action),
    });
    return { done, notes: notes.join() };
  };
  const bare = await run([
    { action: "click" },
    { action: "press", text: "enter" },
  ]);
  assert.deepEqual(bare.done, []);
  assert.match(bare.notes, /does not say where/);
  assert.deepEqual(
    (await run([{ action: "move", x: 10, y: 10 }, { action: "click" }])).done,
    ["move", "click"],
  );
});

test("chat text can be clicked by its words", async () => {
  const tree = page(insta, { texts: [["see you there", 380, 300]] });
  const spots = [];
  const gate = createActionGate({ platform: "win32", getTree: () => tree });
  await gate.runBatch([{ action: "click", match: "see you there" }], {
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    runStep: async (s) => void spots.push([s.x, s.y]),
  });
  assert.deepEqual(spots, [[380, 300]]);
});

test("up is up, whatever the sign says", () => {
  const dy = (s) => validate([{ action: "scroll", ...s }])[0].dy;
  assert.equal(dy({ direction: "up", dy: 400 }), -400);
  assert.equal(dy({ direction: "up", dy: -400 }), -400);
  assert.equal(dy({ direction: "down" }), 600);
  assert.equal(dy({ dy: -200 }), -200);
  assert.throws(() => dy({}));
  assert.throws(() => dy({ direction: "left" }));
});

test("a scroll reports what really moved", () => {
  const rows = (from) =>
    page("List", {
      elements: Array.from({ length: 8 }, (_, i) =>
        at("link", `Row ${from + i}`, 200, 100 + i * 100),
      ),
    });
  assert.match(scrollNote(rows(5), rows(2), -300), /scrolled up/);
  assert.match(scrollNote(rows(2), rows(5), 300), /scrolled down/);
  assert.match(scrollNote(rows(2), rows(2), 300), /Nothing moved.*end/);
  assert.equal(scrollNote(rows(2), rows(40), 3000), "");
});

test("an asked-for language stays", () => {
  assert.equal(askedLanguage("Speak in English. And message them"), "English");
  assert.equal(askedLanguage("tum english mein baat karo"), "English");
  assert.equal(askedLanguage("हिंदी में बात करो"), "Hindi");
  assert.equal(askedLanguage("I am speaking English"), "English");
  assert.equal(askedLanguage("why do you speak in Hindi"), "");
  assert.equal(askedLanguage("Reply in Spanish to him"), "");
  assert.equal(askedLanguage("open the English course"), "");
  assert.equal(savedLanguage("Reply in English, not in Hindi"), "");
  const memory = new MemoryStore();
  const make = () =>
    new Gemini("AIza-test", {
      provider: "gemini",
      model: "gemini-4-live",
      memory,
    });
  const bot = make();
  assert.equal(bot.languageLine(), "");
  bot.noteLanguage("please speak in English");
  assert.match(bot.languageLine(), /English/);
  assert.match(make().languageLine(), /English/, "and in the next session");
});

test("a used-up quota is named, not called a lost connection", async () => {
  class Socket extends EventEmitter {
    constructor() {
      super();
      queueMicrotask(() =>
        this.emit(
          "close",
          1011,
          Buffer.from("You exceeded your current quota"),
        ),
      );
    }
    send() {}
    close() {}
    terminate() {}
  }
  const bot = new Gemini(
    "AIza-test",
    { provider: "gemini", model: "gemini-4-live", status() {}, error() {} },
    Socket,
  );
  await assert.rejects(bot.connect(), /used up its quota/);
});

// What happened on 23 December: the draft was deleted, the new text was held
// back, and the user heard that it had been updated.
const edit = (text) => [
  { action: "click", match: "Message @mia" },
  { action: "press", text: "primary+a" },
  { action: "press", text: "backspace" },
  { action: "type", text },
];
const chat = page("Discord | @mia — Zen Browser", {
  elements: [at("input", "Message @mia", 434, 967, 400, 40, 1)],
});
async function play(steps, request, runStep = async () => {}) {
  const done = [];
  const notes = [];
  const gate = createActionGate({
    platform: "win32",
    getTree: () => chat,
    readTree: async () => chat,
    getActiveApp: () => "zen",
    messages: createMessageGuard({ getRequest: () => request }),
    requestConfirm: async () => ({ allowed: true }),
  });
  await gate.runBatch(steps, {
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
    notes,
    runStep: async (s) => {
      done.push(s.action);
      return runStep(s);
    },
  });
  return { done, notes: notes.join() };
}

test("a draft can be changed freely, whatever the words were", async () => {
  for (const said of [
    "Scrap all this. Just remove the last line.",
    "Type that out and I will just read it.",
    "Now, click on the message.",
    "You haven't done anything. There is nothing in there anymore.",
  ]) {
    const r = await play(edit("I can work around your time zone."), said);
    assert.deepEqual(r.done, ["click", "press", "press", "type"], said);
    assert.equal(r.notes, "");
  }
});

test("a held message leaves the old text alone", async () => {
  const r = await play(
    [...edit("this model is really stupid"), enter],
    "this model is really stupid",
  );
  assert.deepEqual(r.done, []);
  assert.match(r.notes, /Nothing in the box was changed/);
});

test("losing a draft is always reported", async () => {
  const r = await play(edit("new text"), "change it", async (s) =>
    s.action === "type" ? false : undefined,
  );
  assert.match(r.notes, /DELETED and nothing replaced it.*primary\+z/);
  assert.equal((await play(edit("new text"), "change it")).notes, "");
});

test("the result says what is in the box, and never reads passwords", () => {
  const box = (value, extra) => ({
    ...chat,
    focused: { r: "input", t: "Message @mia", x: 434, y: 967, value, ...extra },
  });
  assert.match(boxNote(box("hello there")), /now says: "hello there"/);
  assert.match(boxNote(box("")), /EMPTY/);
  assert.match(boxNote(box("Message @mia")), /EMPTY/, "only the grey hint");
  assert.equal(boxNote(box(undefined)), "");
  assert.equal(boxNote(box("hunter2", { secret: true })), "");
  assert.match(formatUiContext(box("")), /EMPTY/);
  const typed = [{ action: "type", text: "hello there" }];
  assert.equal(outcome(chat, box(""), typed).ok, false);
  assert.equal(outcome(chat, box("hello there"), typed).ok, true);
  assert.match(
    outcome(chat, box("hello there"), [...typed, enter]).text,
    /NOT sent/,
  );
  assert.equal(outcome(chat, box(""), [...typed, enter]).text, "");
});

test("a tab that did not close is not called closed", () => {
  const tabs = (n) =>
    page("a", {
      elements: Array.from({ length: n }, (_, i) =>
        at("tab", "t" + i, 900, i * 50),
      ),
    });
  const keys = [{ action: "press", text: "primary+w" }];
  assert.match(outcome(tabs(4), tabs(3), keys).text, /a tab was closed/);
  assert.match(outcome(tabs(4), tabs(4), keys).text, /NO tab was closed/);
});

test("closing a tab never closes the browser", () => {
  const close = { action: "window", preset: "close", app: "Zen" };
  const no = (request, step = close) => closeGuard(step, chat, request);
  assert.match(no("Just close the one tab."), /asked for a tab.*primary\+w/);
  assert.match(no("Close it"), /ask first/);
  assert.match(no("Open Zen and mute Instagram"), /did not ask for that/);
  assert.equal(no(["Close it", "yes, do it"]), "");
  assert.match(
    no("close this tab", { action: "press", text: "alt+f4" }),
    /Did not/,
  );
  assert.equal(no("Close the browser"), "");
  assert.equal(no(["close the tab", "no, close the whole browser"]), "");
  assert.match(no(["close the browser", "no, just the tab"]), /Did not/);
  assert.equal(no("close it", { ...close, app: "Notepad" }), "");
});

test("an answer that is not true is noticed", () => {
  const none = { rounds: 0 };
  const missed = { rounds: 2, failed: true };
  const fine = { rounds: 2, failed: false };
  for (const said of [
    "I have updated the draft in the input box without the last line.",
    "The drafted message is clearly visible in the input box.",
    "I've cleared the text box.",
    "I will type that for you right away.",
    "मैंने उसे म्यूट कर दिया है।",
  ]) {
    assert.ok(untrue(said, none), said);
    assert.ok(untrue(said, missed), said);
    assert.equal(untrue(said, fine), "", said);
  }
  for (const said of [
    "He asked whether you finished it.",
    "Sorry, the click did not land.",
    "Shall I send it? I'll type it once you confirm.",
    "Pacific time is 13 and a half hours behind.",
  ])
    assert.equal(untrue(said, none), "", said);
});

test("a failed step is announced as one", () => {
  assert.match(
    honest('Did not click "Mute Tab": covered'),
    /^THIS DID NOT WORK/,
  );
  assert.match(
    honest("Observed change: NO tab was closed"),
    /^THIS DID NOT WORK/,
  );
  assert.equal(honest("click hit button"), "click hit button");
  assert.equal(
    honest('Fine\n\n[Desktop Context]\n"Did not click"'),
    'Fine\n\n[Desktop Context]\n"Did not click"',
  );
});

test("entries of an open menu can be clicked", () => {
  const entry = at("menuitem", "Mute Tab", 850, 500, 100, 25, 3);
  const menu = { r: "menu", t: "", x: 850, y: 600, w: 110, h: 300 };
  assert.equal(landedOn(entry, { app: "zen", hit: menu }), true);
  assert.equal(
    landedOn({ ...entry, y: 900 }, { app: "zen", hit: menu }),
    false,
  );
});

test("one sentence is one message", () => {
  let time = 0;
  const guard = createMessageGuard({
    getRequest: () => "type this out to Opus",
    now: () => time,
  });
  const other = { app: "T3 Code", window: "Thread", elements: [], texts: [] };
  const send = (text) => {
    const steps = [{ action: "type", text }, enter];
    const no = guard.check(steps, other);
    if (!no) for (const s of steps) guard.done(s, null, other);
    return no;
  };
  assert.equal(
    send("And whenever I told it to close the browser, it would"),
    "",
  );
  time = 3000;
  assert.match(send(" act like it did."), /first part already went out/);
  assert.match(send("act like it did without closing it."), /first part/);
  assert.equal(send("Also, look at the logs."), "");
  time = 60000;
  assert.equal(send("thanks"), "");
});

test("a message nobody asked for is never sent by the countdown", async () => {
  const cards = [];
  const gate = createActionGate({
    platform: "win32",
    getTree: () => talk,
    readTree: async () => talk,
    getActiveApp: () => "zen",
    messages: createMessageGuard({ getRequest: () => "this model is stupid" }),
    requestConfirm: async (v) => {
      cards.push(v.requiresApproval);
      return { allowed: false, by: "user" };
    },
  });
  const talk = {
    ...chat,
    focused: { r: "input", t: "Message @mia", x: 434, y: 967 },
  };
  const steps = [{ action: "type", text: "You are right" }, enter];
  const done = [];
  const run = () =>
    gate.runBatch(steps, {
      bounds: { x: 0, y: 0, width: 1000, height: 1000 },
      runStep: async (s) => void done.push(s.action),
    });
  await run();
  assert.deepEqual(done, []);
  await run();
  assert.deepEqual(cards, [true]);
  assert.deepEqual(done, ["type"], "typed, but not sent");
});
