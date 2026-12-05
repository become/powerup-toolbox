import Cocoa
import Foundation
import WebKit
import PDFKit

class DocumentPrinter: NSObject, WKNavigationDelegate {
    weak var window: NSWindow?
    private var printView: WKWebView?
    private var timeout: DispatchWorkItem?
    private var jobTitle = "文件"
    private(set) var isBusy = false

    func printDocument(_ request: [String: Any]) {
        guard !isBusy else { return }
        jobTitle = request["title"] as? String ?? "文件"
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = true
        info.isVerticallyCentered = false
        info.topMargin = 36
        info.bottomMargin = 36
        info.leftMargin = 36
        info.rightMargin = 36
        isBusy = true

        if let kind = request["kind"] as? String, kind == "pdf" || kind == "image" {
            guard let path = request["path"] as? String else { fail("未指定列印檔案"); return }
            if kind == "pdf" {
                guard let document = PDFDocument(url: URL(fileURLWithPath: path)),
                      !document.isLocked,
                      document.allowsPrinting,
                      let operation = document.printOperation(for: info, scalingMode: .pageScaleToFit, autoRotate: true)
                else { fail("PDF 無法讀取、已加密或不允許列印"); return }
                presentPrintOperation(operation)
            } else {
                guard let image = NSImage(contentsOfFile: path) else { fail("無法讀取圖片"); return }
                let view = NSImageView(frame: NSRect(origin: .zero, size: info.imageablePageBounds.size))
                view.image = image
                view.imageScaling = .scaleProportionallyUpOrDown
                presentPrintOperation(NSPrintOperation(view: view, printInfo: info))
            }
            isBusy = false
            return
        }

        guard let html = request["html"] as? String, !html.isEmpty else { fail("沒有可列印的內容"); return }
        let configuration = WKWebViewConfiguration()
        // A document's scripts must not inherit the toolbox's session or native bridge.
        configuration.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 794, height: 1123), configuration: configuration)
        printView = view
        view.navigationDelegate = self
        let deadline = DispatchWorkItem { [weak self] in self?.fail("列印內容載入逾時，請稍後重試") }
        timeout = deadline
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: deadline)
        view.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === printView else { return }
        timeout?.cancel()
        timeout = nil
        let ready = """
        await Promise.race([
          Promise.all([document.fonts.ready, ...Array.from(document.images, image =>
            image.complete ? Promise.resolve() : new Promise(resolve => {
              image.addEventListener('load', resolve, {once: true});
              image.addEventListener('error', resolve, {once: true});
            }))]),
          new Promise(resolve => setTimeout(resolve, 8000))
        ]);
        """
        webView.callAsyncJavaScript(ready, arguments: [:], in: nil, in: .page) { [weak self, weak webView] _ in
            guard let self = self, let webView = webView, self.printView === webView else { return }
            let info = NSPrintInfo.shared.copy() as! NSPrintInfo
            info.horizontalPagination = .fit
            info.verticalPagination = .automatic
            info.topMargin = 36; info.bottomMargin = 36
            info.leftMargin = 36; info.rightMargin = 36
            self.presentPrintOperation(webView.printOperation(with: info))
            self.printView = nil
            self.isBusy = false
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail("無法準備列印：\(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail("無法準備列印：\(error.localizedDescription)")
    }

    func presentPrintOperation(_ operation: NSPrintOperation) {
        operation.jobTitle = jobTitle
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        operation.run()
    }

    private func fail(_ message: String) {
        timeout?.cancel(); timeout = nil
        printView?.navigationDelegate = nil
        printView?.stopLoading(); printView = nil
        isBusy = false
        let alert = NSAlert()
        alert.messageText = "無法列印"
        alert.informativeText = message
        if let window = window { alert.beginSheetModal(for: window) }
        else { alert.runModal() }
    }
}

class WebDelegateHandler: NSObject, WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "PowerUp Toolbox"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "確定")
        if let win = webView.window {
            alert.beginSheetModal(for: win) { _ in completionHandler() }
        } else {
            alert.runModal()
            completionHandler()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "PowerUp Toolbox"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "確定")
        alert.addButton(withTitle: "取消")
        if let win = webView.window {
            alert.beginSheetModal(for: win) { resp in
                completionHandler(resp == .alertFirstButtonReturn)
            }
        } else {
            let resp = alert.runModal()
            completionHandler(resp == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let openPanel = NSOpenPanel()
        openPanel.allowsMultipleSelection = parameters.allowsMultipleSelection
        openPanel.canChooseDirectories = parameters.allowsDirectories
        openPanel.canChooseFiles = true
        if let win = webView.window {
            openPanel.beginSheetModal(for: win) { resp in
                completionHandler(resp == .OK ? openPanel.urls : nil)
            }
        } else {
            completionHandler(openPanel.runModal() == .OK ? openPanel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.navigationType == .linkActivated,
           let url = navigationAction.request.url,
           let host = url.host?.lowercased(),
           host != "127.0.0.1" && host != "localhost" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewDidClose(_ webView: WKWebView) {
        NSApp.terminate(nil)
    }
}

class NativeAppBridge: NSObject, WKScriptMessageHandler {
    weak var window: NSWindow?
    weak var webView: WKWebView?
    let documentPrinter = DocumentPrinter()

    init(window: NSWindow?, webView: WKWebView?) {
        self.window = window
        self.webView = webView
        documentPrinter.window = window
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        if action == "printDocument" {
            documentPrinter.printDocument(body)
            return
        }

        if action == "pickFolder" || action == "pickFile" {
            let isFolder = (action == "pickFolder")
            let panel = NSOpenPanel()
            panel.title = isFolder ? "選擇要瀏覽的資料夾" : "選擇要開啟的檔案"
            panel.prompt = "選擇"
            panel.canChooseFiles = !isFolder
            panel.canChooseDirectories = isFolder
            panel.allowsMultipleSelection = false
            panel.resolvesAliases = true

            if let currentDir = body["currentDir"] as? String, !currentDir.isEmpty, FileManager.default.fileExists(atPath: currentDir) {
                panel.directoryURL = URL(fileURLWithPath: currentDir)
            } else {
                panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser
            }

            let completion: (NSApplication.ModalResponse) -> Void = { [weak self] resp in
                guard resp == .OK, let selectedUrl = panel.url else { return }
                let path = selectedUrl.path
                let escaped = path.replacingOccurrences(of: "\\", with: "\\\\")
                                  .replacingOccurrences(of: "'", with: "\\'")
                let js = isFolder
                    ? "if (typeof loadDirectory === 'function') { loadDirectory('\(escaped)', null, true); }"
                    : "if (typeof loadDirectory === 'function') { loadDirectory('\(escaped)', '\(escaped)', true); }"
                DispatchQueue.main.async {
                    self?.webView?.evaluateJavaScript(js, completionHandler: nil)
                }
            }

            if let win = self.window {
                panel.beginSheetModal(for: win, completionHandler: completion)
            } else {
                panel.begin(completionHandler: completion)
            }
        }
    }
}

class NativeToolboxWebView: WKWebView {
    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        self.registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        self.registerForDraggedTypes([.fileURL])
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        let pboard = sender.draggingPasteboard
        if pboard.canReadItem(withDataConformingToTypes: [NSPasteboard.PasteboardType.fileURL.rawValue]) {
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let pboard = sender.draggingPasteboard
        if let urls = pboard.readObjects(forClasses: [NSURL.self], options: nil) as? [URL], let firstUrl = urls.first {
            let path = firstUrl.path
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: path, isDirectory: &isDir) {
                let escaped = path.replacingOccurrences(of: "\\", with: "\\\\")
                                  .replacingOccurrences(of: "'", with: "\\'")
                let js = isDir.boolValue
                    ? "if (typeof loadDirectory === 'function') { loadDirectory('\(escaped)', null, true); }"
                    : "if (typeof loadDirectory === 'function') { loadDirectory('\(escaped)', '\(escaped)', true); }"
                self.evaluateJavaScript(js, completionHandler: nil)
                return true
            }
        }
        return super.performDragOperation(sender)
    }

    override func magnify(with event: NSEvent) {
        let delta = event.magnification
        let loc = self.convert(event.locationInWindow, from: nil)
        let cx = loc.x
        let cy = self.bounds.height - loc.y
        let js = "if (typeof handleNativeMagnify === 'function') { handleNativeMagnify(\(delta), \(cx), \(cy)); }"
        self.evaluateJavaScript(js, completionHandler: nil)
    }

    override func scrollWheel(with event: NSEvent) {
        if event.modifierFlags.contains(.command) || event.modifierFlags.contains(.control) {
            let dy = event.scrollingDeltaY
            if abs(dy) > 0.05 {
                let factor = dy > 0 ? 0.05 : -0.05
                let loc = self.convert(event.locationInWindow, from: nil)
                let cx = loc.x
                let cy = self.bounds.height - loc.y
                let js = "if (typeof handleNativeMagnify === 'function') { handleNativeMagnify(\(factor), \(cx), \(cy)); }"
                self.evaluateJavaScript(js, completionHandler: nil)
                return
            }
        }
        super.scrollWheel(with: event)
    }
}

class MainWindowController: NSWindowController, NSWindowDelegate {
    var webView: NativeToolboxWebView!
    var delegateHandler: WebDelegateHandler!
    var nativeBridge: NativeAppBridge!

    convenience init() {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1260, height: 840),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "PowerUp Toolbox"
        window.minSize = NSSize(width: 960, height: 600)
        window.center()
        window.setFrameAutosaveName("PowerUpToolboxMainWindow")

        self.init(window: window)
        window.delegate = self

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let bridge = NativeAppBridge(window: window, webView: nil)
        let userContent = WKUserContentController()
        userContent.addUserScript(WKUserScript(source: "window.powerupNativePrinting = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        userContent.add(bridge, name: "nativeApp")
        config.userContentController = userContent

        self.delegateHandler = WebDelegateHandler()
        self.webView = NativeToolboxWebView(frame: window.contentView!.bounds, configuration: config)
        bridge.webView = self.webView
        self.nativeBridge = bridge

        self.webView.autoresizingMask = [.width, .height]
        self.webView.navigationDelegate = self.delegateHandler
        self.webView.uiDelegate = self.delegateHandler

        window.contentView?.addSubview(self.webView)
    }

    func windowWillClose(_ notification: Notification) {
        NSApp.terminate(nil)
    }
}

class AppDelegate: NSObject, NSApplicationDelegate {
    let port = 18765
    var serverProcess: Process?
    var windowController: MainWindowController?
    var initialTargetFile: String?

    var toolboxRoot: String {
        let devRoot = "/Users/become/Claude/Projects/toolbox"
        if Bundle.main.bundlePath.hasPrefix(devRoot),
           FileManager.default.fileExists(atPath: "\(devRoot)/server.py") {
            return devRoot
        }
        if let resPath = Bundle.main.resourcePath,
           FileManager.default.fileExists(atPath: "\(resPath)/server.py") {
            return resPath
        }
        return devRoot
    }

    func findPython() -> String {
        let candidates = [
            "/usr/bin/python3",
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3"
        ]
        for c in candidates {
            if FileManager.default.isExecutableFile(atPath: c) {
                return c
            }
        }
        return "/usr/bin/python3"
    }

    func ensureServerRunning(completion: @escaping (Bool) -> Void) {
        let checkUrl = URL(string: "http://127.0.0.1:\(port)/api/pending-open")!
        var req = URLRequest(url: checkUrl)
        req.timeoutInterval = 0.3

        URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
            if let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                DispatchQueue.main.async { completion(true) }
                return
            }

            DispatchQueue.main.async {
                guard let self = self else { return }
                self.launchServerProcess()
                self.waitForServerReady(attempt: 0, completion: completion)
            }
        }.resume()
    }

    func launchServerProcess() {
        let root = toolboxRoot
        let pyBin = findPython()
        let task = Process()
        task.executableURL = URL(fileURLWithPath: pyBin)
        task.arguments = ["\(root)/server.py"]
        task.currentDirectoryURL = URL(fileURLWithPath: root)

        let logsDir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/PowerUpToolbox")
        try? FileManager.default.createDirectory(at: logsDir, withIntermediateDirectories: true)
        let logFile = logsDir.appendingPathComponent("server.log")
        if !FileManager.default.fileExists(atPath: logFile.path) {
            FileManager.default.createFile(atPath: logFile.path, contents: nil)
        }
        if let handle = try? FileHandle(forWritingTo: logFile) {
            handle.seekToEndOfFile()
            task.standardOutput = handle
            task.standardError = handle
        }

        task.terminationHandler = { _ in
            DispatchQueue.main.async {
                NSApp.terminate(nil)
            }
        }

        try? task.run()
        self.serverProcess = task
    }

    func waitForServerReady(attempt: Int, completion: @escaping (Bool) -> Void) {
        if attempt >= 45 {
            completion(false)
            return
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) { [weak self] in
            guard let self = self else { return }
            let checkUrl = URL(string: "http://127.0.0.1:\(self.port)/api/pending-open")!
            var req = URLRequest(url: checkUrl)
            req.timeoutInterval = 0.25
            URLSession.shared.dataTask(with: req) { _, resp, _ in
                if let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                    DispatchQueue.main.async { completion(true) }
                } else {
                    self.waitForServerReady(attempt: attempt + 1, completion: completion)
                }
            }.resume()
        }
    }

    func loadAppWindow(targetPath: String?) {
        var urlStr = "http://127.0.0.1:\(port)/"
        if let p = targetPath,
           let encoded = p.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            urlStr += "?path=\(encoded)"
        }
        guard let url = URL(string: urlStr) else { return }

        if windowController == nil {
            windowController = MainWindowController()
        }
        guard let wc = windowController, let win = wc.window else { return }

        wc.webView.load(URLRequest(url: url))
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func openTargetFile(_ path: String) {
        if let wc = windowController, let win = wc.window {
            win.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)

            if let postUrl = URL(string: "http://127.0.0.1:\(port)/api/open-target") {
                var postReq = URLRequest(url: postUrl)
                postReq.httpMethod = "POST"
                postReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
                postReq.httpBody = try? JSONSerialization.data(withJSONObject: ["path": path])
                URLSession.shared.dataTask(with: postReq).resume()
            }

            let escaped = path.replacingOccurrences(of: "\\", with: "\\\\")
                              .replacingOccurrences(of: "'", with: "\\'")
            let js = "if (typeof loadDirectory === 'function') { loadDirectory('\(escaped)', '\(escaped)', true); }"
            wc.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func application(_ sender: NSApplication, openFiles filenames: [String]) {
        guard let file = filenames.first else { return }
        if windowController == nil {
            initialTargetFile = file
        } else {
            openTargetFile(file)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            proc.terminate()
            usleep(100_000)
        }
    }

    @objc func reloadPage() {
        windowController?.webView.reload()
    }

    @objc func openPath() {
        windowController?.webView.evaluateJavaScript("if (typeof openPathDialog === 'function') openPathDialog();", completionHandler: nil)
    }

    @objc func closeCurrentFile() {
        windowController?.webView.evaluateJavaScript("if (typeof closeCurrentFile === 'function') closeCurrentFile();", completionHandler: nil)
    }

    @objc func printCurrentDocument() {
        windowController?.webView.evaluateJavaScript("if (typeof printCurrentDocument === 'function') printCurrentDocument();", completionHandler: nil)
    }

    func setupMainMenu() {
        let mainMenu = NSMenu()

        // 1. Application Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "關於 PowerUp Toolbox", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隱藏 PowerUp Toolbox", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = NSMenuItem(title: "隱藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(withTitle: "全部顯示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "結束 PowerUp Toolbox", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "檔案")
        let openItem = fileMenu.addItem(withTitle: "開啟路徑⋯", action: #selector(AppDelegate.openPath), keyEquivalent: "o")
        openItem.target = self
        let closeItem = fileMenu.addItem(withTitle: "關閉檔案並回到清單", action: #selector(AppDelegate.closeCurrentFile), keyEquivalent: "w")
        closeItem.target = self
        fileMenu.addItem(NSMenuItem.separator())
        let printItem = fileMenu.addItem(withTitle: "列印⋯", action: #selector(AppDelegate.printCurrentDocument), keyEquivalent: "p")
        printItem.target = self
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        // 2. Edit Menu
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "編輯")
        editMenu.addItem(withTitle: "還原", action: #selector(UndoManager.undo), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: #selector(UndoManager.redo), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪下", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷貝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "貼上", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全選", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // 3. View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "顯示")
        viewMenu.addItem(withTitle: "重新載入", action: #selector(AppDelegate.reloadPage), keyEquivalent: "r")
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // 4. Window Menu
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "視窗")
        windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "縮放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(NSMenuItem.separator())
        windowMenu.addItem(withTitle: "關閉視窗", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "")
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()

        if Bundle.main.bundlePath.hasPrefix("/Volumes/") {
            let alert = NSAlert()
            alert.messageText = "提示：正在磁碟映像檔 (DMG) 中執行"
            alert.informativeText = "您目前直接在掛載的 DMG 磁碟映像檔中執行 PowerUp Toolbox。\n\n建議您將 MacToolbox 拖曳複製至「應用程式」(Applications) 資料夾後開啟，以便在更新時能順暢自動替換並重新啟動。"
            alert.alertStyle = .informational
            alert.addButton(withTitle: "我知道了，繼續執行")
            alert.runModal()
        }

        let args = CommandLine.arguments
        if args.count > 1 && !args[1].hasPrefix("-psn") && initialTargetFile == nil {
            initialTargetFile = args[1]
        }

        ensureServerRunning { [weak self] ready in
            guard let self = self else { return }
            self.loadAppWindow(targetPath: self.initialTargetFile)
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
