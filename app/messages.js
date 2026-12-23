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
      why: "the user did not ask for a message. They were talking to you. Answer them, or do what they mean, and send nothing",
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
const searchBox = /search|find|address|खोज|buscar|suche|recherch/i;
const searchKeys = /^(?:(?:primary|ctrl|cmd|meta)\+[lkfte]|\/|f6)$/i;

function createMessageGuard({ getRequest = () => "", now = Date.now } = {}) {
  let held = { text: "", at: 0 };
  // Typed but not sent yet, to show on the card.
  let draft = { text: "", unsure: false };
  // Where the keyboard went since the screen was last read.
  let into = null;
  return {
    check(step, tree) {
      if (
        step?.action !== "type" ||
        !inConversation(tree) ||
        searchBox.test(into ?? tree?.focused?.t ?? "")
      )
        return "";
      const text = String(step.text || "").trim();
      const found = doubt(text, getRequest());
      if (!found) return "";
      if (held.text === text && now() - held.at < 60000) {
        draft.unsure = found.kind === "talk";
        return "";
      }
      held = { text, at: now() };
      return `Did not type "${text.slice(0, 80)}": ${found.why}. Only if it is right word for word, send the same text again.`;
    },
    done(step, element) {
      if (/click/.test(step?.action)) into = element?.t ?? null;
      else if (step?.action === "press")
        into = searchKeys.test(String(step.text).trim()) ? "search" : null;
      else if (["open", "window"].includes(step?.action)) into = null;
      if (step?.action === "type")
        draft = {
          text: (draft.text + String(step.text || "")).slice(-600),
          unsure: draft.unsure,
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
        requiresApproval: verdict.requiresApproval || draft.unsure,
      };
    },
  };
}
module.exports = { asksForMessage, doubt, createMessageGuard };
