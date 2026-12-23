// What an action really did, read back from the screen. Without this a model
// that expects success reports success.
const { plain } = require("./targets");
const { agrees } = require("./messages");

const editable = new Set([
  "input",
  "textarea",
  "search",
  "combobox",
  "document",
]);
// Text of the focused box: null when unknown, "" when it is empty.
function boxText(tree) {
  const f = tree?.focused;
  if (!f || f.secret || typeof f.value !== "string" || !editable.has(f.r))
    return null;
  const text = f.value.replace(/[\u200b\ufeff]/g, "").trim();
  // An empty box can report its grey hint as text.
  return plain(text) === plain(f.t) ? "" : text;
}
function boxNote(tree) {
  const text = boxText(tree);
  if (text == null) return "";
  if (!text) return "The text box is EMPTY now";
  return `The text box now says: "${text.length > 500 ? text.slice(0, 300) + " … " + text.slice(-180) : text}"`;
}

const tabsOf = (tree) => (tree?.elements || []).filter((e) => e.r === "tab");
const isKey = (s, re) => s.action === "press" && re.test(String(s.text).trim());
const closesTab = (s) => isKey(s, /^(?:primary|ctrl|cmd)\+w$/i);

// ok is false when it is worth looking again a moment later.
function outcome(before, after, steps = []) {
  const notes = [];
  let ok = true;
  if (steps.some(closesTab) && before && after && before.app === after.app) {
    const old = tabsOf(before);
    const now = tabsOf(after);
    if (old.length > 1) {
      if (now.length < old.length)
        notes.push(`Tabs: ${old.length} -> ${now.length}, a tab was closed`);
      else {
        ok = false;
        notes.push(
          "NO tab was closed. It may be pinned, or the page asks something first. Look, and tell the user",
        );
      }
    }
  }
  const last = steps.findLast((s) => !["wait", "say"].includes(s.action));
  const typed = steps.findLast((s) => s.action === "type");
  if (
    last?.action === "type" ||
    isKey(last || {}, /backspace|delete|(?:primary|ctrl|cmd)\+[vxz]$/i) ||
    last?.action === "paste"
  ) {
    const note = boxNote(after);
    if (note) notes.push(note);
    if (typed && last.action === "type" && boxText(after) === "") ok = false;
  } else if (typed && isKey(last || {}, /enter|return/i)) {
    // Most boxes empty themselves once the message is out.
    const left = boxText(after);
    const wanted = plain(typed.text);
    if (left && wanted.length > 3 && plain(left).includes(wanted)) {
      ok = false;
      notes.push("NOT sent: the text is still in the box");
    }
  }
  return { text: notes.join("; "), ok };
}

const failed =
  /\bDid not \w+|\bBlocked typing|\bSkipped Enter|\bNO tab was closed|\bNOT sent|\bCancelled:|\bUser cancelled|\bApp not running|\bCould not \w+/;
// Said right beside the result, where it is read before the answer is spoken.
const didFail = (output) =>
  failed.test(String(output || "").split("[Desktop Context]")[0]);
const honest = (output) =>
  didFail(output)
    ? "THIS DID NOT WORK as asked. Do it another way now, or tell the user plainly what did not happen. Never say it is done.\n" +
      output
    : output;

const deeds =
  "typed|written|wrote|updated|changed|edited|rewritten|removed|deleted|cleared|sent|closed|opened|reopened|muted|unmuted|clicked|pressed|moved|copied|pasted|added|switched|scrolled|saved|replaced|turned|renamed|paused|liked|reacted";
const saysDone = new RegExp(
  `\\b(?:I|we)(?:['’]ve| have)? (?:(?:just|now|also|already|successfully|only) )*(?:${deeds})\\b|\\b(?:is|are|has been|have been) (?:now |successfully |clearly |already )*(?:${deeds}|visible)\\b|(?:कर|भेज|लिख|हटा|बदल|खोल|दे|बना)\\s*(?:दिया|दी|दिए)\\s*(?:है|हैं)|गया हूँ|गई हूँ|\\b(?:kar|bhej|likh|hata|badal|khol) (?:diya|di|diye) ha`,
  "iu",
);
const promises =
  /\b(?:I will|I['’]ll|let me|I['’]m going to|I am going to) (?:(?:now|just|quickly|go ahead and) )*(?:type|write|update|change|edit|remove|delete|clear|send|close|open|mute|click|move|copy|paste|add|switch|scroll|fix|do|try|look|check)\b/i;
// What is wrong with an answer that is about to end the task, or "".
function untrue(reply, { rounds = 0, failed: missed = false } = {}) {
  const said = String(reply || "");
  if (rounds && !missed) return "";
  if (saysDone.test(said))
    return rounds
      ? "Your last step did NOT work, but you said it was done."
      : "You said something was done, but you did nothing on the computer in this turn.";
  // A question waits for the user, so nothing is owed yet.
  if (
    promises.test(said) &&
    !/[?？]|\b(?:let me know|if you|once you|when you|wait)\b/i.test(said)
  )
    return "You said you would do something, and then stopped without doing it.";
  return "";
}

// One tab is not the browser.
const browser =
  /\b(?:zen|chrome|chromium|msedge|edge|firefox|brave|opera|vivaldi|arc|safari|browser)\b/i;
const saysTab = /\btabs?\b|टैब/iu;
const saysClose =
  /\b(?:clos\w*|quit|exit|shut|kill|end|get rid|cerrar|cierra|schlie\w*|ferme\w*|chiudi|fecha\w*|band)\b|बंद|क्लोज|закр/iu;
const saysWindow =
  /\b(?:window|browser|app|program|everything|completely|quit|exit|zen|chrome|edge|firefox|brave|opera|vivaldi|arc|safari)\b|ब्राउज़र|ब्राउजर|विंडो|सब कुछ/iu;
function closeGuard(step, tree, request) {
  const whole =
    step?.action === "window" && (step.preset || step.text) === "close"
      ? step.app || tree?.app
      : isKey(
            step || {},
            /^(?:alt\+f4|(?:primary|ctrl|cmd)\+shift\+w|cmd\+q)$/i,
          )
        ? tree?.app
        : "";
  if (!whole || !browser.test(whole)) return "";
  // The last thing said counts. "Open Zen and mute Instagram" names the
  // browser, but does not ask to close it.
  const said = [request].flat().filter(Boolean);
  if (agrees.test(said.at(-1) || "")) return "";
  const about = said.findLast((s) => saysTab.test(s) || saysClose.test(s));
  const tab = !!about && saysTab.test(about);
  if (about && !tab && saysWindow.test(about)) return "";
  return `Did not close ${whole}: that would close the whole browser with every tab, and the user ${tab ? "asked for a tab" : "did not ask for that"}. To close one tab, click it if it is not the current one, then press ${process.platform === "darwin" ? "cmd+w" : "primary+w"}. To close the whole browser, ask first.`;
}

module.exports = {
  boxText,
  boxNote,
  outcome,
  didFail,
  honest,
  untrue,
  closeGuard,
};
