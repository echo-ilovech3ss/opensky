import Cocoa
import ApplicationServices

struct UIItem: Encodable {
    let r: String
    let t: String
    let x: Int
    let y: Int
    let w: Int
    let h: Int
}

struct WindowSummary: Encodable {
    let app: String
    let pid: Int32
    let window: String
    let url: String
    let windows: [String]
    let tabs: [String]
    let focused: UIItem?
    let offscreenAbove: Int
    let offscreenBelow: Int
    let elements: [UIItem]
}

struct HitResult: Encodable {
    let app: String
    let window: String
    let hit: UIItem?
    let focused: UIItem?
}

func axAttr(_ el: AXUIElement, _ attr: String) -> AnyObject? {
    var val: AnyObject?
    let err = AXUIElementCopyAttributeValue(el, attr as CFString, &val)
    return err == .success ? val : nil
}

func axString(_ el: AXUIElement, _ attr: String) -> String {
    if let s = axAttr(el, attr) as? String {
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    if let u = axAttr(el, attr) as? URL {
        return u.absoluteString.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return ""
}

func axRect(_ el: AXUIElement) -> CGRect? {
    guard let posVal = axAttr(el, kAXPositionAttribute),
          let sizeVal = axAttr(el, kAXSizeAttribute),
          CFGetTypeID(posVal) == AXValueGetTypeID(),
          CFGetTypeID(sizeVal) == AXValueGetTypeID()
    else { return nil }
    var pos = CGPoint.zero
    var size = CGSize.zero
    AXValueGetValue(posVal as! AXValue, .cgPoint, &pos)
    AXValueGetValue(sizeVal as! AXValue, .cgSize, &size)
    return CGRect(origin: pos, size: size)
}

func axChildren(_ el: AXUIElement) -> [AXUIElement] {
    if let vis = axAttr(el, "AXVisibleChildren") as? [AXUIElement], !vis.isEmpty {
        return vis
    }
    if let ch = axAttr(el, kAXChildrenAttribute) as? [AXUIElement], !ch.isEmpty {
        return ch
    }
    if let nav = axAttr(el, "AXChildrenInNavigationOrder") as? [AXUIElement], !nav.isEmpty {
        return nav
    }
    return []
}

func shortRole(_ role: String, _ subrole: String = "", _ roleDesc: String = "") -> String {
    if subrole == "AXTabButton" { return "tab" }
    if subrole == "AXSearchField" || roleDesc.lowercased().contains("search") { return "search" }
    switch role {
    case "AXButton": return "button"
    case "AXLink": return "link"
    case "AXSearchField": return "search"
    case "AXTextField": return "input"
    case "AXTextArea": return "textarea"
    case "AXComboBox": return "combobox"
    case "AXPopUpButton", "AXMenuButton": return "dropdown"
    case "AXMenuItem": return "menuitem"
    case "AXCheckBox": return "checkbox"
    case "AXRadioButton": return "radio"
    case "AXTab", "AXTabButton": return "tab"
    case "AXSlider": return "slider"
    case "AXDisclosureTriangle": return "toggle"
    case "AXToolbar": return "toolbar"
    default:
        let rd = roleDesc.lowercased()
        if rd == "tab" { return "tab" }
        if rd == "button" || rd == "toggle button" { return "button" }
        if rd == "link" { return "link" }
        if rd == "text field" || rd == "text entry area" { return "input" }
        return role.replacingOccurrences(of: "AX", with: "").lowercased()
    }
}

let interactiveRoles: Set<String> = [
    "AXButton", "AXLink", "AXTextField", "AXSearchField", "AXTextArea",
    "AXComboBox", "AXPopUpButton", "AXMenuButton", "AXMenuItem",
    "AXCheckBox", "AXRadioButton", "AXTab", "AXTabButton",
    "AXSlider", "AXDisclosureTriangle"
]

let clippingRoles: Set<String> = [
    "AXWindow", "AXScrollArea", "AXTabGroup", "AXSplitGroup", "AXWebArea", "AXSheet", "AXDrawer"
]

let interactiveRoleDescs: Set<String> = [
    "button", "toggle button", "link", "tab", "search field", "search box",
    "text field", "text entry area", "menu item", "pop up button", "checkbox", "switch"
]

func cleanLabel(_ raw: String, limit: Int = 52) -> String {
    let s = raw
        .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    if s.count > limit {
        return String(s.prefix(limit - 3)) + "..."
    }
    return s
}

func extractLabel(_ el: AXUIElement, role: String, subrole: String) -> String {
    if subrole == "AXCloseButton" { return "Close window" }
    if subrole == "AXMinimizeButton" { return "Minimize window" }
    if subrole == "AXFullScreenButton" { return "Zoom / Fullscreen window" }
    var label = axString(el, kAXTitleAttribute)
    if label.isEmpty { label = axString(el, kAXDescriptionAttribute) }
    if label.isEmpty { label = axString(el, kAXPlaceholderValueAttribute) }
    if label.isEmpty { label = axString(el, kAXHelpAttribute) }
    if label.isEmpty, role == "AXTextField" || role == "AXSearchField" || role == "AXComboBox" || role == "AXTextArea" {
        label = axString(el, kAXValueAttribute)
    }
    if label.isEmpty, role == "AXStaticText" {
        label = axString(el, kAXValueAttribute)
    }
    if label.isEmpty, let kids = axAttr(el, kAXChildrenAttribute) as? [AXUIElement] {
        for kid in kids.prefix(4) {
            let kt = axString(kid, kAXValueAttribute)
            if !kt.isEmpty { label = kt; break }
            let ktitle = axString(kid, kAXTitleAttribute)
            if !ktitle.isEmpty { label = ktitle; break }
            let kdesc = axString(kid, kAXDescriptionAttribute)
            if !kdesc.isEmpty { label = kdesc; break }
        }
    }
    return cleanLabel(label)
}

func makeUIItem(_ el: AXUIElement, bx: Double, by: Double, bw: Double, bh: Double) -> UIItem? {
    guard let rect = axRect(el), rect.width >= 2, rect.height >= 2 else { return nil }
    let role = axString(el, kAXRoleAttribute)
    let subrole = axString(el, kAXSubroleAttribute)
    let roleDesc = axString(el, kAXRoleDescriptionAttribute)
    let label = extractLabel(el, role: role, subrole: subrole)
    let rShort = shortRole(role, subrole, roleDesc)
    let nx = max(0, min(1000, Int(((rect.midX - bx) * 1000.0 / max(1, bw)).rounded())))
    let ny = max(0, min(1000, Int(((rect.midY - by) * 1000.0 / max(1, bh)).rounded())))
    let nw = max(1, min(1000, Int((rect.width * 1000.0 / max(1, bw)).rounded())))
    let nh = max(1, min(1000, Int((rect.height * 1000.0 / max(1, bh)).rounded())))
    return UIItem(r: rShort, t: label.isEmpty ? rShort : label, x: nx, y: ny, w: nw, h: nh)
}

func isOpenskyProcess(_ pid: Int32, _ name: String) -> Bool {
    if name == "Opensky" { return true }
    if name != "Electron" { return false }
    let appEl = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(appEl, 0.08)
    if let wins = axAttr(appEl, kAXWindowsAttribute) as? [AXUIElement] {
        for w in wins.prefix(6) {
            let t = axString(w, kAXTitleAttribute)
            if t == "Opensky" || t == "Opensky Overlay" {
                return true
            }
        }
    }
    return false
}

func resolveTargetApp(_ query: String?) -> (pid: Int32, name: String)? {
    if let q = query, !q.isEmpty {
        if let pid = Int32(q), let app = NSRunningApplication(processIdentifier: pid) {
            return (pid, app.localizedName ?? "App")
        }
        let low = q.lowercased()
        for app in NSWorkspace.shared.runningApplications {
            guard let name = app.localizedName else { continue }
            if isOpenskyProcess(app.processIdentifier, name) { continue }
            if name.lowercased() == low || name.lowercased().contains(low) {
                return (app.processIdentifier, name)
            }
        }
    }
    if let front = NSWorkspace.shared.frontmostApplication,
       let name = front.localizedName,
       !isOpenskyProcess(front.processIdentifier, name) {
        return (front.processIdentifier, name)
    }
    if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
        for info in list {
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            if layer != 0 { continue }
            let owner = (info[kCGWindowOwnerName as String] as? String) ?? ""
            if owner.isEmpty || owner == "Opensky" || owner == "Window Server" || owner == "Dock" || owner == "Control Center" {
                continue
            }
            if let pid = info[kCGWindowOwnerPID as String] as? Int32 {
                if isOpenskyProcess(pid, owner) { continue }
                return (pid, owner)
            }
        }
    }
    return nil
}

func runHitTest(args: [String]) {
    let bx = args.count > 5 ? (Double(args[2]) ?? 0) : 0
    let by = args.count > 5 ? (Double(args[3]) ?? 0) : 0
    let bw = args.count > 5 ? (Double(args[4]) ?? Double(NSScreen.main?.frame.width ?? 1440)) : Double(NSScreen.main?.frame.width ?? 1440)
    let bh = args.count > 5 ? (Double(args[5]) ?? Double(NSScreen.main?.frame.height ?? 900)) : Double(NSScreen.main?.frame.height ?? 900)
    let px = args.count > 7 ? (Double(args[6]) ?? 0) : 0
    let py = args.count > 7 ? (Double(args[7]) ?? 0) : 0

    let sys = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(sys, 0.12)
    var rawHit: AXUIElement?
    let err = AXUIElementCopyElementAtPosition(sys, Float(px), Float(py), &rawHit)

    var hitAppName = ""
    var hitWinTitle = ""
    var hitItem: UIItem? = nil

    if err == .success, let el = rawHit {
        var pid: pid_t = 0
        AXUIElementGetPid(el, &pid)
        if pid > 0, let running = NSRunningApplication(processIdentifier: pid) {
            hitAppName = running.localizedName ?? ""
        }
        // Walk up to 3 ancestors to find an interactive/labeled control if we hit an inner text/image node
        var best = el
        var cur: AXUIElement? = el
        for _ in 0..<4 {
            guard let node = cur else { break }
            let r = axString(node, kAXRoleAttribute)
            let sub = axString(node, kAXSubroleAttribute)
            let rd = axString(node, kAXRoleDescriptionAttribute).lowercased()
            let lbl = extractLabel(node, role: r, subrole: sub)
            if interactiveRoles.contains(r) || sub == "AXTabButton" || interactiveRoleDescs.contains(rd) {
                best = node
                if !lbl.isEmpty { break }
            } else if !lbl.isEmpty && extractLabel(best, role: axString(best, kAXRoleAttribute), subrole: axString(best, kAXSubroleAttribute)).isEmpty {
                best = node
            }
            cur = axAttr(node, kAXParentAttribute) as! AXUIElement?
        }
        hitItem = makeUIItem(best, bx: bx, by: by, bw: bw, bh: bh)
        if let win = axAttr(best, kAXWindowAttribute) as! AXUIElement? {
            hitWinTitle = cleanLabel(axString(win, kAXTitleAttribute), limit: 90)
        }
    }

    var focusedItem: UIItem? = nil
    if let front = resolveTargetApp(nil) {
        if hitAppName.isEmpty { hitAppName = front.name }
        let appEl = AXUIElementCreateApplication(front.pid)
        AXUIElementSetMessagingTimeout(appEl, 0.1)
        if let fEl = axAttr(appEl, kAXFocusedUIElementAttribute) as! AXUIElement? {
            focusedItem = makeUIItem(fEl, bx: bx, by: by, bw: bw, bh: bh)
        }
        if hitWinTitle.isEmpty, let fWin = (axAttr(appEl, kAXFocusedWindowAttribute) as! AXUIElement?) ?? (axAttr(appEl, kAXMainWindowAttribute) as! AXUIElement?) {
            hitWinTitle = cleanLabel(axString(fWin, kAXTitleAttribute), limit: 90)
        }
    }

    let out = HitResult(app: hitAppName, window: hitWinTitle, hit: hitItem, focused: focusedItem)
    let enc = JSONEncoder()
    if let data = try? enc.encode(out), let json = String(data: data, encoding: .utf8) {
        print(json)
    }
    exit(0)
}

let args = CommandLine.arguments
if args.count > 1 && args[1] == "--at" {
    runHitTest(args: args)
}

let bx = args.count > 4 ? (Double(args[1]) ?? 0) : 0
let by = args.count > 4 ? (Double(args[2]) ?? 0) : 0
let bw = args.count > 4 ? (Double(args[3]) ?? Double(NSScreen.main?.frame.width ?? 1440)) : Double(NSScreen.main?.frame.width ?? 1440)
let bh = args.count > 4 ? (Double(args[4]) ?? Double(NSScreen.main?.frame.height ?? 900)) : Double(NSScreen.main?.frame.height ?? 900)
let targetQuery = args.count > 5 ? args[5] : nil

guard let target = resolveTargetApp(targetQuery) else {
    print("{\"app\":\"\",\"pid\":0,\"window\":\"\",\"url\":\"\",\"windows\":[],\"tabs\":[],\"focused\":null,\"offscreenAbove\":0,\"offscreenBelow\":0,\"elements\":[]}")
    exit(0)
}

let appEl = AXUIElementCreateApplication(target.pid)
AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)
AXUIElementSetAttributeValue(appEl, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
AXUIElementSetMessagingTimeout(appEl, 0.15)

var winTitles: [String] = []
var allWins: [AXUIElement] = []
if let wins = axAttr(appEl, kAXWindowsAttribute) as? [AXUIElement] {
    allWins = wins
    for w in wins.prefix(8) {
        let t = axString(w, kAXTitleAttribute)
        if !t.isEmpty && t != "Opensky" && t != "Opensky Overlay" {
            winTitles.append(cleanLabel(t, limit: 80))
        }
    }
}

let focusedWin: AXUIElement? =
    (axAttr(appEl, kAXFocusedWindowAttribute) as! AXUIElement?) ??
    (axAttr(appEl, kAXMainWindowAttribute) as! AXUIElement?) ??
    allWins.first

let winTitle = focusedWin.map { cleanLabel(axString($0, kAXTitleAttribute), limit: 100) } ?? (winTitles.first ?? "")

var focusedItem: UIItem? = nil
if let fEl = axAttr(appEl, kAXFocusedUIElementAttribute) as! AXUIElement? {
    focusedItem = makeUIItem(fEl, bx: bx, by: by, bw: bw, bh: bh)
}

let screenRect = CGRect(x: bx, y: by, width: max(1, bw), height: max(1, bh))
var items: [UIItem] = []
var overflowInputs: [UIItem] = []
var seen: Set<String> = []
var tabs: [String] = []
var seenTabs: Set<String> = []
var offscreenAbove = 0
var offscreenBelow = 0
var pageUrl = ""
let startTime = CFAbsoluteTimeGetCurrent()

func maybeRecord(_ el: AXUIElement, role: String, rect: CGRect, clip: CGRect, inWeb: Bool, allowOverflow: Bool = false) {
    let subrole = axString(el, kAXSubroleAttribute)
    let roleDesc = axString(el, kAXRoleDescriptionAttribute)
    let rdLow = roleDesc.lowercased()

    let isInput = role == "AXTextField" || role == "AXSearchField" || role == "AXTextArea" || role == "AXComboBox" || rdLow == "text field" || rdLow == "text entry area" || rdLow == "search field" || rdLow == "search box"
    let isInteractive = isInput || interactiveRoles.contains(role) || subrole == "AXTabButton" || interactiveRoleDescs.contains(rdLow)
    guard isInteractive, rect.width >= 4, rect.height >= 4 else { return }
    if rect.width >= bw * 0.96 && rect.height >= bh * 0.9 { return }

    let center = CGPoint(x: rect.midX, y: rect.midY)
    if !screenRect.contains(center) || !clip.contains(center) {
        if center.y < clip.minY {
            offscreenAbove += 1
        } else if center.y > clip.maxY {
            offscreenBelow += 1
        }
        return
    }

    let label = extractLabel(el, role: role, subrole: subrole)
    guard !label.isEmpty || isInput else { return }

    let rShort = shortRole(role, subrole, roleDesc)
    if !inWeb && (rShort == "tab" || subrole == "AXTabButton") && !label.isEmpty && !seenTabs.contains(label) && tabs.count < 16 {
        seenTabs.insert(label)
        tabs.append(label)
    }

    let nx = max(0, min(1000, Int(((rect.midX - bx) * 1000.0 / max(1, bw)).rounded())))
    let ny = max(0, min(1000, Int(((rect.midY - by) * 1000.0 / max(1, bh)).rounded())))
    let nw = max(1, min(1000, Int((rect.width * 1000.0 / max(1, bw)).rounded())))
    let nh = max(1, min(1000, Int((rect.height * 1000.0 / max(1, bh)).rounded())))
    let dedup = "\(rShort)|\(label)|\(nx / 6)|\(ny / 6)"
    if !seen.contains(dedup) {
        seen.insert(dedup)
        let item = UIItem(r: rShort, t: label.isEmpty ? rShort : label, x: nx, y: ny, w: nw, h: nh)
        if allowOverflow {
            if isInput && overflowInputs.count < 16 {
                overflowInputs.append(item)
            }
        } else {
            items.append(item)
        }
    }
}

func tightenClip(_ clip: CGRect, el: AXUIElement, role: String) -> CGRect {
    guard clippingRoles.contains(role), let r = axRect(el), r.width >= 20, r.height >= 20 else {
        return clip
    }
    let expanded = r.insetBy(dx: -4, dy: -4)
    let inter = clip.intersection(expanded)
    return inter.isNull ? CGRect.zero : inter
}

var webAreas: [(el: AXUIElement, clip: CGRect, area: CGFloat)] = []

// Phase 1: Traverse window chrome, enforce ancestor clipping, collect tabs & locate AXWebArea
if let root = focusedWin {
    let rootClip = tightenClip(screenRect, el: root, role: "AXWindow")
    var queue: [(AXUIElement, Int, CGRect)] = [(root, 0, rootClip)]
    var idx = 0
    let maxChromeNodes = 1100
    let maxChromeItems = 50
    let chromeBudget = 0.16

    while idx < queue.count && idx < maxChromeNodes {
        if (idx & 15) == 0 && (CFAbsoluteTimeGetCurrent() - startTime) > chromeBudget {
            break
        }
        let (el, depth, clip) = queue[idx]
        idx += 1

        let role = axString(el, kAXRoleAttribute)
        if role == "AXMenu" {
            guard let mr = axRect(el), mr.width > 4, mr.height > 4 else { continue }
        }

        if role == "AXWebArea" {
            let webClip = tightenClip(clip, el: el, role: role)
            if !webClip.isEmpty {
                let u = axString(el, "AXURL")
                if pageUrl.isEmpty && !u.isEmpty {
                    pageUrl = cleanLabel(u, limit: 120)
                }
                webAreas.append((el: el, clip: webClip, area: webClip.width * webClip.height))
            }
            continue
        }

        if let rect = axRect(el) {
            maybeRecord(el, role: role, rect: rect, clip: clip, inWeb: false, allowOverflow: items.count >= maxChromeItems)
        }

        if depth < 16 {
            let nextClip = tightenClip(clip, el: el, role: role)
            if nextClip.isEmpty { continue }
            let children = axChildren(el)
            for child in children.prefix(64) {
                queue.append((child, depth + 1, nextClip))
            }
        }
    }
}

// Phase 2: Dedicated traversal inside the largest visible AXWebArea so web UI controls (WhatsApp/YouTube) are never starved by browser chrome
if let mainWeb = webAreas.max(by: { $0.area < $1.area }) {
    var queue: [(AXUIElement, Int, CGRect)] = [(mainWeb.el, 0, mainWeb.clip)]
    var idx = 0
    let maxWebNodes = 5500
    let maxTotalItems = 140
    let totalBudget = 0.55

    while idx < queue.count && idx < maxWebNodes {
        if (idx & 15) == 0 && (CFAbsoluteTimeGetCurrent() - startTime) > totalBudget {
            break
        }
        let (el, depth, clip) = queue[idx]
        idx += 1

        let role = axString(el, kAXRoleAttribute)
        let nodeRect = axRect(el)
        if role == "AXMenu" {
            guard let mr = nodeRect, mr.width > 4, mr.height > 4 else { continue }
        }

        // Prune off-screen containers in scrolled web pages (e.g. YouTube video cards
        // scrolled above or below the viewport) so visible items always get indexed.
        if depth > 0, let r = nodeRect, r.width >= 20, r.height >= 20, !r.intersects(clip) {
            if r.maxY < clip.minY {
                offscreenAbove += 1
            } else if r.minY > clip.maxY {
                offscreenBelow += 1
            }
            continue
        }

        if let r = nodeRect {
            maybeRecord(el, role: role, rect: r, clip: clip, inWeb: true, allowOverflow: items.count >= maxTotalItems)
        }

        if depth < 24 {
            let nextClip: CGRect
            if clippingRoles.contains(role), let r = nodeRect, r.width >= 20, r.height >= 20 {
                let inter = clip.intersection(r.insetBy(dx: -4, dy: -4))
                nextClip = inter.isNull ? CGRect.zero : inter
            } else {
                nextClip = clip
            }
            if nextClip.isEmpty { continue }
            let children = axChildren(el)
            for child in children.prefix(180) {
                queue.append((child, depth + 1, nextClip))
            }
        }
    }
}

if !overflowInputs.isEmpty {
    items.append(contentsOf: overflowInputs)
}

let out = WindowSummary(
    app: target.name,
    pid: target.pid,
    window: winTitle,
    url: pageUrl,
    windows: winTitles,
    tabs: tabs,
    focused: focusedItem,
    offscreenAbove: offscreenAbove,
    offscreenBelow: offscreenBelow,
    elements: items
)
let enc = JSONEncoder()
if let data = try? enc.encode(out), let json = String(data: data, encoding: .utf8) {
    print(json)
}
