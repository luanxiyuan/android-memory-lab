import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var service: Process?
    var serviceURL: URL?
    var output = Data()
    var stopping = false
    var language = UserDefaults.standard.string(forKey: "MemoryLabLanguage") ?? "zh"
    func l(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let next = message.body as? String, ["zh", "en"].contains(next) else { return }
        language = next
        UserDefaults.standard.set(next, forKey: "MemoryLabLanguage")
        configureMenus()
        window.title = l("Android Memory Lab · Android 内存验证台", "Android Memory Lab")
    }
    func configureMenus() {
        let menu = NSMenu()
        let appItem = NSMenuItem()
        menu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: l("退出 Android Memory Lab", "Quit Android Memory Lab"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        let edit = NSMenuItem(title: l("编辑", "Edit"), action: nil, keyEquivalent: "")
        edit.submenu = NSMenu(title: l("编辑", "Edit"))
        for (zh, en, action, key) in [("撤销", "Undo", "undo:", "z"), ("剪切", "Cut", "cut:", "x"), ("复制", "Copy", "copy:", "c"), ("粘贴", "Paste", "paste:", "v"), ("全选", "Select All", "selectAll:", "a")] {
            edit.submenu?.addItem(withTitle: l(zh, en), action: Selector(action), keyEquivalent: key)
        }
        menu.addItem(edit)
        NSApp.mainMenu = menu
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let identifier = Bundle.main.bundleIdentifier,
           let other = NSRunningApplication.runningApplications(withBundleIdentifier: identifier).first(where: { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }) {
            other.activate(options: [.activateIgnoringOtherApps])
            NSApp.terminate(nil)
            return
        }
        configureMenus()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "language")
        webView = WKWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 960), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = l("Android Memory Lab · Android 内存验证台", "Android Memory Lab")
        window.minSize = NSSize(width: 1000, height: 740)
        window.center()
        window.delegate = self
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        webView.loadHTMLString("<html><meta charset='utf-8'><body style='font:16px -apple-system;padding:50px;color:#28513e'>\(l("正在启动本地采集服务…", "Starting local capture service…"))</body></html>", baseURL: nil)
        startService()
    }
    func fail(_ message: String) {
        let alert = NSAlert()
        alert.messageText = l("无法启动内存验证台", "Could not start Memory Lab")
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
    func startService() {
        let env = ProcessInfo.processInfo.environment
        let bundledNode = Bundle.main.resourceURL?.appendingPathComponent("runtime/node").path
        let candidates = [env["MEMORY_LAB_NODE"], bundledNode, "/opt/homebrew/bin/node", "/usr/local/bin/node"]
        var node = candidates.compactMap { $0 }.first { FileManager.default.isExecutableFile(atPath: $0) }
        if node == nil {
            let lookup = Process()
            let pipe = Pipe()
            lookup.executableURL = URL(fileURLWithPath: "/bin/zsh")
            lookup.arguments = ["-lc", "command -v node"]
            lookup.standardOutput = pipe
            do {
                try lookup.run()
                let result = pipe.fileHandleForReading.readDataToEndOfFile()
                lookup.waitUntilExit()
                let path = String(decoding: result, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                if FileManager.default.isExecutableFile(atPath: path) { node = path }
            } catch {}
        }
        guard let nodePath = node, let resources = Bundle.main.resourceURL else {
            fail(l("需要 Node.js 20 或以上。请安装 Node.js LTS，或使用 MEMORY_LAB_NODE 指定 node 路径。", "Node.js 20+ is required. Install Node.js LTS or set MEMORY_LAB_NODE to the node executable."))
            return
        }
        let process = Process()
        let pipe = Pipe()
        var environment = env
        environment["PORT"] = "0"
        environment["MEMORY_LAB_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        environment["MEMORY_LAB_DATA"] = env["MEMORY_LAB_DATA"] ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("AndroidMemoryLab/runs").path
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
        process.environment = environment
        process.executableURL = URL(fileURLWithPath: nodePath)
        process.arguments = [resources.appendingPathComponent("app/src/server.mjs").path]
        process.standardOutput = pipe
        process.standardError = pipe
        service = process
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.output.append(chunk)
                if self.serviceURL == nil {
                    let text = String(decoding: self.output, as: UTF8.self)
                    if let range = text.range(of: "http://127\\.0\\.0\\.1:[0-9]+", options: .regularExpression), let url = URL(string: String(text[range])) {
                        self.serviceURL = url
                        self.webView.load(URLRequest(url: url))
                    }
                }
            }
        }
        process.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.stopping { NSApp.reply(toApplicationShouldTerminate: true) }
                else { self.fail(self.l("本地服务意外退出：\n", "Local service exited unexpectedly:\n") + String(decoding: self.output.suffix(4000), as: UTF8.self)) }
            }
        }
        do { try process.run() } catch { fail(error.localizedDescription) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let process = service, process.isRunning else { return .terminateNow }
        if stopping { return .terminateLater }
        stopping = true
        process.terminate()
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard serviceURL != nil, let snapshotPath = ProcessInfo.processInfo.environment["MEMORY_LAB_VERIFY_SCREENSHOT"] else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
            guard let self = self else { return }
            self.webView.evaluateJavaScript("document.body.innerText") { value, error in
                print("NATIVE_LANGUAGE:", self.language, "TITLE:", self.window.title)
                print("NATIVE_RENDERED:", value ?? error?.localizedDescription ?? "No result")
                self.webView.takeSnapshot(with: nil) { image, error in
                    if let tiff = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]) {
                        do { try png.write(to: URL(fileURLWithPath: snapshotPath)); print("NATIVE_SNAPSHOT:", snapshotPath) } catch { print(error) }
                    } else { print("SNAPSHOT_FAILED:", error?.localizedDescription ?? "unknown") }
                    NSApp.terminate(nil)
                }
            }
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = l("请确认操作", "Confirm action")
        alert.informativeText = message
        alert.addButton(withTitle: l("继续", "Continue"))
        alert.addButton(withTitle: l("取消", "Cancel"))
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        if url.scheme == "about" || (url.host == "127.0.0.1" && url.port == serviceURL?.port) { decisionHandler(.allow) }
        else { decisionHandler(.cancel) }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.title = l("保存文件", "Save file")
        panel.prompt = l("保存", "Save")
        panel.nameFieldStringValue = suggestedFilename
        completionHandler(panel.runModal() == .OK ? panel.url : nil)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.host == "127.0.0.1", url.port == serviceURL?.port, url.path.hasPrefix("/artifacts/") { NSWorkspace.shared.open(url) }
        return nil
    }
}
let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
