const test = require("node:test");
const assert = require("node:assert/strict");
const { google, normalizeThinkingLevel } = require("../app/gemini-wire");
const { saveConfig } = require("../app/providers");

test("normalizeThinkingLevel allows only Gemini 4 Live levels", () => {
  assert.equal(normalizeThinkingLevel("low"), "LOW");
  assert.equal(normalizeThinkingLevel("MINIMAL"), "MINIMAL");
  assert.equal(normalizeThinkingLevel("medium"), "MEDIUM");
  assert.equal(normalizeThinkingLevel("high"), "HIGH");
  assert.equal(normalizeThinkingLevel("extreme"), "");
  assert.equal(normalizeThinkingLevel(""), "");
});

test("google wire attaches thinkingConfig and top-level proactivity only for gemini-4-live", () => {
  const g4 = google("test-key", "gemini-4-live", "", false, false, {
    thinkingLevel: "LOW",
    proactiveVideo: true,
  }).setup();
  assert.deepEqual(g4.setup.generationConfig.thinkingConfig, {
    thinkingLevel: "LOW",
  });
  assert.deepEqual(g4.setup.proactivity, {
    proactiveAudio: true,
    proactiveVideo: true,
  });
  assert.equal("proactivity" in g4.setup.generationConfig, false);

  const g38 = google("test-key", "gemini-3.8-live", "", false, false, {
    thinkingLevel: "HIGH",
    proactiveVideo: true,
  }).setup();
  assert.equal("thinkingConfig" in g38.setup.generationConfig, false);
  assert.equal("proactivity" in g38.setup, false);

  const def = google("test-key", "gemini-4-live", "", false, false).setup();
  assert.equal("thinkingConfig" in def.setup.generationConfig, false);
  assert.equal("proactivity" in def.setup, false);
});

test("saveConfig persists thinkingLevel and proactiveVideo safely", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
  };
  const saved = saveConfig(
    {},
    {
      provider: "gemini",
      model: "gemini-4-live",
      key: "AIzaFakeTestKey1234567890",
      preferences: "",
      thinkingLevel: "medium",
      proactiveVideo: true,
    },
    storage,
    {},
  );
  assert.equal(saved.thinkingLevel, "MEDIUM");
  assert.equal(saved.proactiveVideo, true);

  const sanitized = saveConfig(
    saved,
    {
      provider: "gemini",
      model: "gemini-4-live",
      preferences: "",
      thinkingLevel: "invalid",
      proactiveVideo: false,
    },
    storage,
    {},
  );
  assert.equal(sanitized.thinkingLevel, "");
  assert.equal(sanitized.proactiveVideo, false);
});
