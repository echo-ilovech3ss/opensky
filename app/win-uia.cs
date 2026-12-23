// Long-lived Windows UI Automation helper. app/win-ui.js starts one copy and
// exchanges one JSON object per line. Written for the C# 5 compiler that ships
// with Windows PowerShell.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

public static class SkyUia {
  delegate bool EnumProc(IntPtr hWnd, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, byte[] inputs, int size);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool alt);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);

  const int MaxElements = 1200, MaxTexts = 400;
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
  static readonly Regex Space = new Regex(@"\s+");
  static readonly Regex UrlLike = new Regex(@"^(https?://|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}([/:?#]|$))", RegexOptions.IgnoreCase);
  static readonly Dictionary<int, string> Roles = new Dictionary<int, string> {
    { ControlType.Button.Id, "button" }, { ControlType.SplitButton.Id, "button" },
    { ControlType.Hyperlink.Id, "link" }, { ControlType.TabItem.Id, "tab" },
    { ControlType.MenuItem.Id, "menuitem" }, { ControlType.Edit.Id, "input" },
    { ControlType.Document.Id, "textarea" }, { ControlType.ComboBox.Id, "combobox" },
    { ControlType.CheckBox.Id, "checkbox" }, { ControlType.RadioButton.Id, "radio" },
    { ControlType.ListItem.Id, "listitem" }, { ControlType.DataItem.Id, "listitem" },
    { ControlType.TreeItem.Id, "treeitem" }, { ControlType.Slider.Id, "slider" },
    { ControlType.Text.Id, "statictext" }
  };
  static readonly HashSet<int> Interactive = new HashSet<int> {
    ControlType.Button.Id, ControlType.SplitButton.Id, ControlType.Hyperlink.Id,
    ControlType.TabItem.Id, ControlType.MenuItem.Id, ControlType.Edit.Id,
    ControlType.ComboBox.Id, ControlType.CheckBox.Id, ControlType.RadioButton.Id,
    ControlType.ListItem.Id, ControlType.DataItem.Id, ControlType.TreeItem.Id,
    ControlType.Slider.Id
  };

  class Win {
    public IntPtr H; public uint Pid; public string Title, Cls; public RECT R;
    public bool Min, Tool, ClickThrough, System;
  }

  static string Clean(string s, int max) {
    s = Space.Replace(s ?? "", " ").Trim();
    if (s.Length <= max) return s;
    // Never cut an emoji or other surrogate pair in half.
    return s.Substring(0, char.IsHighSurrogate(s[max - 1]) ? max - 1 : max);
  }
  static string Role(ControlType type) {
    string role;
    if (type == null) return "control";
    if (Roles.TryGetValue(type.Id, out role)) return role;
    return type.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant();
  }
  static readonly Dictionary<uint, string> Names = new Dictionary<uint, string>();
  static string ProcName(uint pid) {
    string name;
    if (Names.TryGetValue(pid, out name)) return name;
    try { using (Process p = Process.GetProcessById((int)pid)) name = p.ProcessName; } catch { name = ""; }
    if (Names.Count > 300) Names.Clear();
    Names[pid] = name;
    return name;
  }

  static Win Describe(IntPtr h, uint self) {
    if (!IsWindowVisible(h)) return null;
    int cloaked = 0;
    DwmGetWindowAttribute(h, 14, out cloaked, 4);
    if (cloaked != 0) return null;
    Win w = new Win { H = h };
    GetWindowThreadProcessId(h, out w.Pid);
    if (self != 0 && w.Pid == self) return null;
    GetWindowRect(h, out w.R);
    w.Min = IsIconic(h);
    if (!w.Min && (w.R.R - w.R.L < 2 || w.R.B - w.R.T < 2)) return null;
    StringBuilder text = new StringBuilder(260);
    GetWindowText(h, text, 260);
    w.Title = Clean(text.ToString(), 160);
    text.Clear();
    GetClassName(h, text, 260);
    w.Cls = text.ToString();
    int style = GetWindowLong(h, -20);
    w.Tool = (style & 0x80) != 0;
    w.ClickThrough = (style & 0x20) != 0;
    return w;
  }
  // Front to back.
  static List<Win> Windows(uint self) {
    List<Win> list = new List<Win>();
    EnumWindows(delegate(IntPtr h, IntPtr data) {
      Win w = Describe(h, self);
      if (w != null) list.Add(w);
      return true;
    }, IntPtr.Zero);
    // The Start menu and search sit in a layer that Windows does not list.
    IntPtr front = GetForegroundWindow();
    if (front != IntPtr.Zero && !list.Exists(delegate(Win w) { return w.H == front; })) {
      Win w = Describe(front, self);
      if (w != null) { w.System = true; list.Insert(0, w); }
    }
    return list;
  }
  static bool IsShell(Win w) {
    return w.Cls == "Progman" || w.Cls == "WorkerW" || w.Cls == "Shell_TrayWnd" || w.Cls == "Shell_SecondaryTrayWnd";
  }
  static bool IsTray(Win w) { return w.Cls == "Shell_TrayWnd" || w.Cls == "Shell_SecondaryTrayWnd"; }
  static readonly HashSet<string> Browsers = new HashSet<string> { "zen", "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc", "librewolf" };
  // strict: only a window of that app itself, not a page that mentions it.
  static Win Find(List<Win> all, string want, bool strict) {
    want = want.Trim().ToLowerInvariant();
    if (want.EndsWith(".exe")) want = want.Substring(0, want.Length - 4);
    if (want == "") return null;
    string tight = want.Replace(" ", "");
    Win best = null; int bestScore = 0;
    foreach (Win w in all) {
      if (w.Title == "" || w.Tool || w.System || IsShell(w)) continue;
      string name = ProcName(w.Pid).ToLowerInvariant(), title = w.Title.ToLowerInvariant();
      bool page = Browsers.Contains(name);
      int score = title == want ? 8 : name == want || name.Replace(" ", "") == tight ? 7
        : title.EndsWith(" - " + want) || title.EndsWith(" \u2014 " + want) || title.EndsWith(" \u2013 " + want) ? 6
        : name.StartsWith(want + " ") || (want.Contains(" ") && name.Contains(want)) ? 5
        : title.StartsWith(want) && !page ? 4
        : strict ? 0 : name.Contains(want) ? 3 : title.StartsWith(want) || title.EndsWith(want) ? 2 : title.Contains(want) ? 1 : 0;
      // Ties go to the window nearest the front.
      if (score > bestScore) { best = w; bestScore = score; }
    }
    return best;
  }

  static string S(Dictionary<string, object> q, string key) {
    object v; return q.TryGetValue(key, out v) && v != null ? Convert.ToString(v) : "";
  }
  static int I(Dictionary<string, object> q, string key) {
    object v; return q.TryGetValue(key, out v) && v != null ? Convert.ToInt32(v) : 0;
  }
  static bool Usable(Rect r) {
    return !r.IsEmpty && !double.IsInfinity(r.X) && !double.IsNaN(r.X) && !double.IsInfinity(r.Y) && r.Width >= 4 && r.Height >= 4;
  }
  static bool Covered(List<Win> above, Win own, double x, double y) {
    foreach (Win w in above)
      if (x >= w.R.L && x < w.R.R && y >= w.R.T && y < w.R.B) {
        // A window can be see-through here. Ask Windows who gets the click.
        IntPtr top = GetAncestor(WindowFromPoint(new POINT { X = (int)x, Y = (int)y }), 2);
        return top != own.H;
      }
    return false;
  }
  // Elements of the last read, so an exact one can be acted on afterwards.
  static readonly Dictionary<string, AutomationElement> Live = new Dictionary<string, AutomationElement>();
  static CacheRequest Cache() {
    CacheRequest c = new CacheRequest();
    c.Add(AutomationElement.NameProperty);
    c.Add(AutomationElement.ControlTypeProperty);
    c.Add(AutomationElement.BoundingRectangleProperty);
    c.Add(AutomationElement.IsOffscreenProperty);
    c.Add(AutomationElement.IsEnabledProperty);
    c.Add(AutomationElement.RuntimeIdProperty);
    c.Add(AutomationElement.ProcessIdProperty);
    c.Add(ValuePattern.ValueProperty);
    c.Add(SelectionItemPattern.IsSelectedProperty);
    c.AutomationElementMode = AutomationElementMode.Full;
    return c;
  }
  static string Rid(AutomationElement e) {
    try {
      int[] id = e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) as int[];
      return id == null ? "" : string.Join(".", Array.ConvertAll(id, delegate(int n) { return n.ToString("x"); }));
    } catch { return ""; }
  }
  static string Value(AutomationElement e) {
    try { return e.GetCachedPropertyValue(ValuePattern.ValueProperty) as string ?? ""; } catch { return ""; }
  }

  // What is written in a box, or null when the app doesn't tell.
  static string BoxText(AutomationElement e) {
    object p;
    try {
      if (e.TryGetCurrentPattern(TextPattern.Pattern, out p)) {
        string text = ((TextPattern)p).DocumentRange.GetText(2000);
        if (text != null) return Regex.Replace(text, @"\s+", " ").Trim();
      }
    } catch { }
    try {
      if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p))
        return Regex.Replace(((ValuePattern)p).Current.Value ?? "", @"\s+", " ").Trim();
    } catch { }
    return null;
  }

  static bool Selected(AutomationElement e) {
    try { return true.Equals(e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty)); } catch { return false; }
  }

  // Switches to one exact tab or item without the pointer. Runs aside because
  // some apps do not answer until a dialog they opened is closed.
  static object Select(Dictionary<string, object> q) {
    AutomationElement e;
    if (!Live.TryGetValue(S(q, "rid"), out e)) return false;
    bool done = false;
    System.Threading.Thread work = new System.Threading.Thread(delegate() {
      try {
        object p;
        if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { ((SelectionItemPattern)p).Select(); done = true; }
        else if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { ((InvokePattern)p).Invoke(); done = true; }
      } catch { }
    });
    work.IsBackground = true;
    work.Start();
    work.Join(900);
    return done;
  }

  // Scrolls an item with this name into view when it exists further down.
  // "Edit invoice.pdf" can be a button called Edit in the row invoice.pdf, so
  // the label without its first or last word also counts when it is unique.
  static object Reveal(Dictionary<string, object> q) {
    string want = Clean(S(q, "label"), 200).ToLowerInvariant();
    IntPtr front = I(q, "hwnd") != 0 ? new IntPtr(I(q, "hwnd")) : GetForegroundWindow();
    if (want == "") return 0;
    List<string> wants = new List<string> { want };
    int first = want.IndexOf(' '), last = want.LastIndexOf(' ');
    if (first > 0) { wants.Add(want.Substring(first + 1)); wants.Add(want.Substring(0, last)); }
    List<Condition> kinds = new List<Condition> { new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text) };
    foreach (int id in Interactive) kinds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.LookupById(id)));
    Condition hidden = new AndCondition(new OrCondition(kinds.ToArray()), new PropertyCondition(AutomationElement.IsOffscreenProperty, true));
    List<KeyValuePair<string, AutomationElement>> all = new List<KeyValuePair<string, AutomationElement>>();
    using (Cache().Activate())
      foreach (AutomationElement e in AutomationElement.FromHandle(front).FindAll(TreeScope.Descendants, hidden))
        all.Add(new KeyValuePair<string, AutomationElement>(Clean(e.Cached.Name, 200).ToLowerInvariant(), e));
    for (int k = 0; k < wants.Count; k++) {
      List<AutomationElement> same = new List<AutomationElement>(), like = new List<AutomationElement>();
      foreach (KeyValuePair<string, AutomationElement> item in all) {
        if (item.Key == wants[k]) {
          // A control and the text inside it are one place.
          bool text = item.Value.Cached.ControlType == ControlType.Text;
          if (!text || same.Count == 0) same.Add(item.Value);
          else if (same[same.Count - 1].Cached.ControlType == ControlType.Text) same.Add(item.Value);
        } else if (k == 0 && want.Length > 2 && item.Key.StartsWith(want)) like.Add(item.Value);
      }
      List<AutomationElement> pick = same.Count > 0 ? same : like;
      if (pick.Count == 0) continue;
      if (pick.Count > 1) return pick.Count;
      object p;
      if (!pick[0].TryGetCurrentPattern(ScrollItemPattern.Pattern, out p)) return 0;
      ((ScrollItemPattern)p).ScrollIntoView();
      return 1;
    }
    return 0;
  }

  // Reads words from the picture, for games, canvases and remote desktops that
  // expose no elements. Uses the text recognition built into Windows, on this PC.
  static List<object> engines;
  static object Await(object operation, string type) {
    Type result = Type.GetType(type);
    foreach (System.Reflection.MethodInfo m in Type.GetType("System.WindowsRuntimeSystemExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089").GetMethods()) {
      if (m.Name != "AsTask" || m.GetParameters().Length != 1 || m.GetParameters()[0].ParameterType.Name != "IAsyncOperation`1") continue;
      System.Threading.Tasks.Task task = (System.Threading.Tasks.Task)m.MakeGenericMethod(result).Invoke(null, new object[] { operation });
      if (!task.Wait(4000)) return null;
      return task.GetType().GetProperty("Result").GetValue(task, null);
    }
    return null;
  }
  const string Rt = ", Windows.Foundation, ContentType=WindowsRuntime";
  static double Side(object box, string name) { return Convert.ToDouble(box.GetType().GetProperty(name).GetValue(box, null)); }
  static object ReadText(Dictionary<string, object> q) {
    double bx = I(q, "x"), by = I(q, "y"), bw = Math.Max(1, I(q, "w")), bh = Math.Max(1, I(q, "h"));
    Type engine = Type.GetType("Windows.Media.Ocr.OcrEngine" + Rt);
    if (engines == null) {
      engines = new List<object>();
      foreach (object language in (System.Collections.IEnumerable)engine.GetProperty("AvailableRecognizerLanguages").GetValue(null, null)) {
        string tag = (string)language.GetType().GetProperty("LanguageTag").GetValue(language, null);
        // One English is enough. Every other installed language adds a script.
        bool english = tag.StartsWith("en");
        bool known = false;
        foreach (object[] old in engines) if (english && ((string)old[1]).StartsWith("en")) known = true;
        if (!known && engines.Count < 4) engines.Add(new object[] { engine.GetMethod("TryCreateFromLanguage").Invoke(null, new object[] { language }), tag });
      }
    }
    List<object> lines = new List<object>();
    byte[] png;
    using (System.Drawing.Bitmap shot = new System.Drawing.Bitmap((int)bw, (int)bh, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
    using (System.IO.MemoryStream bytes = new System.IO.MemoryStream()) {
      using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(shot)) g.CopyFromScreen((int)bx, (int)by, 0, 0, shot.Size);
      shot.Save(bytes, System.Drawing.Imaging.ImageFormat.Bmp);
      png = bytes.ToArray();
    }
    using (System.IO.MemoryStream bytes = new System.IO.MemoryStream(png)) {
      Type ext = Type.GetType("System.IO.WindowsRuntimeStreamExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
      object stream = ext.GetMethod("AsRandomAccessStream", new Type[] { typeof(System.IO.Stream) }).Invoke(null, new object[] { bytes });
      Type decoderType = Type.GetType("Windows.Graphics.Imaging.BitmapDecoder" + Rt);
      object create = null;
      foreach (System.Reflection.MethodInfo m in decoderType.GetMethods()) if (m.Name == "CreateAsync" && m.GetParameters().Length == 1) create = m.Invoke(null, new object[] { stream });
      object decoder = Await(create, "Windows.Graphics.Imaging.BitmapDecoder" + Rt);
      object pending = null;
      foreach (System.Reflection.MethodInfo m in decoderType.GetMethods()) if (m.Name == "GetSoftwareBitmapAsync" && m.GetParameters().Length == 0) pending = m.Invoke(decoder, null);
      object bitmap = Await(pending, "Windows.Graphics.Imaging.SoftwareBitmap" + Rt);
      Type lineType = Type.GetType("Windows.Media.Ocr.OcrLine" + Rt), wordType = Type.GetType("Windows.Media.Ocr.OcrWord" + Rt), resultType = Type.GetType("Windows.Media.Ocr.OcrResult" + Rt);
      foreach (object[] pair in engines) {
        object result = Await(engine.GetMethod("RecognizeAsync").Invoke(pair[0], new object[] { bitmap }), "Windows.Media.Ocr.OcrResult" + Rt);
        if (result == null) continue;
        foreach (object line in (System.Collections.IEnumerable)resultType.GetProperty("Lines").GetValue(result, null)) {
          List<object> words = new List<object>();
          foreach (object word in (System.Collections.IEnumerable)lineType.GetProperty("Words").GetValue(line, null)) {
            object box = wordType.GetProperty("BoundingRect").GetValue(word, null);
            Rect r = new Rect(Side(box, "X"), Side(box, "Y"), Side(box, "Width"), Side(box, "Height"));
            words.Add(new object[] { wordType.GetProperty("Text").GetValue(word, null), Math.Round(r.X * 1000 / bw, 1), Math.Round(r.Y * 1000 / bh, 1), Math.Round(r.Width * 1000 / bw, 1), Math.Round(r.Height * 1000 / bh, 1) });
          }
          lines.Add(words);
        }
      }
    }
    return lines;
  }

  // Browsers report old positions for a moment after a scroll, but answer live
  // when asked about one point. A few of those reveal an outdated list.
  static object Tree(Dictionary<string, object> q) {
    Dictionary<string, object> tree = null;
    for (int i = 0; i < 6; i++) {
      tree = ReadTree(q);
      if (tree == null || !Outdated(tree, q)) break;
      System.Threading.Thread.Sleep(45);
    }
    return tree;
  }
  static bool Outdated(Dictionary<string, object> tree, Dictionary<string, object> q) {
    double bx = I(q, "x"), by = I(q, "y"), bw = Math.Max(1, I(q, "w")), bh = Math.Max(1, I(q, "h"));
    List<object> list = (List<object>)tree["elements"];
    Dictionary<string, Dictionary<string, object>> known = new Dictionary<string, Dictionary<string, object>>();
    List<Dictionary<string, object>> usable = new List<Dictionary<string, object>>();
    foreach (Dictionary<string, object> e in list) {
      known[(string)e["rid"]] = e;
      if (!e.ContainsKey("offscreen") && !e.ContainsKey("occluded") && (string)e["r"] != "tab") usable.Add(e);
    }
    for (int k = 1; k <= 4 && usable.Count > 3; k++) {
      Dictionary<string, object> e = usable[usable.Count * k / 5], at;
      Dictionary<string, object> ask = new Dictionary<string, object>(q);
      ask["px"] = (int)(bx + Convert.ToDouble(e["x"]) * bw / 1000);
      ask["py"] = (int)(by + Convert.ToDouble(e["y"]) * bh / 1000);
      try {
        Dictionary<string, object> hit = Hit(ask) as Dictionary<string, object>;
        if (hit == null) continue;
        hit = (Dictionary<string, object>)hit["hit"];
        if (!known.TryGetValue((string)hit["rid"], out at) || at.ContainsKey("occluded") || at.ContainsKey("offscreen")) continue;
        if ((string)at["rid"] == (string)e["rid"]) continue;
        // The live answer is another listed element, yet the list puts it elsewhere.
        double dx = Math.Abs(Convert.ToDouble(ask["px"]) - bx - Convert.ToDouble(at["x"]) * bw / 1000);
        double dy = Math.Abs(Convert.ToDouble(ask["py"]) - by - Convert.ToDouble(at["y"]) * bh / 1000);
        if (dx > Convert.ToDouble(at["w"]) * bw / 2000 + 2 || dy > Convert.ToDouble(at["h"]) * bh / 2000 + 2) return true;
      } catch { }
    }
    return false;
  }
  static Dictionary<string, object> ReadTree(Dictionary<string, object> q) {
    double bx = I(q, "x"), by = I(q, "y"), bw = Math.Max(1, I(q, "w")), bh = Math.Max(1, I(q, "h"));
    Stopwatch time = Stopwatch.StartNew();
    int budget = Math.Max(300, I(q, "budget"));
    List<Win> all = Windows((uint)I(q, "self"));
    string target = S(q, "app");
    IntPtr hwnd = I(q, "hwnd") != 0 ? new IntPtr(I(q, "hwnd")) : IntPtr.Zero;
    Win win = null;
    if (target != "") win = Find(all, target, false);
    if (win == null) {
      IntPtr front = hwnd != IntPtr.Zero ? hwnd : GetForegroundWindow();
      // An overlay that lets clicks through can hold focus too. Nobody works in it.
      foreach (Win w in all) if (w.H == front && !IsTray(w) && (!w.ClickThrough || hwnd != IntPtr.Zero)) win = w;
      // Our own bar can hold focus. The user means the window behind it.
      if (win == null) foreach (Win w in all) if (win == null && !w.Min && !w.Tool && !w.ClickThrough && w.Title != "" && !IsShell(w)) win = w;
    }
    if (win == null) return null;

    List<Win> above = new List<Win>(), read = new List<Win>();
    foreach (Win w in all) {
      if (w.H == win.H) break;
      if (w.Min || w.ClickThrough) continue;
      // Menus, dropdowns and dialogs of the same app are windows of their own.
      if (w.Pid == win.Pid && !IsShell(w)) read.Add(w);
      above.Add(w);
    }
    int popups = read.Count;
    read.Add(win);
    // The taskbar works in every app, so its buttons are always listed.
    // Set to hide itself, it waits below the edge of the screen.
    bool barHidden = false;
    foreach (Win w in all) if (IsTray(w) && w.H != win.H) {
      if (Math.Min(w.R.B, by + bh) - Math.Max(w.R.T, by) < 12 || Math.Min(w.R.R, bx + bw) - Math.Max(w.R.L, bx) < 12) barHidden = true;
      else read.Add(w);
    }

    List<Condition> kinds = new List<Condition>();
    foreach (int id in Interactive) kinds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.LookupById(id)));
    kinds.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
    // Tabs count even when a full tab strip has scrolled them out of view.
    Condition wanted = new OrCondition(
      new AndCondition(new OrCondition(kinds.ToArray()), new PropertyCondition(AutomationElement.IsOffscreenProperty, false)),
      new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem));
    Live.Clear();

    List<object> elements = new List<object>(), texts = new List<object>();
    List<string> tabs = new List<string>();
    string url = ""; bool partial = false; int seen = 0;
    HashSet<string> once = new HashSet<string>();
    using (Cache().Activate()) {
      for (int k = 0; k < read.Count; k++) {
        if (time.ElapsedMilliseconds > budget) { partial = true; break; }
        Win w = read[k];
        // Everything in front of this window can cover its elements.
        bool tray = IsTray(w);
        List<Win> front = tray ? all.GetRange(0, all.IndexOf(w)).FindAll(delegate(Win x) { return !x.Min && !x.ClickThrough; })
          : above.GetRange(0, w.H == win.H ? above.Count : above.IndexOf(w));
        AutomationElementCollection found;
        try { found = AutomationElement.FromHandle(w.H).FindAll(TreeScope.Descendants, wanted); }
        catch { continue; }
        foreach (AutomationElement e in found) {
          seen++;
          AutomationElement.AutomationElementInformation c = e.Cached;
          Rect r = c.BoundingRectangle;
          bool tab = c.ControlType != null && c.ControlType.Id == ControlType.TabItem.Id;
          if (tab && c.Name != "" && (c.IsOffscreen || !Usable(r))) {
            string gone = Rid(e);
            if (gone == "" || !once.Add(gone) || elements.Count >= MaxElements) continue;
            Live[gone] = e;
            elements.Add(new Dictionary<string, object> { { "r", "tab" }, { "t", Clean(c.Name, 90) }, { "x", 0 }, { "y", 0 }, { "w", 1 }, { "h", 1 }, { "rid", gone }, { "offscreen", true } });
            continue;
          }
          if (!Usable(r)) continue;
          // Aim inside the part that is really on screen and in the window.
          double l = Math.Max(Math.Max(r.Left, bx), w.R.L), t = Math.Max(Math.Max(r.Top, by), w.R.T);
          double rr = Math.Min(Math.Min(r.Right, bx + bw), w.R.R), b = Math.Min(Math.Min(r.Bottom, by + bh), w.R.B);
          if (rr - l < 3 || b - t < 3) continue;
          string name = Clean(c.Name, 90);
          int type = c.ControlType == null ? 0 : c.ControlType.Id;
          double cx = (l + rr) / 2, cy = (t + b) / 2;
          // The middle of a squeezed tab can be its close button.
          if (tab) cx = l + (rr - l) * 0.3;
          if (tray && (type == ControlType.Text.Id || name == "")) continue;
          if (type == ControlType.Text.Id) {
            if (name != "" && texts.Count < MaxTexts)
              texts.Add(new object[] { name, Math.Round((cx - bx) * 1000 / bw, 1), Math.Round((cy - by) * 1000 / bh, 1) });
            continue;
          }
          if (type == ControlType.TabItem.Id && name != "" && tabs.Count < 80) tabs.Add(Clean(name, 80));
          bool edit = type == ControlType.Edit.Id || type == ControlType.ComboBox.Id;
          if (edit && url == "" && r.Top < w.R.T + 180) {
            string value = Value(e).Trim();
            if (UrlLike.IsMatch(value)) url = Clean(value, 160);
          }
          if (name == "" && !edit) continue;
          string rid = Rid(e);
          if (rid != "" && !once.Add(rid)) continue;
          if (elements.Count >= MaxElements) { partial = true; continue; }
          bool hidden = Covered(front, w, cx, cy);
          if (hidden) {
            // Another window covers the middle. A visible corner still works.
            foreach (double fx in new[] { 0.15, 0.85, 0.5 }) foreach (double fy in new[] { 0.5, 0.2, 0.8 }) {
              if (!hidden) break;
              double px = l + (rr - l) * fx, py = t + (b - t) * fy;
              if (!Covered(front, w, px, py)) { cx = px; cy = py; hidden = false; }
            }
          }
          Dictionary<string, object> o = new Dictionary<string, object> {
            { "r", tray ? "taskbar" : Role(c.ControlType) }, { "t", name },
            { "x", Math.Round((cx - bx) * 1000 / bw, 1) }, { "y", Math.Round((cy - by) * 1000 / bh, 1) },
            { "w", Math.Max(1, Math.Round((rr - l) * 1000 / bw)) }, { "h", Math.Max(1, Math.Round((b - t) * 1000 / bh)) },
            { "rid", rid }
          };
          if (!c.IsEnabled) o["disabled"] = true;
          if (hidden) o["occluded"] = true;
          if (k < popups) o["inModal"] = true;
          if (rid != "") Live[rid] = e;
          if (tab && Selected(e)) o["selected"] = true;
          elements.Add(o);
        }
      }
    }

    object focused = null;
    try {
      using (Cache().Activate()) {
        AutomationElement f = AutomationElement.FocusedElement.GetUpdatedCache(CacheRequest.Current);
        AutomationElement.AutomationElementInformation c = f.Cached;
        Rect r = c.BoundingRectangle;
        if (Usable(r) && c.ProcessId == (int)win.Pid) {
          Dictionary<string, object> o = new Dictionary<string, object> {
            { "r", Role(c.ControlType) }, { "t", Clean(c.Name, 80) },
            { "x", Math.Round((r.X + r.Width / 2 - bx) * 1000 / bw) }, { "y", Math.Round((r.Y + r.Height / 2 - by) * 1000 / bh) }
          };
          if (c.ControlType != null && (c.ControlType.Id == ControlType.Edit.Id || c.ControlType.Id == ControlType.ComboBox.Id)) {
            // Passwords are never read. When in doubt, neither is the rest.
            bool secret = true;
            try { secret = f.Current.IsPassword; } catch { }
            if (secret) o["secret"] = true;
            else { string text = BoxText(f); if (text != null) o["value"] = text; }
          }
          focused = o;
        }
      }
    } catch { }

    List<object> open = new List<object>();
    foreach (Win w in all) {
      if (w.Title == "" || w.Tool || w.System || IsShell(w) || w.ClickThrough || open.Count >= 24) continue;
      open.Add(new Dictionary<string, object> { { "app", ProcName(w.Pid) }, { "title", Clean(w.Title, 80) }, { "minimized", w.Min }, { "front", w.H == win.H } });
    }
    return new Dictionary<string, object> {
      { "app", ProcName(win.Pid) }, { "window", win.Title }, { "hwnd", win.H.ToInt64() }, { "url", url }, { "tabs", tabs },
      { "focused", focused }, { "elements", elements }, { "texts", texts }, { "openWindows", open }, { "taskbarHidden", barHidden },
      { "rect", new Dictionary<string, object> { { "x", win.R.L }, { "y", win.R.T }, { "w", win.R.R - win.R.L }, { "h", win.R.B - win.R.T } } }, { "partial", partial }, { "seen", seen }, { "ms", time.ElapsedMilliseconds }
    };
  }

  static object Hit(Dictionary<string, object> q) {
    double bx = I(q, "x"), by = I(q, "y"), bw = Math.Max(1, I(q, "w")), bh = Math.Max(1, I(q, "h"));
    using (Cache().Activate()) {
      AutomationElement raw = AutomationElement.FromPoint(new Point(I(q, "px"), I(q, "py")));
      if (raw == null) return null;
      raw = raw.GetUpdatedCache(CacheRequest.Current);
      AutomationElement hit = raw;
      // A button often answers with the icon or text inside it.
      AutomationElement walk = raw;
      for (int i = 0; i < 7 && walk != null; i++) {
        ControlType type = walk.Cached.ControlType;
        if (type != null && (Interactive.Contains(type.Id) || type.Id == ControlType.Document.Id || type.Id == ControlType.Window.Id)) {
          if (Interactive.Contains(type.Id)) hit = walk;
          break;
        }
        walk = TreeWalker.ControlViewWalker.GetParent(walk, CacheRequest.Current);
      }
      AutomationElement.AutomationElementInformation c = hit.Cached;
      string name = Clean(c.Name, 90);
      if (name == "") name = Clean(raw.Cached.Name, 90);
      Rect r = c.BoundingRectangle;
      bool ok = Usable(r);
      return new Dictionary<string, object> {
        { "app", ProcName((uint)c.ProcessId) },
        { "hit", new Dictionary<string, object> {
          { "r", Role(c.ControlType) }, { "t", name }, { "rid", Rid(hit) },
          { "x", ok ? Math.Round((r.X + r.Width / 2 - bx) * 1000 / bw) : 0 }, { "y", ok ? Math.Round((r.Y + r.Height / 2 - by) * 1000 / bh) : 0 },
          { "w", ok ? Math.Round(r.Width * 1000 / bw) : 0 }, { "h", ok ? Math.Round(r.Height * 1000 / bh) : 0 },
          { "disabled", !c.IsEnabled }
        } }
      };
    }
  }

  static bool InFront(Win w) {
    IntPtr front = GetForegroundWindow();
    if (front == w.H) return true;
    // A dialog of the same window counts.
    return front != IntPtr.Zero && GetAncestor(front, 3) == w.H;
  }
  // Windows only lets the program with the latest input change what is in
  // front. An empty input event makes that us, without moving anything.
  static bool Raise(Win w) {
    if (IsIconic(w.H)) ShowWindow(w.H, 9);
    int size = IntPtr.Size == 8 ? 40 : 28;
    for (int i = 0; i < 12; i++) {
      if (InFront(w)) return true;
      if (i % 4 == 0) {
        SendInput(1, new byte[size], size);
        if (!SetForegroundWindow(w.H)) SwitchToThisWindow(w.H, true);
      }
      System.Threading.Thread.Sleep(40);
    }
    return InFront(w);
  }
  static object Close(List<Win> all, Win w, string label) {
    PostMessage(w.H, 0x0010, IntPtr.Zero, IntPtr.Zero);
    for (int i = 0; i < 30 && IsWindow(w.H) && IsWindowVisible(w.H); i++) System.Threading.Thread.Sleep(50);
    if (IsWindow(w.H) && IsWindowVisible(w.H)) return label + " did not close. It may be asking something, such as whether to save. Look at the screen.";
    int left = 0;
    foreach (Win x in all) if (x.H != w.H && x.Pid == w.Pid && x.Title != "" && !x.Tool && !IsShell(x)) left++;
    return "Closed " + label + ": \"" + w.Title + "\"" + (left > 0 ? ". " + left + " more of its windows are open" : "");
  }

  static object Arrange(Dictionary<string, object> q) {
    List<Win> all = Windows((uint)I(q, "self"));
    string app = S(q, "app"), mode = S(q, "mode");
    Win w = null;
    if (app != "") {
      // Closing the wrong window loses work, so only the app itself counts.
      w = Find(all, app, I(q, "strict") != 0 || mode == "close");
      if (w == null) return "App not running: " + app;
    } else {
      IntPtr front = GetForegroundWindow();
      foreach (Win x in all) if (x.H == front && !x.System && !IsShell(x)) w = x;
      if (w == null) foreach (Win x in all) if (w == null && !x.Min && !x.Tool && !x.ClickThrough && x.Title != "" && !IsShell(x)) w = x;
      if (w == null) return "No active window";
    }
    string label = ProcName(w.Pid);
    if (mode == "close") return Close(all, w, label);
    if (mode == "hide" || mode == "minimize") {
      // A hidden window loses its taskbar button, so "hide" minimizes too.
      ShowWindow(w.H, 6);
      return "Minimized " + label;
    }
    if (mode == "maximize") ShowWindow(w.H, 3);
    else if (mode != "focus") {
      ShowWindow(w.H, 9);
      SetWindowPos(w.H, IntPtr.Zero, I(q, "x"), I(q, "y"), I(q, "w"), I(q, "h"), 0x0040);
    }
    if (!Raise(w)) return "Windows kept another app in front of " + label + ". Click its button in the taskbar list with target.";
    return (mode == "maximize" ? "Maximized " : mode == "focus" ? "Switched to " : "Arranged ") + label + ": \"" + w.Title + "\"";
  }

  public static void Run() {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { }
    Console.InputEncoding = new UTF8Encoding(false);
    System.IO.StreamWriter output = new System.IO.StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    output.AutoFlush = true;
    System.IO.StreamReader input = new System.IO.StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    output.WriteLine("{\"ready\":true}");
    string line;
    while ((line = input.ReadLine()) != null) {
      if (line == "") continue;
      Dictionary<string, object> reply = new Dictionary<string, object>();
      try {
        Dictionary<string, object> q = Json.Deserialize<Dictionary<string, object>>(line);
        reply["id"] = q["id"];
        string op = S(q, "op");
        reply["result"] = op == "tree" ? Tree(q) : op == "hit" ? Hit(q) : op == "window" ? Arrange(q) : op == "select" ? Select(q) : op == "reveal" ? Reveal(q) : op == "read" ? ReadText(q) : null;
      } catch (Exception e) { reply["error"] = e.GetType().Name + ": " + e.Message; }
      output.WriteLine(Json.Serialize(reply));
    }
  }
}
