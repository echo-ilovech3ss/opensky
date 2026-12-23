// "Speak in English" is a rule until it is changed, however the next sentence
// is heard. An accent must not turn it back.
const names =
  "english|hindi|hinglish|urdu|punjabi|bengali|tamil|telugu|marathi|gujarati|spanish|french|german|portuguese|italian|dutch|polish|russian|ukrainian|turkish|arabic|persian|hebrew|japanese|korean|chinese|mandarin|cantonese|vietnamese|thai|indonesian|malay|filipino|tagalog|swahili|greek|swedish|norwegian|danish|finnish|czech|romanian|hungarian";
const title = (s) => s[0].toUpperCase() + s.slice(1).toLowerCase();
// Not "reply in Hindi to him", which is about a message.
const asks = [
  new RegExp(
    `\\b(?:speak|talk|reply|answer|respond|switch|speaking|talking)(?: back)?(?: to me)?(?: only)?(?: in| to)? (${names})\\b(?! (?:to|for) (?:him|her|them|that|this))`,
    "i",
  ),
  new RegExp(`\\bin (${names})(?: only)?,? please\\b`, "i"),
];
const hindi = [
  [
    /(?:इंग्लिश|इंगलिश|अंग्रेज़ी|अंग्रेजी)\s*(?:में|मे)\s*(?:ही\s*)?(?:बात|बोल|जवाब)/u,
    "English",
  ],
  [/(?:हिंदी|हिन्दी)\s*(?:में|मे)\s*(?:ही\s*)?(?:बात|बोल|जवाब)/u, "Hindi"],
  [/\benglish (?:me|mein) (?:hi )?(?:baat|bol|jawab)/i, "English"],
  [/\bhindi (?:me|mein) (?:hi )?(?:baat|bol|jawab)/i, "Hindi"],
];

function askedLanguage(text) {
  const s = String(text || "").replace(/\s+/g, " ");
  if (
    /\b(?:don'?t|do not|not|stop|why)\b[^.?!]{0,20}\b(?:speak|talk|reply|answer)/i.test(
      s,
    )
  )
    return "";
  for (const re of asks) {
    const hit = re.exec(s);
    if (hit) return title(hit[1]);
  }
  return hindi.find(([re]) => re.test(s))?.[1] || "";
}
function savedLanguage(text) {
  const all = [
    ...String(text || "").matchAll(new RegExp(`\\b(${names})\\b`, "gi")),
  ];
  return all.length === 1 ? title(all[0][1]) : "";
}
const languageRule = (language) =>
  language
    ? `[Reply language] ${language}. The user asked for it, so always speak and write to them in ${language}, even if a sentence sounds like another language. Text for other people stays in the language the user gives it in.`
    : "";
module.exports = { askedLanguage, savedLanguage, languageRule };
