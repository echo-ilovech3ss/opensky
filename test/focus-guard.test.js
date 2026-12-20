const test = require("node:test");
const assert = require("node:assert/strict");
const { checkTypeSafety } = require("../app/desktop");

test("checkTypeSafety blocks typing when clicked app mismatches focused window", () => {
  const reason = checkTypeSafety(
    { app: "xterm", hit: { r: "pane", t: "vmwork" } },
    "zen",
  );
  assert.match(reason, /clicked \[xterm\] but focused window is \[zen\]/i);
});

test("checkTypeSafety blocks typing into non-editable controls in non-terminal apps", () => {
  for (const role of ["button", "link", "tab", "menuitem", "listitem"]) {
    const reason = checkTypeSafety(
      { app: "chrome.exe", hit: { r: role, t: "NovaQueue Docs" } },
      "chrome",
    );
    assert.match(reason, /non-editable/i);
  }
});

test("checkTypeSafety allows typing into inputs and textareas when app matches", () => {
  assert.equal(
    checkTypeSafety(
      { app: "Google Chrome", hit: { r: "input", t: "Search" } },
      "chrome.exe",
    ),
    null,
  );
  assert.equal(
    checkTypeSafety(
      { app: "Code", hit: { r: "textarea", t: "main.js" } },
      "code",
    ),
    null,
  );
});

test("checkTypeSafety allows typing into terminal windows even for unlabeled surfaces", () => {
  assert.equal(
    checkTypeSafety(
      { app: "WindowsTerminal.exe", hit: { r: "pane", t: "" } },
      "WindowsTerminal",
    ),
    null,
  );
  assert.equal(
    checkTypeSafety({ app: "xterm", hit: { r: "button", t: "" } }, "xterm"),
    null,
  );
});

test("checkTypeSafety blocks typing into Opensky itself", () => {
  assert.match(
    checkTypeSafety(
      { app: "Opensky", hit: { r: "input", t: "Ask" } },
      "Opensky",
    ),
    /Opensky itself/i,
  );
  assert.match(
    checkTypeSafety(
      { app: "notepad", hit: { r: "input", t: "" } },
      "opensky.exe",
    ),
    /Opensky itself/i,
  );
});
