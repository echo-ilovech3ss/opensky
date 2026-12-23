// What people know about everyday apps and an element list does not say: which
// part of a chat row opens a profile, which heart sends at once, whose Back
// button that is. Told only while that app is in front, right next to the
// button it is about.
const { plain } = require("./targets");

const chatBasics =
  "To open a chat, click its row in the chat list (name and last message). ";
const sites = [
  {
    id: "instagram",
    name: "Instagram",
    test: /\binstagram\b/i,
    chat: /\bmessages\b|\/direct\b/i,
    about:
      "Left icons: Home, Search, Explore, Reels (the general feed), Messages (paper plane), Notifications (heart), Create (plus), profile picture, More (menu). " +
      chatBasics +
      "A round picture or name beside a message, or at the top of a chat, opens that person's PROFILE and leaves the chat. Click a message on its text or bubble. " +
      "React to a message: move the pointer onto its bubble, then use the icons that appear beside it (smiley = react, arrow = reply, dots = more, such as copy or unsend). Small emoji under a message are reactions somebody already gave. " +
      "Message box at the bottom: smiley = emoji picker, microphone = records a voice message, picture = photo, sticker = GIFs, heart at the far right = SENDS a heart at once. With text typed, Send or Enter sends it. " +
      "A shared reel or post is a picture card in the chat: click the middle of the picture. The name on it opens the creator's profile. " +
      "Phone and camera at the top ring the person at once, (i) shows the chat's details. " +
      "Outside Messages, a small chat pop-up sits at the bottom right. Its arrow, Expand and Close only change that pop-up. " +
      "Under a post: heart = like, bubble = comments, paper plane = send to someone, bookmark = save. An opened post, reel or story closes with X or escape. Opening a story tells its owner.",
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    test: /\bwhatsapp\b/i,
    chat: /./,
    about:
      chatBasics +
      "The search box is above the list. The name at the top of an open chat shows contact or group info. The phone and camera icons there ring at once. " +
      "Move onto a message to get its small arrow (Reply, React, Forward, Star, Delete) and a smiley to react. Emoji under a message are reactions already given. " +
      "Message box: plus = attach, smiley = emoji, microphone = starts recording, and it turns into Send once text is typed. The circle icon on the left is Status, not chats. Opening a chat marks it as read.",
  },
  {
    id: "discord",
    name: "Discord",
    test: /\bdiscord\b/i,
    chat: /./,
    about:
      "Far left: the Discord logo opens direct messages, the round icons are servers. The next column lists people or channels: click a row to open it. '#' channels are text. Speaker channels are VOICE: clicking one joins at once with the microphone. " +
      "A name or picture beside a message opens a small profile card, not the chat. Escape closes it. " +
      "Move onto a message for its toolbar (react, reply, forward, dots = more, such as copy or edit). Emoji under a message are reactions: clicking one adds or removes yours. " +
      "Phone and camera at the top of a direct message ring at once. Microphone, headphones and gear at the bottom left are mute, deafen and settings. primary+k finds any person, channel or server. Enter sends.",
  },
  {
    id: "messenger",
    name: "Messenger and Facebook",
    test: /\bmessenger\b|\bfacebook\b/i,
    chat: /\bmessenger\b|\/messages\b|\bchats\b/i,
    about:
      chatBasics +
      "A name or round picture beside a message, comment or post opens a profile. Phone and camera at the top of a chat ring at once. The thumb or emoji at the right end of the message box SENDS it at once. " +
      "Move onto a message for react, reply and more. On a post: Like, Comment and Share act for real, and holding the pointer on Like shows the other reactions. Chat pop-ups at the bottom right have their own Close and Minimize.",
  },
  {
    id: "youtube",
    name: "YouTube",
    test: /\byoutube\b|\byoutu\.be\b/i,
    about:
      "The thumbnail or title plays a video. The round picture or channel name opens the channel. Three dots beside a title = more (save, not interested). A video that starts under the pointer is only a preview until it is clicked. " +
      "'Subscriptions' on the left shows new videos. The list of all channels is behind 'All subscriptions' (also called Manage), and it loads more while scrolling down. The Shorts shelf has its own 'View all', which leaves to Shorts. " +
      "'Subscribe' acts at once. 'Subscribed' with a bell opens a menu with notifications and Unsubscribe. On a video: thumbs = like and dislike, Share, dots = more. " +
      "Keys in the player: k pause, j and l back and forward 10 s, m mute, f fullscreen, c captions, shift+n next video, / search.",
  },
  {
    id: "x",
    name: "X (Twitter)",
    test: /\bx\.com\b|\btwitter\b| \/ x\b/i,
    chat: /\/messages\b|\bmessages\b|\bchat\b/i,
    about:
      "Click a post's text to open it. Its picture opens large. The round picture, name or @name opens the profile. " +
      "Under a post, left to right: bubble = reply, two arrows = repost (asks Repost or Quote), heart = like at once, bars = views, bookmark = save, arrow = share. Three dots on a post = more, such as delete, mute or block. " +
      "Left column: Home, Explore, Notifications, Chat or Messages, Bookmarks, Profile, More. Post opens the composer, and the button inside it publishes. The arrow at the top left of a page is Back.",
  },
  {
    id: "gmail",
    name: "Gmail",
    test: /\bgmail\b|\bmail\.google\b/i,
    about:
      "Click the sender or subject to open a mail. In a row, from the left: checkbox = select, star = star. Icons at the right end appear under the pointer: archive, delete, mark unread, snooze. " +
      "Archive (box with a down arrow) keeps a mail in All Mail, the bin deletes it. Compose is at the top left and opens a window at the bottom right with its own minimize, full screen and close. Closing keeps a draft. " +
      "In an open mail: arrow = reply, dots = more, and Reply all answers everyone. The arrow at the top left goes back to the list. The Send button or primary+enter sends.",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    test: /\blinkedin\b/i,
    chat: /\bmessaging\b/i,
    about:
      "A name or picture opens the profile. Connect sends an invitation and Follow follows, both at once. Message opens a chat pop-up at the bottom right with its own close and expand. Under a post: Like, Comment, Repost, Send. " +
      chatBasics +
      "In some chats Enter sends, in others it starts a new line and Send is needed.",
  },
  {
    id: "reddit",
    name: "Reddit",
    test: /\breddit\b/i,
    chat: /\bchat\b/i,
    about:
      "Click a post's title to open it. r/name opens the community and u/name the person. Arrows = vote up or down at once. The bubble opens the comments, Share copies or sends a link. Join joins the community at once. A line or minus beside a comment folds it.",
  },
  {
    id: "tiktok",
    name: "TikTok",
    test: /\btiktok\b/i,
    chat: /\bmessages\b/i,
    about:
      "Beside a video, top to bottom: picture = profile (its plus follows at once), heart = like, bubble = comments, bookmark = save, arrow = share. Click the video to pause. Up and down arrows change the video.",
  },
  {
    id: "telegram",
    name: "Telegram",
    test: /\btelegram\b/i,
    chat: /./,
    about:
      chatBasics +
      "The name at the top shows the profile or group info. The phone icon rings at once. Right-click a message for reply, react, copy, forward and delete. Message box: paper clip = attach, smiley = emoji, microphone = records, and turns into Send once text is typed.",
  },
  {
    id: "slack",
    name: "Slack",
    test: /\bslack\b/i,
    chat: /./,
    about:
      "Left: '#' channels and direct messages, click a row to open it. A name or picture beside a message opens a profile panel. Move onto a message for react, reply in thread, forward and more. 'N replies' opens the thread at the right, which has its own message box. Headphones = starts a huddle, a live call. primary+k finds anything.",
  },
  {
    id: "spotify",
    name: "Spotify",
    test: /\bspotify\b/i,
    about:
      "The title opens the song's album, the artist's name opens the artist. To play, use the round green or white play button, or double-click a song's row. Plus = save to Liked Songs. Bottom: shuffle, previous, play or pause, next, repeat. Right end: queue, devices, volume.",
  },
];

const where = (tree) => `${tree?.window || ""} ${tree?.url || ""}`;
const browsers =
  /\b(?:zen|chrome|chromium|msedge|edge|firefox|brave|opera|vivaldi|arc|safari|librewolf|waterfox|browser|comet|dia|helium)\b/i;
const searches =
  /\b(?:google search|bing|duckduckgo|brave search|perplexity|wikipedia)\b/i;
// A page about Instagram is not Instagram, so the address or the app itself
// decides, then the end of the title, where pages put their own name.
function siteOf(tree) {
  if (!tree) return null;
  const app = String(tree.app || "");
  if (app && !browsers.test(app))
    return sites.find((s) => s.test.test(app)) || null;
  let host = "";
  try {
    host = new URL(tree.url).hostname;
  } catch {}
  if (host) return sites.find((s) => s.test.test(host)) || null;
  const title = String(tree.window || "");
  if (searches.test(title)) return null;
  let best = null;
  let at = -1;
  for (const s of sites) {
    const i = title.search(
      new RegExp(`(?:${s.test.source})(?!.*(?:${s.test.source}))`, "i"),
    );
    if (i > at) {
      at = i;
      best = s;
    }
  }
  return best;
}
const inChat = (tree, site = siteOf(tree)) => !!site?.chat?.test(where(tree));

const emojiOnly = (t) =>
  /\p{Extended_Pictographic}/u.test(t) && !/[\p{L}\p{N}]/u.test(t);

const asked = {
  profile:
    /profil|perfil|प्रोफ|bio\b|account|avatar|picture|photo|dp\b|who is|page/i,
  call: /call|ring\b|phone|dial|कॉल|फोन|फ़ोन|llam|anruf|appel|facetime|huddle/i,
  heart: /heart|like|love|❤|🧡|💛|💚|💙|💜|🖤|दिल|हार्ट|लाइक|corazón|herz|cœur/i,
  record: /voice|record|audio|वॉइस|आवाज|रिकॉर्ड|voz|sprach/i,
  follow: /follow|फॉलो|फ़ॉलो|subscri|सब्सक्राइब|connect|join|segui|abonn/i,
  popup: /pop.?up|small|little|corner|expand|window|close|hide/i,
};

// What pressing this does, when the label alone misleads. unless holds words
// in the request that show it is wanted. Without them, a click is held once.
function effectOf(e, tree, site = siteOf(tree)) {
  const t = String(e?.t || "").trim();
  if (!t || !site || e.r === "tab" || e.r === "taskbar") return null;
  const chat = inChat(tree, site);
  const person = /^open the profile page of (.+)$/i.exec(t);
  if (person)
    return {
      does: `opens ${person[1].slice(0, 40)}'s profile and leaves this page. It is not the chat or the message`,
      instead: chat
        ? "Click the chat's row or the message text instead. To copy the name, use copy_text."
        : "",
      unless: asked.profile,
    };
  if (
    /^(?:start (?:a )?)?(?:audio|voice|video|phone) call\b|^start huddle/i.test(
      t,
    )
  )
    return {
      does: "RINGS them at once",
      instead: "",
      unless: asked.call,
    };
  if (/\(voice channel\)|^voice channel\b/i.test(t))
    return {
      does: "JOINS that voice channel at once, with the microphone",
      instead: "",
      unless: /join|voice|vc\b|call|hop in|जॉइन/i,
    };
  if (chat && /^(?:like|send a? ?like)$/i.test(t) && e.y > 850)
    return {
      does: "SENDS a heart or thumb into the chat at once. It does not react to a message",
      instead:
        "To react, move onto the message and use the smiley that appears beside it.",
      // Reacting with a heart is not sending one.
      unless: /send|भेज|सेंड|envía|schick/i,
    };
  if (/^(?:voice clip|(?:record )?voice message|record audio)$/i.test(t))
    return {
      does: "starts recording a voice message",
      instead: "",
      unless: asked.record,
    };
  if (chat && ["button", "link"].includes(e.r) && emojiOnly(t)) {
    // Several in one line are a picker, which is there to be clicked.
    const line = tree.elements.filter(
      (o) => Math.abs(o.y - e.y) < 12 && emojiOnly(String(o.t || "")),
    );
    if (line.length < 3)
      return {
        does:
          site.id === "discord"
            ? "is a reaction on a message. Clicking adds or removes yours"
            : "is a reaction somebody already gave. Clicking only shows who",
        instead:
          "To react, move onto the message and use the smiley that appears. To send an emoji, type it in the message box.",
        unless: /who|reactions|किसने/i,
      };
  }
  if (
    site.id === "instagram" &&
    !chat &&
    /^(?:go back|back|expand|close)$/i.test(t) &&
    e.x > 620 &&
    e.y > 450
  )
    return {
      does: "belongs to the small chat pop-up. It does not move the page",
      instead: `To go back to the previous page, press ${process.platform === "darwin" ? "primary+[" : "alt+left"}.`,
      unless: asked.popup,
    };
  if (site.id === "instagram" && /^reels$/i.test(t))
    return { does: "opens the general Reels feed, not one somebody sent" };
  if (/^(?:follow|follow back|subscribe|connect)$/i.test(t))
    return { does: "acts at once", instead: "", unless: asked.follow };
  return null;
}

// Adds what the app leaves out: a name for the nameless message box, and what
// misleading buttons do.
function enrich(tree) {
  const site = siteOf(tree);
  if (!site || !Array.isArray(tree.elements)) return tree;
  tree.site = site.id;
  if (inChat(tree, site)) {
    const boxes = tree.elements.filter(
      (e) =>
        ["input", "textarea"].includes(e.r) &&
        !plain(e.t) &&
        e.y > 700 &&
        e.w > 60,
    );
    if (boxes.length === 1) {
      boxes[0].t = "Message box";
      if (
        tree.focused &&
        !plain(tree.focused.t) &&
        Math.abs(tree.focused.y - boxes[0].y) < 25
      )
        tree.focused.t = "Message box";
    }
  }
  for (const e of tree.elements) {
    const effect = effectOf(e, tree, site);
    if (effect) e.does = effect.does;
  }
  return tree;
}

function aboutSite(tree) {
  const site = siteOf(tree);
  return site ? `How ${site.name} works: ${site.about}` : "";
}

// Holds a click back once when it would do something else than its label
// suggests and the request does not mention it. Sent again, it goes through.
function createGuard({ getRequest = () => "", now = Date.now } = {}) {
  let held = { key: "", at: 0 };
  return (step, e, tree) => {
    if (!["click", "double_click"].includes(step?.action) || !e?.t) return "";
    const effect = effectOf(e, tree);
    if (!effect?.unless) return "";
    if (effect.unless.test(String(getRequest() || ""))) return "";
    const key = e.rid || `${e.r}|${e.t}`;
    if (held.key === key && now() - held.at < 30000) {
      held = { key: "", at: 0 };
      return "";
    }
    held = { key, at: now() };
    return `Did not click ${e.r} "${e.t}": it ${effect.does}. ${effect.instead ? effect.instead + " " : ""}Only if the user really asked for this, send the same click again.`;
  };
}

module.exports = {
  sites,
  siteOf,
  inChat,
  effectOf,
  enrich,
  aboutSite,
  createGuard,
};
