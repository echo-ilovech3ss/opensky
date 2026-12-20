// Windows UI Automation (UIA), Win32 window management, and app discovery.
// Gives Opensky on Windows the same grounding, Set-of-Marks, hit-testing,
// window tiling, and arbitrary app launching that macOS gets from ax-tree/JXA.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { windowRect } = require("./desktop");

const exec = promisify(execFile);

const uiaTreeScript = `
param([int]$BX, [int]$BY, [int]$BW, [int]$BH, [string]$TargetApp)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinUiaFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@

function Norm([double]$v, [double]$origin, [double]$size) {
  if ($size -le 0) { return 0 }
  return [int][Math]::Max(0, [Math]::Min(1000, [Math]::Round(($v - $origin) * 1000.0 / $size)))
}

function MapRole([string]$ct) {
  switch ($ct) {
    'ControlType.Button' { 'button' }
    'ControlType.SplitButton' { 'button' }
    'ControlType.Hyperlink' { 'link' }
    'ControlType.TabItem' { 'tab' }
    'ControlType.MenuItem' { 'menuitem' }
    'ControlType.Edit' { 'input' }
    'ControlType.Document' { 'textarea' }
    'ControlType.ComboBox' { 'combobox' }
    'ControlType.CheckBox' { 'checkbox' }
    'ControlType.RadioButton' { 'radio' }
    'ControlType.ListItem' { 'listitem' }
    'ControlType.TreeItem' { 'treeitem' }
    default { 'control' }
  }
}

$root = [System.Windows.Automation.AutomationElement]::RootElement
$win = $null
$procName = ''

if ($TargetApp) {
  $want = $TargetApp.ToLower()
  $procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName.ToLower() -eq $want -or $_.MainWindowTitle.ToLower().Contains($want) -or $_.ProcessName.ToLower().Contains($want)) } | Select-Object -First 1
  if ($procs) {
    $win = [System.Windows.Automation.AutomationElement]::FromHandle($procs.MainWindowHandle)
    $procName = $procs.ProcessName
  }
}
if (-not $win) {
  $hwnd = [WinUiaFg]::GetForegroundWindow()
  if ($hwnd -ne [IntPtr]::Zero) {
    $win = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    [uint32]$pidVal = 0
    [void][WinUiaFg]::GetWindowThreadProcessId($hwnd, [ref]$pidVal)
    if ($pidVal -gt 0) {
      $p = Get-Process -Id $pidVal
      if ($p) { $procName = $p.ProcessName }
    }
  }
}
if (-not $win) {
  'null'
  exit 0
}

$winTitle = $win.Current.Name
if ($winTitle -eq 'Opensky' -or $winTitle -eq 'Opensky Overlay') {
  'null'
  exit 0
}

$interactiveTypes = @(
  [System.Windows.Automation.ControlType]::Button,
  [System.Windows.Automation.ControlType]::SplitButton,
  [System.Windows.Automation.ControlType]::Hyperlink,
  [System.Windows.Automation.ControlType]::TabItem,
  [System.Windows.Automation.ControlType]::MenuItem,
  [System.Windows.Automation.ControlType]::Edit,
  [System.Windows.Automation.ControlType]::ComboBox,
  [System.Windows.Automation.ControlType]::CheckBox,
  [System.Windows.Automation.ControlType]::RadioButton,
  [System.Windows.Automation.ControlType]::ListItem,
  [System.Windows.Automation.ControlType]::TreeItem
)
$conds = $interactiveTypes | ForEach-Object { New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $_) }
$orCond = New-Object System.Windows.Automation.OrCondition($conds)
$found = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orCond)

$elements = New-Object System.Collections.ArrayList
$tabs = New-Object System.Collections.ArrayList
$url = ''
$offAbove = 0
$offBelow = 0

$limit = [Math]::Min($found.Count, 350)
for ($i = 0; $i -lt $limit; $i++) {
  $el = $found.Item($i)
  $cur = $el.Current
  if ($cur.IsOffscreen) {
    $rect = $cur.BoundingRectangle
    if ($rect.Height -gt 0 -and -not [Double]::IsInfinity($rect.Y)) {
      if ($rect.Y -lt $BY) { $offAbove++ }
      elseif ($rect.Y -gt ($BY + $BH)) { $offBelow++ }
    }
    continue
  }
  $name = ($cur.Name -replace '\\s+', ' ').Trim()
  $ct = $cur.ControlType.ProgrammaticName
  if ($ct -eq 'ControlType.TabItem' -and $name) {
    if ($tabs.Count -lt 16) { [void]$tabs.Add($name.Substring(0, [Math]::Min($name.Length, 80))) }
  }
  if (-not $url -and $ct -eq 'ControlType.Edit' -and ($name -match 'address|search with|location|url')) {
    try {
      $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      if ($vp -and $vp.Current.Value -match '^(https?://|[a-z0-9-]+\\.[a-z]{2,})') {
        $url = $vp.Current.Value.Substring(0, [Math]::Min($vp.Current.Value.Length, 160))
      }
    } catch {}
  }
  if (-not $name -and $ct -ne 'ControlType.Edit' -and $ct -ne 'ControlType.ComboBox') { continue }
  $r = $cur.BoundingRectangle
  if ([Double]::IsInfinity($r.X) -or [Double]::IsNaN($r.X) -or $r.Width -lt 4 -or $r.Height -lt 4) { continue }
  $cx = $r.X + ($r.Width / 2.0)
  $cy = $r.Y + ($r.Height / 2.0)
  if ($cx -lt $BX -or $cx -gt ($BX + $BW) -or $cy -lt $BY -or $cy -gt ($BY + $BH)) { continue }
  $role = MapRole $ct
  if ($elements.Count -ge 85) { break }
  [void]$elements.Add(@{
    r = $role
    t = $name.Substring(0, [Math]::Min($name.Length, 90))
    x = (Norm $cx $BX $BW)
    y = (Norm $cy $BY $BH)
    w = [Math]::Max(1, [int][Math]::Round($r.Width * 1000.0 / $BW))
    h = [Math]::Max(1, [int][Math]::Round($r.Height * 1000.0 / $BH))
  })
}

$focusedObj = $null
$fe = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($fe) {
  $fc = $fe.Current
  $fr = $fc.BoundingRectangle
  if (-not [Double]::IsInfinity($fr.X) -and $fr.Width -gt 0 -and $fr.Height -gt 0) {
    $focusedObj = @{
      r = (MapRole $fc.ControlType.ProgrammaticName)
      t = (($fc.Name -replace '\\s+', ' ').Trim()).Substring(0, [Math]::Min((($fc.Name -replace '\\s+', ' ').Trim()).Length, 80))
      x = (Norm ($fr.X + $fr.Width / 2.0) $BX $BW)
      y = (Norm ($fr.Y + $fr.Height / 2.0) $BY $BH)
    }
  }
}

$result = @{
  app = $procName
  window = $winTitle
  url = $url
  tabs = @($tabs)
  focused = $focusedObj
  elements = @($elements)
  offscreenAbove = $offAbove
  offscreenBelow = $offBelow
}
$result | ConvertTo-Json -Compress -Depth 4
`.trim();

const uiaHitScript = `
param([int]$BX, [int]$BY, [int]$BW, [int]$BH, [int]$PX, [int]$PY)
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$pt = New-Object System.Windows.Point($PX, $PY)
$el = [System.Windows.Automation.AutomationElement]::FromPoint($pt)
if (-not $el) { 'null'; exit 0 }
$cur = $el.Current
$rect = $cur.BoundingRectangle
$role = switch ($cur.ControlType.ProgrammaticName) {
  'ControlType.Button' { 'button' }
  'ControlType.Hyperlink' { 'link' }
  'ControlType.TabItem' { 'tab' }
  'ControlType.MenuItem' { 'menuitem' }
  'ControlType.Edit' { 'input' }
  'ControlType.Document' { 'textarea' }
  'ControlType.ComboBox' { 'combobox' }
  'ControlType.Text' { 'statictext' }
  default { ($cur.ControlType.ProgrammaticName -replace '^ControlType\\.', '').ToLower() }
}
$appName = ''
if ($cur.ProcessId -gt 0) {
  $p = Get-Process -Id $cur.ProcessId
  if ($p) { $appName = $p.ProcessName }
}
$cx = if (-not [Double]::IsInfinity($rect.X) -and $BW -gt 0) { [int][Math]::Round((($rect.X + $rect.Width / 2.0) - $BX) * 1000.0 / $BW) } else { 0 }
$cy = if (-not [Double]::IsInfinity($rect.Y) -and $BH -gt 0) { [int][Math]::Round((($rect.Y + $rect.Height / 2.0) - $BY) * 1000.0 / $BH) } else { 0 }
$name = ($cur.Name -replace '\\s+', ' ').Trim()
@{
  app = $appName
  hit = @{
    r = $role
    t = $name.Substring(0, [Math]::Min($name.Length, 80))
    x = $cx
    y = $cy
  }
} | ConvertTo-Json -Compress -Depth 3
`.trim();

function parseJsonObject(stdout) {
  const raw = String(stdout || "").trim();
  if (!raw || raw === "null") return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function readWinUiTree(bounds, targetApp = "") {
  if (process.platform !== "win32" || !bounds) return null;
  try {
    const { stdout } = await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        uiaTreeScript,
        String(Math.round(bounds.x || 0)),
        String(Math.round(bounds.y || 0)),
        String(Math.round(bounds.width || 1920)),
        String(Math.round(bounds.height || 1080)),
        String(targetApp || ""),
      ],
      { timeout: 2200, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
    );
    return parseJsonObject(stdout);
  } catch {
    return null;
  }
}

async function hitTestWinUi(bounds, point) {
  if (process.platform !== "win32" || !bounds || !point) return null;
  try {
    const { stdout } = await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        uiaHitScript,
        String(Math.round(bounds.x || 0)),
        String(Math.round(bounds.y || 0)),
        String(Math.round(bounds.width || 1920)),
        String(Math.round(bounds.height || 1080)),
        String(Math.round(point.x)),
        String(Math.round(point.y)),
      ],
      { timeout: 1000, maxBuffer: 256 * 1024, windowsHide: true },
    );
    return parseJsonObject(stdout);
  } catch {
    return null;
  }
}

const winWindowScript = `
param([string]$Mode, [int]$X, [int]$Y, [int]$W, [int]$H, [string]$TargetApp)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinTile {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$hwnd = [IntPtr]::Zero
$label = 'window'
if ($TargetApp) {
  $want = $TargetApp.ToLower()
  $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.ProcessName.ToLower() -eq $want -or $_.MainWindowTitle.ToLower().Contains($want) -or $_.ProcessName.ToLower().Contains($want)) } | Select-Object -First 1
  if (-not $p) {
    Write-Output "App not running: $TargetApp"
    exit 0
  }
  $hwnd = $p.MainWindowHandle
  $label = $p.ProcessName
} else {
  $hwnd = [WinTile]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-Output "No active window"
    exit 0
  }
}
if ($Mode -eq 'hide') {
  [void][WinTile]::ShowWindow($hwnd, 0)
  Write-Output "Hid $label"
} elseif ($Mode -eq 'minimize') {
  [void][WinTile]::ShowWindow($hwnd, 6)
  Write-Output "Minimized $label"
} elseif ($Mode -eq 'maximize') {
  [void][WinTile]::ShowWindow($hwnd, 3)
  [void][WinTile]::SetForegroundWindow($hwnd)
  Write-Output "Maximized $label"
} else {
  [void][WinTile]::ShowWindow($hwnd, 9)
  [void][WinTile]::SetWindowPos($hwnd, [IntPtr]::Zero, $X, $Y, $W, $H, 0x0040)
  [void][WinTile]::SetForegroundWindow($hwnd)
  Write-Output "Arranged $label"
}
`.trim();

async function runWinWindow(s, workArea) {
  if (process.platform !== "win32")
    return "Window tiling is not supported on this platform.";
  const preset = s.preset || s.text || "";
  const appName = s.app || "";
  let mode = "bounds";
  let rect = { x: 0, y: 0, width: 800, height: 600 };
  if (preset === "hide" || preset === "minimize" || preset === "maximize") {
    mode = preset;
  } else {
    rect = windowRect(s, workArea);
    if (!rect) return "Unsupported window action";
  }
  try {
    const { stdout } = await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        winWindowScript,
        mode,
        String(Math.round(rect.x)),
        String(Math.round(rect.y)),
        String(Math.round(rect.width)),
        String(Math.round(rect.height)),
        appName,
      ],
      { timeout: 2500, maxBuffer: 64 * 1024, windowsHide: true },
    );
    return (stdout || "").trim() || "Arranged window";
  } catch {
    return "Could not arrange window.";
  }
}

const winAppAliases = {
  vscode: "visual studio code",
  "vs code": "visual studio code",
  code: "visual studio code",
  terminal: "windows terminal",
  powershell: "powershell",
  cmd: "command prompt",
  explorer: "file explorer",
  files: "file explorer",
  browser: "zen",
  zen: "zen",
  "zen browser": "zen",
  chrome: "google chrome",
  edge: "microsoft edge",
  notepad: "notepad",
  calculator: "calculator",
  calc: "calculator",
  settings: "ms-settings:",
  discord: "discord",
  spotify: "spotify",
  ae: "after effects",
  ps: "photoshop",
  pr: "premiere pro",
  premiere: "premiere pro",
  illustrator: "adobe illustrator",
};

function defaultWinShortcutDirs() {
  return [
    path.join(
      process.env.ProgramData || "C:\\ProgramData",
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    ),
    path.join(
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    ),
  ];
}

let cachedShortcuts = null;
let cachedShortcutsAt = 0;

function collectWinShortcuts(dirs = defaultWinShortcutDirs()) {
  const now = Date.now();
  if (dirs.length === 2 && cachedShortcuts && now - cachedShortcutsAt < 60000) {
    return cachedShortcuts;
  }
  const items = [];
  const scan = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) scan(full, depth + 1);
      else if (e.isFile() && /\.(lnk|exe)$/i.test(e.name)) {
        items.push({
          stem: path.basename(e.name, path.extname(e.name)).toLowerCase(),
          full,
        });
      }
    }
  };
  for (const d of dirs) scan(d, 0);
  if (dirs.length === 2) {
    cachedShortcuts = items;
    cachedShortcutsAt = now;
  }
  return items;
}

function findWinApp(name, dirs = defaultWinShortcutDirs()) {
  const raw = String(name || "")
    .trim()
    .toLowerCase();
  if (!raw) return null;
  const queries = [raw];
  if (Object.hasOwn(winAppAliases, raw)) queries.push(winAppAliases[raw]);
  const stripped = raw.replace(/\s+(?:app|browser)$/i, "").trim();
  if (stripped && !queries.includes(stripped)) queries.push(stripped);

  const items = collectWinShortcuts(dirs);
  let best = null;
  let bestScore = -1;
  for (const item of items) {
    if (/uninstall|help|readme|manual|update/i.test(item.stem)) continue;
    for (const q of queries) {
      let score = -1;
      if (item.stem === q) score = 100;
      else if (item.stem.startsWith(q + " ")) score = 82;
      else if (item.stem.startsWith(q)) score = 68;
      else if (item.stem.includes(" " + q) || item.stem.endsWith(q)) score = 54;
      else if (item.stem.includes(q)) score = 32;
      if (score > bestScore) {
        bestScore = score;
        best = item.full;
      }
    }
  }
  return best;
}

module.exports = {
  readWinUiTree,
  hitTestWinUi,
  runWinWindow,
  findWinApp,
  collectWinShortcuts,
  winAppAliases,
  parseJsonObject,
};
