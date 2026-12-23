// A message to a person is written by the user, to that person. What the user
// says to Opensky about it is neither. Both go wrong in ways nobody can take
// back, so doubtful text is held back once with the reason.
const { siteOf, inChat } = require("./sites");

// Asking for a message. At the start of a sentence, or after "and" or
// "please", so that "you typed what I told you" and "what I say" do not count.
const verbs =
  "tell|say|ask|send|reply|respond|answer|message|text|type|write|dm|ping|let|inform|remind|thank|wish|invite|greet|elaborate|explain|add|paste|put|forward|congratulate|apologi[sz]e";
const asks = [
  new RegExp(
    `(?:^|[.,!?;:\\n]\\s*|\\b(?:please|pls|and|then|now|just|also|go|so|ok|okay|hey|yes|yeah|no|you|to|gotta|opensky|again)\\s+)(?:${verbs})\\b`,
    "i",
  ),
  // Dictating without a verb: "message to Mia:", "the reply should be".
  /\b(?:message|reply|answer|text)\s+(?:to|for|should|is|would)\b/i,
  /(?:बोल|कह|लिख|भेज|बता|पूछ|डाल)(?:ो|ना|िए|िये|\s*(?:दो|दे|दीजिए|दीजिये|देना))(?![\p{L}\p{M}])/u,
  /(?:टाइप|मैसेज|मेसेज|रिप्लाई|सेंड|टेक्स्ट|राइट|टेल|आस्क)/u,
  /\b(?:bol|keh|kah|likh|bhej|bata|puch|pooch)\s*(?:o|do|de|dena|na|dijiye)\b/i,
  /\b(?:dile|diles|dígale|escribe|escríbele|manda|mándale|envía|envíale|responde|contesta|pregúntale|schreib\w*|schick\w*|sag\w*|antworte|frag\w*|dis|dites|écris|envoie|réponds|demande|diga|escreva|envie|responda|pergunte|scrivi|manda|rispondi|chiedi|napisz|wyślij|odpisz|напиши|отправь|скажи|ответь|спроси|yaz|gönder|söyle)(?![\p{L}\p{M}])/iu,
];
const asksForMessage = (request) => asks.some((re) => re.test(request));

// The answer to "Shall I send it?".
const agrees =
  /^\W*(?:yes|yeah|yep|yup|sure|ok|okay|fine|correct|exactly|perfect|do it|go ahead|go on|that'?s (?:it|right|good)|haan?|ha|ji|theek|thik|sahi|हाँ|हां|जी|ठीक|सही|कर दो|sí|si|claro|dale|ja|genau|oui|d'accord|sim|да|evet)(?![\p{L}\p{M}])/iu;

const words = (s) =>
  String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .match(/[\p{L}\p{M}\p{N}]+/gu) || [];
// How much of the text is what the user just said.
function overlap(text, request) {
  const said = new Set(words(request));
  const typed = words(text);
  return typed.length
    ? typed.filter((w) => said.has(w)).length / typed.length
    : 0;
}

const aboutReader = /\b(?:he|she)(?:['’](?:s|ll|d))?\b/i;
const toReader =
  /\b(?:tell|ask|message|text|dm|reply to|respond to|answer|write(?: to)?|remind|inform|let|send)\s+(?:him|her|them|this|that|the|my|[A-Z]\w+)\b/i;
const asAssistant =
  /\b(?:as an ai\b|i(?:['’]m| am) (?:an? )?(?:ai (?:assistant|model)|opensky|virtual assistant)|the user (?:says?|said|wants?|asked|would like|is)\b)/i;
// The request itself, typed instead of the message.
const asOrder = /^(?:tell|ask) (?:him|her|them)\b/i;

// request is one sentence, or the last few in the order they were said.
function doubt(text, request) {
  const typed = String(text || "").trim();
  const parts = [request].flat().map((s) => String(s || "").trim());
  // Judge by the sentence the text was made from, not by an older request.
  let from = parts.length - 1;
  for (let i = from; i >= 0; i--)
    if (overlap(typed, parts[i]) > overlap(typed, parts[from])) from = i;
  let said = parts[from] || "";
  // "Message Mia." and then, after a breath, the message itself.
  if (from > 0 && words(parts[from - 1]).length < 7)
    said = `${parts[from - 1]} ${said}`;
  if (!typed || !said) return null;
  if (
    asOrder.test(typed) ||
    (asAssistant.test(typed) && !asAssistant.test(said))
  )
    return {
      kind: "voice",
      why: "it does not read as if the user wrote it. Write as the user, in the first person, speaking to the reader",
    };
  if (
    !asksForMessage(said) &&
    // "Yes, but why did you…" is not agreement.
    !(agrees.test(said) && words(said).length < 9)
  )
    return {
      kind: "talk",
      why: "the user did not ask for a message. They were talking to you. Answer them, or do what they mean, and send nothing. If they want to see it as a draft, type it without enter",
    };
  if (aboutReader.test(typed) && aboutReader.test(said) && toReader.test(said))
    return {
      kind: "reader",
      why: "it says 'he' or 'she'. If that is the person who will read this, write 'you' instead, as in 'you are right' or 'you can call me'",
    };
  return null;
}

const inConversation = (tree) => {
  const site = siteOf(tree);
  return !!site && inChat(tree, site);
};
// Boxes that hold no message.
const searchBox =
  /search|find|address|e-?mail|phone|password|user.?name|\bcode\b|खोज|buscar|suche|recherch/i;
const enter = /^(?:(?:primary|ctrl|cmd)\+)?(?:enter|return)$/i;
const isEnter = (s) =>
  s?.action === "press" && enter.test(String(s.text).trim());
const sendLabel = /^send\b|^(?:भेजें|enviar|senden|envoyer|invia|отправить)/i;
const searchKeys = /^(?:(?:primary|ctrl|cmd|meta)\+[lkfte]|\/|f6)$/i;

function createMessageGuard({ getRequest = () => "", now = Date.now } = {}) {
  let held = { text: "", at: 0 };
  // Typed but not sent yet, to show on the card.
  let draft = { text: "", unsure: false };
  // Where the keyboard went since the screen was last read.
  let into = null;
  let sent = { text: "", at: 0 };
  // Only what goes out can't be taken back. A draft the user is still reading
  // and changing is never held up.
  const outgoing = (steps, tree, labelOf) => {
    let box = into ?? tree?.focused?.t ?? "";
    let text = "";
    for (const s of steps) {
      if (/click/.test(s.action)) {
        const label = labelOf(s) ?? "";
        if (text && sendLabel.test(label)) return text;
        box = label;
      } else if (s.action === "type") {
        if (searchBox.test(box)) continue;
        text += String(s.text || "");
        if (/[\r\n]$/.test(text)) return text;
      } else if (isEnter(s)) {
        if (text) return text;
      } else if (s.action === "press")
        box = searchKeys.test(String(s.text).trim()) ? "search" : box;
    }
    return "";
  };
  const piece = (text) =>
    now() - sent.at < 30000 &&
    (/^\s/.test(text) ||
      (sent.text.length > 40 &&
        !/[.!?…।"')\]]\s*$/.test(sent.text) &&
        /^\p{Ll}/u.test(text)));
  const mayDoubt = (tree) =>
    inConversation(tree) && !searchBox.test(into ?? tree?.focused?.t ?? "");
  return {
    check(steps, tree, labelOf = (s) => s.match ?? null) {
      const raw = outgoing(steps, tree, labelOf);
      const text = raw.trim();
      if (!text) return "";
      const why = piece(raw)
        ? "it is the rest of a sentence, and the first part already went out as its own message. Wait until the user has finished speaking, then send everything in one message"
        : inConversation(tree)
          ? doubt(text, getRequest())?.why
          : "";
      if (!why || (held.text === text && now() - held.at < 60000)) return "";
      held = { text, at: now() };
      return `Did not type or send "${text.slice(0, 80)}": ${why}. Nothing in the box was changed. Only if it is right word for word, send the same steps again.`;
    },
    done(step, element, tree) {
      if (/click/.test(step?.action)) into = element?.t ?? null;
      else if (step?.action === "press")
        into = searchKeys.test(String(step.text).trim()) ? "search" : null;
      else if (["open", "window"].includes(step?.action)) into = null;
      if (isEnter(step) && draft.text) sent = { text: draft.text, at: now() };
      if (step?.action === "type")
        draft = {
          text: (draft.text + String(step.text || "")).slice(-600),
          unsure:
            draft.unsure ||
            (mayDoubt(tree) && doubt(step.text, getRequest())?.kind === "talk"),
        };
      else if (
        step?.action === "press" &&
        /enter|return|backspace|delete|escape|primary\+[axz]/i.test(step.text)
      )
        draft = { text: "", unsure: false };
      else if (["open", "window"].includes(step?.action))
        draft = { text: "", unsure: false };
    },
    // The card shows the words that go out, not the name of a key.
    describe(verdict, tree) {
      if (verdict?.kind !== "send" || !draft.text) return verdict;
      const place = siteOf(tree)?.name || tree?.app || "";
      const text = draft.text.replace(/\s+/g, " ").trim();
      return {
        ...verdict,
        detail: `“${text.length > 180 ? text.slice(0, 179) + "…" : text}”${place ? ` (${place})` : ""}`,
        requiresApproval:
          verdict.requiresApproval ||
          (draft.unsure && !asksForMessage([getRequest()].flat().at(-1) || "")),
      };
    },
  };
}
module.exports = { agrees, asksForMessage, doubt, createMessageGuard };
