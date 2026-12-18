import AppKit
import ServiceManagement

let page = URL(string: "http://127.0.0.1:47321/")!
let preferences = UserDefaults.standard

final class PetView: NSView {
    let cat = NSImage(named: "cat")!
    let blink = NSImage(named: "blink")!
    var eyesClosed = false
    var hover = false
    var clicked: (() -> Void)?
    var moved: (() -> Void)?
    private var start = NSPoint.zero
    private var origin = NSPoint.zero
    private var dragged = false
    private var zone: NSTrackingArea?

    override func draw(_ rect: NSRect) {
        NSGraphicsContext.current?.imageInterpolation = .none
        let height = bounds.width * 0.85
        let area = NSRect(x: 0, y: hover ? 5 : 0, width: bounds.width, height: height)
        (eyesClosed ? blink : cat).draw(in: area)
    }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let old = zone { removeTrackingArea(old) }
        let tracking = NSTrackingArea(rect: bounds, options: [.activeAlways, .mouseEnteredAndExited], owner: self)
        addTrackingArea(tracking)
        zone = tracking
    }
    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .pointingHand)
    }
    override func mouseEntered(with event: NSEvent) { hover = true; needsDisplay = true }
    override func mouseExited(with event: NSEvent) { hover = false; needsDisplay = true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {
        start = NSEvent.mouseLocation
        origin = window?.frame.origin ?? .zero
        dragged = false
    }
    override func mouseDragged(with event: NSEvent) {
        let point = NSEvent.mouseLocation
        let dx = point.x - start.x, dy = point.y - start.y
        if !dragged && hypot(dx,dy) < 4 { return }
        dragged = true
        window?.setFrameOrigin(NSPoint(x: origin.x + dx, y: origin.y + dy))
    }
    override func mouseUp(with event: NSEvent) {
        if dragged { moved?() } else { clicked?() }
    }
}

final class ShelfApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var status: NSStatusItem!
    private var window: NSPanel!
    private let pet = PetView()
    private let menu = NSMenu()
    private let showItem = NSMenuItem(title: "显示桌宠", action: #selector(togglePet), keyEquivalent: "")
    private let loginItem = NSMenuItem(title: "登录时启动拾光", action: #selector(toggleLogin), keyEquivalent: "")
    private var server: Process?
    private var starting = false
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        let icon = NSImage(named: "face")
        icon?.size = NSSize(width: 23, height: 18)
        status.button?.image = icon
        status.button?.toolTip = "拾光 · Codex 会话库"
        menu.delegate = self
        menu.addItem(withTitle: "打开会话库", action: #selector(openLibrary), keyEquivalent: "o")
        menu.addItem(.separator())
        menu.addItem(showItem)
        menu.addItem(withTitle: "重置桌宠位置", action: #selector(resetPet), keyEquivalent: "")
        menu.addItem(loginItem)
        menu.addItem(.separator())
        menu.addItem(withTitle: "退出拾光", action: #selector(quit), keyEquivalent: "q")
        for item in menu.items { item.target = self }
        status.menu = menu
        pet.menu = menu
        pet.toolTip = "点击打开拾光 · 拖动换位置 · 右键设置"
        pet.clicked = { [weak self] in self?.openLibrary() }
        pet.moved = { [weak self] in self?.positionPet() }
        window = NSPanel(contentRect: NSRect(x:0, y:0, width:104, height:94),
                         styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.level = .floating
        window.hidesOnDeactivate = false
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        window.contentView = pet
        if let stored = preferences.string(forKey:"position") {
            window.setFrameOrigin(NSPointFromString(stored))
            positionPet()
        } else { resetPet() }
        if !preferences.bool(forKey:"hidden") { window.orderFrontRegardless() }
        Timer.scheduledTimer(withTimeInterval: 5.4, repeats: true) { [weak self] _ in
            guard let self, self.window.isVisible else { return }
            self.pet.eyesClosed = true
            self.pet.needsDisplay = true
            DispatchQueue.main.asyncAfter(deadline: .now()+0.17) {
                self.pet.eyesClosed = false
                self.pet.needsDisplay = true
            }
        }
        startServer()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openLibrary()
        return true
    }
    func applicationDidChangeScreenParameters(_ notification: Notification) {
        if window != nil { positionPet() }
    }
    private func positionPet() {
        let frame = window.frame
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(NSPoint(x:frame.midX,y:frame.midY)) })
        else { resetPet(); return }
        let area = screen.visibleFrame
        let point = NSPoint(x: max(area.minX,min(frame.minX,area.maxX-frame.width)),
                            y: max(area.minY,min(frame.minY,area.maxY-frame.height)))
        window.setFrameOrigin(point)
        preferences.set(NSStringFromPoint(point), forKey:"position")
    }
    @objc private func resetPet() {
        guard let area = NSScreen.screens.first?.visibleFrame else { return }
        let point = NSPoint(x:area.maxX-window.frame.width-22, y:area.minY+42)
        window.setFrameOrigin(point)
        preferences.set(NSStringFromPoint(point), forKey:"position")
        preferences.set(false,forKey:"hidden")
        window.orderFrontRegardless()
    }
    func menuWillOpen(_ menu: NSMenu) {
        showItem.state = window.isVisible ? .on : .off
        loginItem.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }
    @objc private func togglePet() {
        if window.isVisible { window.orderOut(nil) } else { window.orderFrontRegardless() }
        preferences.set(!window.isVisible, forKey:"hidden")
    }
    @objc private func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
            else {
                try SMAppService.mainApp.register()
                if SMAppService.mainApp.status == .requiresApproval {
                    SMAppService.openSystemSettingsLoginItems()
                }
            }
        } catch { alert("无法更改登录设置，请在「系统设置 → 通用 → 登录项」中管理拾光。") }
    }
    private func alert(_ text: String) {
        let alert = NSAlert()
        alert.messageText = "拾光"
        alert.informativeText = text
        alert.runModal()
    }
    private func startServer() {
        if server?.isRunning == true || quitting { return }
        guard let resources = Bundle.main.resourceURL,
              let path = try? String(contentsOf: resources.appendingPathComponent("python-path"), encoding: .utf8),
              FileManager.default.isExecutableFile(atPath: path.trimmingCharacters(in: .whitespacesAndNewlines))
        else {
            alert("找不到构建时使用的 Python，请安装 Python 3.14 后重新运行 make build。")
            return
        }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: path.trimmingCharacters(in: .whitespacesAndNewlines))
        task.currentDirectoryURL = resources
        task.arguments = ["-E", "-s", "-B", "server.py", String(ProcessInfo.processInfo.processIdentifier)]
        task.standardOutput = FileHandle.nullDevice
        task.standardError = FileHandle.nullDevice
        do {
            try task.run()
            server = task
        } catch { alert("无法启动会话库，请检查本机 Python 3.14。") }
    }
    @objc private func openLibrary() {
        guard !starting else { return }
        startServer()
        guard server?.isRunning == true else { return }
        starting = true
        checkService(tries: 24)
    }
    private func checkService(tries: Int) {
        let request = URLRequest(url: page.appendingPathComponent("health"),
                                 cachePolicy:.reloadIgnoringLocalCacheData, timeoutInterval:1)
        URLSession.shared.dataTask(with:request) { data, response, error in
            let valid = data == Data("{\"app\":\"ChatShelf\"}".utf8)
            DispatchQueue.main.async {
                if valid && self.server?.isRunning == true {
                    self.starting = false
                    guard let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") else {
                        self.alert("找不到 Google Chrome，请安装后再打开会话库。")
                        return
                    }
                    NSWorkspace.shared.open([page], withApplicationAt: chrome,
                                            configuration: NSWorkspace.OpenConfiguration()) { _, error in
                        if error != nil {
                            DispatchQueue.main.async { self.alert("无法打开本机 Google Chrome。") }
                        }
                    }
                } else if tries > 0 {
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.2) { self.checkService(tries:tries-1) }
                } else {
                    self.starting = false
                    self.alert("本地会话库启动失败，请检查端口 47321 是否被占用，然后重新打开拾光。")
                }
            }
        }.resume()
    }
    @objc private func quit() { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        if server?.isRunning == true { server?.terminate() }
    }
}
let app = NSApplication.shared
let delegate = ShelfApp()
app.setActivationPolicy(.accessory)
app.delegate = delegate
app.run()
