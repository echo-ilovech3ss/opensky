const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MemoryStore, MAX_FACTS, MAX_TASKS } = require("../app/memory");
const { Gemini } = require("../app/gemini");
const { defaults } = require("../app/providers");

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.headers = options?.headers;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
    this.emit("close", 1000);
  }
}

const blue = "data:image/jpeg;base64,Ymx1ZQ==";

function tmpMemoryPath(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-mem-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "memory.json");
}

test("MemoryStore persists facts & tasks across restarts with mode 0600 and bounded caps", (t) => {
  const filePath = tmpMemoryPath(t);
  const store = new MemoryStore(filePath);

  const saved = store.remember("Use Zen Browser for YouTube", "preference");
  assert.equal(saved.ok, true);
  assert.equal(saved.updated, false);
  const updated = store.remember("use zen browser for youtube", "site");
  assert.equal(updated.ok, true);
  assert.equal(updated.updated, true);
  assert.equal(store.facts.length, 1);

  store.recordTask("Open YouTube", "Opened YouTube in Zen", "Zen");
  if (process.platform !== "win32") {
    const mode = fs.statSync(filePath).mode & 0o777;
    assert.equal(mode, 0o600);
  }

  // Reload from disk (simulating restart)
  const reloaded = new MemoryStore(filePath);
  assert.match(reloaded.context(), /\[Persistent Memory\]/);
  assert.match(reloaded.context(), /\[site\] use zen browser for youtube/);
  assert.match(
    reloaded.context(),
    /Open YouTube \[Zen\] -> Opened YouTube in Zen/,
  );
  assert.equal(reloaded.recall("youtube").facts.length, 1);

  // Forget by substring
  const forgot = reloaded.forget("zen browser");
  assert.equal(forgot.removed, 1);
  assert.equal(reloaded.facts.length, 0);

  // Enforce caps
  for (let i = 0; i < MAX_FACTS + 10; i++)
    reloaded.remember(`Fact ${i}`, "note");
  for (let i = 0; i < MAX_TASKS + 5; i++)
    reloaded.recordTask(`Task ${i}`, "Done");
  assert.equal(reloaded.facts.length, MAX_FACTS);
  assert.equal(reloaded.tasks.length, MAX_TASKS);

  // Half-written copies from a crash are cleaned up, other files are not.
  fs.writeFileSync(filePath + ".123.tmp", "old");
  fs.writeFileSync(filePath + ".notes", "mine");
  assert.equal(new MemoryStore(filePath).facts.length, MAX_FACTS);
  assert.equal(fs.existsSync(filePath + ".123.tmp"), false);
  assert.equal(fs.existsSync(filePath + ".notes"), true);

  // A corrupt file comes back from its backup. Without one it starts fresh.
  fs.writeFileSync(filePath, "{not-valid-json");
  const recovered = new MemoryStore(filePath);
  assert.equal(recovered.facts.length, MAX_FACTS);
  assert.equal(recovered.restored, true);
  fs.writeFileSync(filePath, "{not-valid-json");
  fs.writeFileSync(filePath + ".bak", "");
  const fresh = new MemoryStore(filePath);
  assert.deepEqual(fresh.facts, []);
  assert.deepEqual(fresh.tasks, []);
  assert.equal(fs.readFileSync(filePath + ".damaged", "utf8")[0], "{");
});

test("Gemini declares memory tool, injects Persistent Memory, remembers/forgets, and clears confirm highlight", async (t) => {
  const filePath = tmpMemoryPath(t);
  const memory = new MemoryStore(filePath);
  memory.remember("Prefer large yellow highlights", "accessibility");

  const cleared = [];
  const actions = [];
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      memory,
      clearOverlay: (id) => cleared.push(id),
      frame: async () => blue,
      arm() {},
      cancel() {},
      status() {},
      done() {},
      error: (m) => assert.fail("Unexpected error: " + m),
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
    },
    Socket,
  );
  t.after(() => bot.close());

  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  const setupText = ws.sent[0].setup.systemInstruction.parts[0].text;
  assert.match(setupText, /\[Persistent Memory\]/);
  assert.match(setupText, /Prefer large yellow highlights/);
  assert.match(setupText, /HIGHLIGHT & CONFIRM WHEN UNSURE/);
  assert.match(setupText, /scroll ANYWHERE on screen/);

  const decls = ws.sent[0].setup.tools[0].functionDeclarations;
  assert.equal(decls[0].name, "desktop");
  assert.equal(decls[0].behavior, "NON_BLOCKING");
  assert.equal(decls[1].name, "memory");
  assert.equal(decls[1].behavior, "NON_BLOCKING");

  ws.message({ setupComplete: {} });
  await ready;

  // Test memory tool remember/recall/forget
  await bot.ask("Remember that my favorite IDE is VS Code");
  await bot.execute(bot.turn, [
    {
      id: "m1",
      name: "memory",
      args: {
        op: "remember",
        text: "Favorite IDE is VS Code",
        tag: "preference",
      },
    },
  ]);
  const lastResp = () =>
    ws.sent.filter((m) => m.toolResponse).at(-1).toolResponse
      .functionResponses[0].response.output;
  assert.match(
    lastResp(),
    /Saved memory \[preference\]: Favorite IDE is VS Code/,
  );
  assert.equal(actions.length, 0);

  await bot.execute(bot.turn, [
    { id: "m2", name: "memory", args: { op: "recall", query: "VS Code" } },
  ]);
  assert.match(lastResp(), /Favorite IDE is VS Code/);

  // Test highlight-and-confirm tracking & auto-clear on click
  await bot.execute(bot.turn, [
    {
      id: "h1",
      name: "desktop",
      args: {
        steps: [
          {
            action: "box",
            id: "confirm-target",
            x: 100,
            y: 100,
            w: 120,
            h: 60,
            color: "#facc15",
            strokeWidth: 5,
            persist: true,
          },
        ],
      },
    },
  ]);
  assert.equal(bot.confirmHighlighted, true);
  ws.message({ serverContent: { turnComplete: true } });

  await bot.execute(bot.turn, [
    {
      id: "c1",
      name: "desktop",
      args: { steps: [{ action: "click", x: 160, y: 130 }] },
    },
  ]);
  assert.equal(bot.confirmHighlighted, false);
  assert.deepEqual(cleared, ["confirm-target", "confirm-label"]);

  ws.message({ serverContent: { turnComplete: true } });
  ws.message({
    serverContent: {
      outputTranscription: { text: "Clicked it." },
      turnComplete: true,
    },
  });
  assert.equal(memory.tasks.length, 1);
  assert.equal(
    memory.tasks[0].goal,
    "Remember that my favorite IDE is VS Code",
  );

  await bot.ask("Forget VS Code");
  await bot.execute(bot.turn, [
    { id: "m3", name: "memory", args: { op: "forget", query: "VS Code" } },
  ]);
  assert.match(lastResp(), /Forgot 1 matching memory/);
});

test("memory keeps facts apart, works in any script and never loses a secret to disk", (t) => {
  const file = tmpMemoryPath(t);
  const m = new MemoryStore(file);
  m.remember("The dog is called Rex", "pets");
  m.remember("The cat is called Rex", "pets");
  m.remember("मेरी बहन का नाम प्रिया है", "personal");
  m.remember("お気に入りの音楽はジャズです", "preference");
  m.remember("Meeting room 7 is on floor 2", "work");
  m.remember("Meeting room 9 is on floor 4", "work");
  assert.equal(m.stats().facts, 6);

  const again = new MemoryStore(file);
  const first = (q) => again.recall(q).facts[0]?.text;
  assert.match(first("what is my cat called"), /cat/);
  assert.match(first("बहन का नाम क्या है"), /प्रिया/);
  assert.match(first("音楽"), /ジャズ/);
  assert.match(first("where is room 9"), /floor 4/);

  // A short word must not delete whatever happens to contain it.
  again.remember("Education budget is tracked in Sheets", "work");
  assert.equal(again.forget("cat").removed, 1);
  assert.match(again.context(), /Education budget/);
  for (let i = 0; i < 8; i++) again.remember(`Client ${i} pays monthly`);
  const broad = again.forget("pays monthly");
  assert.equal(broad.ok, false);
  assert.match(broad.error, /8 memories match/);

  for (const secret of [
    "My password is hunter22",
    "Card 4242 4242 4242 4242",
    "मेरा पासवर्ड है राज123",
    "key sk-abcdefghijklmnopqrstu",
  ])
    assert.equal(again.remember(secret).ok, false, secret);
  assert.equal(again.remember("Uses Bitwarden as password manager").ok, true);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /hunter22|4242 4242/);

  // Forgetting reaches every copy on disk.
  again.forget("प्रिया");
  for (const name of fs.readdirSync(path.dirname(file)))
    assert.doesNotMatch(
      fs.readFileSync(path.join(path.dirname(file), name), "utf8"),
      /प्रिया/,
    );
});

test("a full memory keeps preferences, shows them first and says when it can't save", (t) => {
  const file = tmpMemoryPath(t);
  const m = new MemoryStore(file);
  m.save = () => true;
  m.remember("Default browser is Zen", "preference", "default_browser");
  m.remember("Speaks Hindi and English", "profile", "languages");
  for (let i = 0; i < MAX_FACTS + 200; i++)
    m.remember(`Passing note number ${i} about nothing in particular`);
  assert.equal(m.facts.length, MAX_FACTS);
  const context = m.context();
  assert.match(context, /Default browser is Zen/);
  assert.match(context, /Speaks Hindi/);
  assert.match(context, /more saved facts are not shown/);
  assert.ok(context.length < 10000);

  const blocked = path.join(path.dirname(file), "file");
  fs.writeFileSync(blocked, "");
  const stuck = new MemoryStore(path.join(blocked, "memory.json"));
  assert.equal(stuck.remember("Likes tea").saved, false);
  assert.match(stuck.context(), /Likes tea/);
});

test("several memory calls at once, or beside a click, all count and keep the session alive", async (t) => {
  const file = tmpMemoryPath(t);
  const memory = new MemoryStore(file);
  const acted = [];
  const bot = new Gemini(
    "google-test",
    {
      provider: "gemini",
      model: defaults.gemini,
      preferences: "",
      memory,
      frame: async () => blue,
      arm() {},
      cancel() {},
      status() {},
      done() {},
      error: (m) => assert.fail("Unexpected error: " + m),
      act: async (steps) => (acted.push(steps), "Executed"),
    },
    Socket,
  );
  t.after(() => bot.close());
  const ready = bot.voiceReady();
  bot.ws.open();
  bot.ws.message({ setupComplete: {} });
  await ready;
  await bot.ask("सुनो ज़रा ब्राउज़र खोलो");
  const save = (id, text) => ({
    id,
    name: "memory",
    args: { op: "remember", text },
  });
  await bot.execute(bot.turn, [
    save("a", "Sister is Priya"),
    save("b", "Brother is Arjun"),
  ]);
  await bot.execute(bot.turn, [
    save("c", "Works from Pune"),
    {
      id: "d",
      name: "desktop",
      args: { steps: [{ action: "click", x: 5, y: 5 }] },
    },
  ]);
  assert.equal(new MemoryStore(file).stats().facts, 3);
  assert.equal(acted.length, 1);
  const answered = bot.ws.sent
    .filter((m) => m.toolResponse)
    .flatMap((m) => m.toolResponse.functionResponses.map((r) => r.id));
  assert.deepEqual(answered, ["a", "b", "c", "d"]);

  // Stopping halfway leaves a trail to continue from, even after a restart.
  bot.barge();
  assert.match(
    new MemoryStore(file).context(),
    /Stopped before they were finished[\s\S]*ब्राउज़र खोलो/,
  );
});
