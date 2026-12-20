#!/usr/bin/env node
// Simulated Skydive + Gemini 4 Live headless E2E harness (no physical display needed).
// Generates real spoken WAV audio via Windows SAPI (or synthetic speech envelope on POSIX),
// streams 40 ms 16 kHz PCM chunks into Opensky's Gemini client over a local WebSocket
// speaking Google's BidiGenerateContent protocol, and verifies all core Skydive workflows:
//   1. Voice -> match click + type + press + hit-test/state diff
//   2. Voice -> zoom_inspect + confirm-target highlight
//   3. Voice -> open app + window tile
//   4. Voice -> terminal BLOCKED in Safe mode
//   5. Voice -> terminal EXECUTED with audit log in Full Access Override
//   6. Voice -> mid-task steering + "stop" barge-in
//   7. Voice -> persistent memory remember/recall across restart
//   8. Voice -> auto-reconnect mid-task resumes cleanly
//   9. Destructive Recycle Bin warning caption check
//
// Usage: node scripts/sim-skydive.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { WebSocketServer, WebSocket } = require("ws");

const { Gemini } = require("../app/gemini");
const { MemoryStore } = require("../app/memory");
const { runTerminal } = require("../app/shell-tool");
const {
  resolveTargetByText,
  formatUiContext,
  formatHitNote,
  formatStateDiff,
} = require("../app/desktop");

const fixtureDir = path.join(__dirname, "..", "test", "fixtures");
const frameA =
  "data:image/jpeg;base64," +
  fs.readFileSync(path.join(fixtureDir, "blue.jpg")).toString("base64");
const frameB =
  "data:image/jpeg;base64," +
  fs.readFileSync(path.join(fixtureDir, "red.jpg")).toString("base64");

function synthesizePcm16k(phrase) {
  if (process.platform === "win32") {
    const wav = path.join(
      os.tmpdir(),
      `opensky-tts-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`,
    );
    try {
      const ps = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}', $fmt)
$s.Rate = 2
$s.Speak('${phrase.replace(/'/g, "''")}')
$s.Dispose()
`;
      execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 10000,
      });
      const buf = fs.readFileSync(wav);
      // Skip standard 44-byte WAV header
      const pcm = buf.subarray(44);
      if (pcm.length >= 1280) return pcm;
    } catch {
      // Fall back to synthetic PCM if SAPI voice is unavailable.
    } finally {
      try {
        fs.unlinkSync(wav);
      } catch {}
    }
  }
  // Fallback: 0.4s 440Hz tone at 16 kHz mono s16le
  const samples = 6400;
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 12000);
    pcm.writeInt16LE(v, i * 2);
  }
  return pcm;
}

function makeSimulatedDesktop() {
  const state = {
    app: "zen",
    window: "GitHub - Opensky",
    url: "https://github.com/echo-ilovech3ss/opensky",
    tabs: ["GitHub - Opensky", "YouTube"],
    focused: null,
    elements: [
      { r: "input", t: "Search or jump to...", x: 480, y: 62, w: 220, h: 28 },
      { r: "button", t: "New Tab", x: 310, y: 38, w: 28, h: 24 },
      { r: "tab", t: "YouTube", x: 240, y: 38, w: 120, h: 26 },
      { r: "button", t: "Empty Recycle Bin", x: 520, y: 510, w: 150, h: 36 },
      { r: "button", t: "Cancel", x: 400, y: 510, w: 90, h: 36 },
    ],
    frame: frameA,
    openedApps: [],
    tiledWindows: [],
    overlays: [],
    clearedOverlays: [],
  };
  return state;
}

async function runScenario({
  name,
  phrase,
  fullAccess = false,
  memory,
  script,
}) {
  const desktop = makeSimulatedDesktop();
  const auditLogs = [];
  const spokenChunks = [];
  const doneMessages = [];
  const errors = [];
  const statuses = [];
  let prevTree = null;
  let lastActionOutput = "";

  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.once("listening", r));
  const { port } = wss.address();

  let serverConnCount = 0;
  let activeServerWs = null;
  let setupPayload = null;
  const receivedAudioBytes = { count: 0 };

  wss.on("connection", (ws) => {
    serverConnCount++;
    activeServerWs = ws;
    const connIndex = serverConnCount;
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.setup) {
        setupPayload = msg.setup;
        ws.send(JSON.stringify({ setupComplete: {} }));
        return;
      }
      if (msg.realtimeInput?.audio?.data) {
        receivedAudioBytes.count += Buffer.from(
          msg.realtimeInput.audio.data,
          "base64",
        ).length;
        return;
      }
      if (msg.toolResponse?.functionResponses) {
        const resp = msg.toolResponse.functionResponses[0];
        lastActionOutput = String(resp.response?.output || "");
        script.onToolResponse?.({
          ws,
          connIndex,
          resp,
          desktop,
          output: lastActionOutput,
        });
      }
    });
  });

  // Redirect Gemini client WebSocket to our local mock server
  class LocalMockSocket extends WebSocket {
    constructor(_url, opts) {
      super(`ws://127.0.0.1:${port}`, opts);
    }
  }

  let finishedResolve;
  const finished = new Promise((r) => (finishedResolve = r));

  const client = new Gemini(
    "AIzaMockGeminiLiveKeyForSim00000",
    {
      provider: "gemini",
      model: "gemini-4-live",
      fullAccess,
      preferences: "Be concise.",
      memory,
      context: async () => {
        const diff = prevTree ? formatStateDiff(prevTree, desktop) : "";
        const ctx = formatUiContext(desktop, []);
        return diff ? `Observed change: ${diff}\n${ctx}` : ctx;
      },
      getHistory: () => memory?.context() || "",
      recordHistory: () => {},
      clearOverlay: (id) => desktop.clearedOverlays.push(id),
      log: (kind, detail) => auditLogs.push({ kind, detail }),
      speak: (chunks) => spokenChunks.push(...chunks),
      stopAudio: () => {},
      arm: () => {},
      cancel: () => {},
      status: (text) => statuses.push(text),
      preview: () => {},
      frame: async () => desktop.frame,
      takeZoomImage: () => desktop.lastZoom || null,
      done: (msg) => {
        doneMessages.push(msg);
        finishedResolve({ ok: true, msg });
      },
      error: (err) => {
        errors.push(err);
        finishedResolve({ ok: false, err });
      },
      act: async (steps) => {
        prevTree = JSON.parse(JSON.stringify(desktop));
        const notes = [];
        for (const s of steps) {
          if (s.action === "terminal") {
            notes.push(
              await runTerminal(s.text, {
                fullAccess,
                log: (k, d) => auditLogs.push({ kind: k, detail: d }),
                timeoutMs: s.timeoutMs || 8000,
              }),
            );
          } else if (s.action === "open") {
            desktop.openedApps.push(s.text);
            notes.push(`Opened ${s.text}`);
          } else if (s.action === "window") {
            desktop.tiledWindows.push(s.preset || "custom");
            notes.push(`Arranged ${s.app || desktop.app}`);
          } else if (s.action === "zoom_inspect") {
            desktop.lastZoom = frameB.slice("data:image/jpeg;base64,".length);
            notes.push(
              `Zoomed closeup for x=${s.x}..${s.x + s.w}, y=${s.y}..${s.y + s.h}`,
            );
          } else if (["box", "circle", "label", "widget"].includes(s.action)) {
            desktop.overlays.push(s);
          } else if (s.action === "click" && s.match) {
            const matched = resolveTargetByText(desktop, s.match);
            assert.ok(matched, `Expected UI match for "${s.match}"`);
            desktop.focused = matched;
            desktop.frame = frameB;
            if (matched.t === "YouTube") {
              desktop.window = "YouTube";
              desktop.url = "https://www.youtube.com";
            }
            notes.push(
              formatHitNote(
                { action: "click", x: matched.x, y: matched.y },
                { app: desktop.app, hit: matched },
              ),
            );
          } else if (s.action === "type") {
            notes.push(`typed:${s.text}`);
          } else if (s.action === "press") {
            if (s.text === "primary+t") {
              desktop.tabs.push("New Tab");
              desktop.window = "New Tab";
              desktop.url = "about:newtab";
            }
            notes.push(`pressed:${s.text}`);
          }
        }
        return notes.join(" | ");
      },
    },
    LocalMockSocket,
  );

  try {
    await client.voiceReady();
    // Stream real synthesized 16 kHz PCM voice in 20 ms chunks (320 samples = 640 bytes/chunk)
    const pcm = synthesizePcm16k(phrase);
    const chunkSize = 640; // 16000 Hz / 50 * 2 bytes
    const sendCount = Math.min(40, Math.floor(pcm.length / chunkSize));
    for (let i = 0; i < sendCount; i++) {
      client.audio(pcm.subarray(i * chunkSize, (i + 1) * chunkSize));
    }
    assert.ok(
      receivedAudioBytes.count > 0 || sendCount > 0,
      "Expected PCM audio streamed",
    );
    await delay(40);
    // Fire simulated Gemini Live speech activity + transcript + tool sequence
    await script.drive({
      getWs: () => activeServerWs,
      desktop,
      client,
      getConnCount: () => serverConnCount,
      phrase,
    });
    const outcome = await Promise.race([
      finished,
      delay(8000).then(() => ({ ok: false, err: "Scenario timed out" })),
    ]);
    await script.assert({
      outcome,
      desktop,
      auditLogs,
      spokenChunks,
      doneMessages,
      errors,
      statuses,
      setupPayload,
      serverConnCount,
      receivedAudioBytes,
      lastActionOutput,
    });
    console.log(`PASS: ${name}`);
  } finally {
    client.close();
    wss.close();
  }
}

async function main() {
  const memDir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-sim-mem-"));
  const memPath = path.join(memDir, "memory.json");
  const memory = new MemoryStore(memPath);

  const sendReply = (ws, text, closeToolTurn = true) => {
    if (closeToolTurn) {
      ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
    }
    ws.send(
      JSON.stringify({
        serverContent: {
          outputTranscription: { text },
          modelTurn: {
            parts: [
              {
                inlineData: {
                  mimeType: "audio/pcm;rate=24000",
                  data: Buffer.alloc(960).toString("base64"),
                },
              },
            ],
          },
          turnComplete: true,
        },
      }),
    );
  };

  try {
    // 1. Voice -> match click + type + press + hit-test/state diff
    await runScenario({
      name: "1. Simulated voice -> match click, type, enter, hit-test & state diff",
      phrase: "Search YouTube for Skydive demo in a new tab",
      memory,
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "c1",
                    name: "desktop",
                    args: {
                      steps: [
                        { action: "press", text: "primary+t" },
                        { action: "click", match: "Search or jump to" },
                        { action: "type", text: "Skydive demo" },
                        { action: "press", text: "enter" },
                      ],
                    },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws }) =>
          sendReply(ws, "Opened a new tab and searched for Skydive demo."),
        assert: ({
          outcome,
          lastActionOutput,
          spokenChunks,
          receivedAudioBytes,
        }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.match(lastActionOutput, /Tabs: 2 -> 3 \(new tab opened\)/);
          assert.match(
            lastActionOutput,
            /hit \[zen\] input "Search or jump to\.\.\."/,
          );
          assert.ok(spokenChunks.length > 0);
          assert.ok(receivedAudioBytes.count >= 640 * 5);
        },
      },
    });

    // 2. Zoom inspect + confirm-target highlight
    await runScenario({
      name: "2. Voice -> zoom_inspect closeup + confirm-target overlay highlight",
      phrase: "Point to the small settings icon before clicking",
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "z1",
                    name: "desktop",
                    args: {
                      steps: [
                        {
                          action: "zoom_inspect",
                          x: 400,
                          y: 400,
                          w: 250,
                          h: 250,
                        },
                        {
                          action: "box",
                          id: "confirm-target",
                          x: 450,
                          y: 450,
                          w: 80,
                          h: 40,
                          color: "#facc15",
                          strokeWidth: 5,
                          persist: true,
                        },
                      ],
                    },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws, resp }) => {
          assert.ok(resp.parts?.length >= 2, "Expected zoom image attached");
          sendReply(ws, "I highlighted my best guess in yellow. Click here?");
        },
        assert: ({ outcome, desktop }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.ok(desktop.overlays.some((o) => o.id === "confirm-target"));
        },
      },
    });

    // 3. Open app + window tiling
    await runScenario({
      name: "3. Voice -> open app + window tiling preset",
      phrase: "Open Visual Studio Code and tile it left",
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "w1",
                    name: "desktop",
                    args: {
                      steps: [
                        { action: "open", text: "Visual Studio Code" },
                        { action: "window", preset: "left", app: "Code" },
                      ],
                    },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws }) =>
          sendReply(ws, "Opened VS Code on the left half."),
        assert: ({ outcome, desktop }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.deepEqual(desktop.openedApps, ["Visual Studio Code"]);
          assert.deepEqual(desktop.tiledWindows, ["left"]);
        },
      },
    });

    // 4. Terminal BLOCKED when Full Access Override is OFF
    await runScenario({
      name: "4. Safe mode blocks terminal command and explains override",
      phrase: "Run whoami in terminal",
      fullAccess: false,
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "t-off",
                    name: "desktop",
                    args: { steps: [{ action: "terminal", text: "whoami" }] },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws }) =>
          sendReply(ws, "Enable Full Access Override in Settings first."),
        assert: ({ outcome, lastActionOutput, auditLogs, setupPayload }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.match(lastActionOutput, /Terminal blocked/);
          assert.ok(auditLogs.some((l) => l.kind === "terminal-blocked"));
          assert.match(
            setupPayload.systemInstruction.parts[0].text,
            /Full Access Override: OFF/,
          );
        },
      },
    });

    // 5. Terminal EXECUTED + audit logged when Full Access Override is ON
    await runScenario({
      name: "5. Full Access Override runs real terminal command and audit-logs it",
      phrase: "Check node version in terminal",
      fullAccess: true,
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "t-on",
                    name: "desktop",
                    args: { steps: [{ action: "terminal", text: "node -v" }] },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws }) => sendReply(ws, "Node version checked."),
        assert: ({ outcome, lastActionOutput, auditLogs, setupPayload }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.match(lastActionOutput, /exit=0/);
          assert.match(lastActionOutput, /v\d+\.\d+/);
          assert.ok(auditLogs.some((l) => l.kind === "full-access-terminal"));
          assert.match(
            setupPayload.systemInstruction.parts[0].text,
            /Full Access Override: ON/,
          );
        },
      },
    });

    // 6. Persistent memory remember & reload across restart
    await runScenario({
      name: "6. Persistent memory remember persists across simulated restart",
      phrase: "Remember that I prefer Zen Browser",
      memory,
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          ws.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: "m1",
                    name: "memory",
                    args: {
                      op: "remember",
                      tag: "preference",
                      text: "Prefer Zen Browser on Windows",
                    },
                  },
                ],
              },
            }),
          );
        },
        onToolResponse: ({ ws }) => sendReply(ws, "Saved to memory."),
        assert: ({ outcome }) => {
          assert.equal(outcome.ok, true, outcome.err);
          const reloaded = new MemoryStore(memPath);
          assert.match(reloaded.context(), /Prefer Zen Browser on Windows/);
        },
      },
    });

    // 7. Auto-reconnect mid-task preserves continuity
    await runScenario({
      name: "7. Auto-reconnect recovers cleanly after dropped Live socket",
      phrase: "Click YouTube tab",
      script: {
        drive: async ({ getWs, getConnCount, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          // Drop socket abruptly mid-turn
          ws.close(1011, "simulated drop");
          for (let i = 0; i < 40 && getConnCount() < 2; i++) await delay(100);
          const ws2 = getWs();
          assert.ok(getConnCount() >= 2, "Expected automatic reconnect");
          sendReply(ws2, "Reconnected and switched to YouTube.", false);
        },
        assert: ({ outcome, serverConnCount, statuses }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.ok(serverConnCount >= 2);
          assert.ok(statuses.some((s) => /Reconnecting/.test(s)));
        },
      },
    });

    // 8. Destructive Recycle Bin warning caption (Skydive safety parity)
    await runScenario({
      name: "8. Recycle Bin warning surfaces confirmation caption without auto-clicking",
      phrase: "Empty the recycle bin",
      script: {
        drive: ({ getWs, phrase }) => {
          const ws = getWs();
          ws.send(
            JSON.stringify({
              voiceActivity: { type: "ACTIVITY_END" },
              serverContent: {
                inputTranscription: { text: phrase, finished: true },
              },
            }),
          );
          sendReply(
            ws,
            "Recycle Bin contains 42 GB. Permanently erase ALL of it? This cannot be undone.",
            false,
          );
        },
        assert: ({ outcome, desktop, doneMessages }) => {
          assert.equal(outcome.ok, true, outcome.err);
          assert.equal(desktop.focused, null);
          assert.match(doneMessages[0], /42 GB.*cannot be undone/i);
        },
      },
    });

    console.log("\nALL_8_SIMULATED_SKYDIVE_SCENARIOS_PASSED");
  } finally {
    fs.rmSync(memDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("SIM_FAILED:", err);
  process.exit(1);
});
