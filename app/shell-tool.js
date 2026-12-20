// Skydive-style terminal execution gated by explicit Full Access Override.
// Disabled by default (fullAccess === false); every invocation is audit-logged.
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_STDOUT = 8192;
const MAX_STDERR = 4096;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_TIMEOUT_MS = 60000;

function isFullAccess(config, env = process.env) {
  return env.OPENSKY_FULL_ACCESS === "1" || config?.fullAccess === true;
}

function truncate(text, max) {
  const s = String(text || "");
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n... [truncated ${s.length - max} chars]`;
}

function resolveShell(platform = process.platform) {
  if (platform === "win32") {
    return {
      bin: "powershell.exe",
      args: (cmd) => [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        cmd,
      ],
    };
  }
  return {
    bin: "/bin/bash",
    args: (cmd) => ["-lc", cmd],
  };
}

function runTerminal(
  command,
  {
    cwd = os.homedir(),
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
    fullAccess = false,
    log,
    platform = process.platform,
  } = {},
) {
  const cmd = String(command || "").trim();
  if (!cmd) return Promise.resolve("No command provided.");
  if (!fullAccess) {
    log?.("terminal-blocked", { cmd: cmd.slice(0, 200) });
    return Promise.resolve(
      "Terminal blocked: Full Access Override is OFF. Enable 'Full Access Override' in Settings → Options (or set OPENSKY_FULL_ACCESS=1) to allow terminal commands.",
    );
  }
  const safeTimeout = Math.max(
    1000,
    Math.min(MAX_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_TIMEOUT_MS),
  );
  const safeCwd =
    cwd && typeof cwd === "string" ? path.resolve(cwd) : os.homedir();
  const shell = resolveShell(platform);
  const started = Date.now();
  log?.("full-access-terminal", { cmd: cmd.slice(0, 300), cwd: safeCwd });

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    let timedOut = false;
    let aborted = false;

    const child = spawn(shell.bin, shell.args(cmd), {
      cwd: safeCwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const finish = (code, errMsg = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const ms = Date.now() - started;
      const out = truncate(stdout.trim(), MAX_STDOUT);
      const err = truncate(stderr.trim(), MAX_STDERR);
      log?.("full-access-terminal-done", {
        code,
        ms,
        timedOut,
        aborted,
        outLen: stdout.length,
        errLen: stderr.length,
      });
      const parts = [];
      if (aborted) parts.push("[aborted by user]");
      else if (timedOut) parts.push(`[timed out after ${safeTimeout}ms]`);
      if (errMsg) parts.push(`[error] ${errMsg}`);
      parts.push(`exit=${code ?? "null"} (${ms}ms)`);
      if (out) parts.push(`stdout:\n${out}`);
      if (err) parts.push(`stderr:\n${err}`);
      resolve(parts.join("\n"));
    };

    const kill = () => {
      try {
        if (platform === "win32" && child.pid) {
          spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          }).unref();
        } else {
          child.kill("SIGKILL");
        }
      } catch {}
    };

    const onAbort = () => {
      aborted = true;
      kill();
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return finish(null);
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, safeTimeout);

    child.stdout.on("data", (d) => {
      if (stdout.length < MAX_STDOUT * 2) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < MAX_STDERR * 2) stderr += d.toString("utf8");
    });
    child.once("error", (e) => finish(null, e.message));
    child.once("close", (code) => finish(code));
  });
}

module.exports = {
  isFullAccess,
  runTerminal,
  resolveShell,
  MAX_STDOUT,
  MAX_STDERR,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
};
