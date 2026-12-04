// SelfDrive menu bar app: an icon next to the clock with a project summary, alerts as notifications,
// pause/resume, and start/stop of the SelfDrive daemon. Talks only to the daemon's local API
// (/api/local, token in ~/.selfdrive/local-token). Build: menubar/build.sh
import AppKit
import ServiceManagement
import UserNotifications

let dataDir = ProcessInfo.processInfo.environment["SELFDRIVE_HOME"].map { URL(fileURLWithPath: $0) }
    ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".selfdrive")

// MARK: - Model (shape of GET /api/local/summary)

struct Agent: Decodable { let role: String; let state: String; let stateTr: String; let activity: String }
struct Tasks: Decodable { let open: Int; let doing: Int; let review: Int; let blocked: Int; let done: Int }
struct Alert: Decodable { let id: Int; let role: String; let need: String; let reason: String; let createdAt: Double }
struct ProjectSummary: Decodable {
    let id: String; let name: String; let running: Bool; let hold: String?; let autopilot: Bool
    let agents: [Agent]; let tasks: Tasks; let alerts: [Alert]
}
struct SystemSample: Decodable { let cpu: Double; let memUsedMb: Double; let memTotalMb: Double; let pressure: Int; let agentsCpu: Double }
struct UsageWindow: Decodable { let label: String; let usedPercent: Double; let resetsAt: Double? }
struct ProviderUsage: Decodable { let name: String; let windows: [UsageWindow]; let limitedUntil: Double?; let loginExpiresAt: Double? }
struct Summary: Decodable { let pid: Int; let caffeinated: Bool; let projects: [ProjectSummary]; let system: SystemSample?; let usage: [ProviderUsage]? }
struct DaemonInfo: Decodable {
    let pid: Int; let port: Int; let node: String; let args: [String]; let cwd: String
    let env: [String: String]; let log: String
}

let roleTr = ["manager": "Yönetici", "developer": "Yazılımcı", "auditor": "Denetçi"]

func readDaemonInfo() -> DaemonInfo? {
    guard let data = try? Data(contentsOf: dataDir.appendingPathComponent("daemon.json")) else { return nil }
    return try? JSONDecoder().decode(DaemonInfo.self, from: data)
}

// MARK: - App

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate, UNUserNotificationCenterDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    var summary: Summary?
    var online = false
    /** The port answers HTTP but not our local API (an older SelfDrive, or the token is missing). */
    var answersButNoLocal = false
    var stopping = false
    var seenAlerts = Set<Int>()
    var seenHolds = [String: String]()
    var firstPoll = true
    var timer: Timer?
    let defaults = UserDefaults.standard

    var port: Int { readDaemonInfo()?.port ?? Int(ProcessInfo.processInfo.environment["SELFDRIVE_PORT"] ?? "") ?? 1881 }
    var baseURL: String { "http://127.0.0.1:\(port)" }
    var notificationsOn: Bool {
        get { defaults.object(forKey: "notifications") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "notifications") }
    }

    func applicationDidFinishLaunching(_ n: Notification) {
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu
        setIcon(symbol: "steeringwheel", badge: nil, dim: true)
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        poll()
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.poll() }
    }

    // MARK: icon

    func setIcon(symbol: String, badge: String?, dim: Bool) {
        guard let button = item.button else { return }
        let img = NSImage(systemSymbolName: symbol, accessibilityDescription: "SelfDrive")
            ?? NSImage(systemSymbolName: "car", accessibilityDescription: "SelfDrive")
        img?.isTemplate = true
        button.image = img
        button.imagePosition = .imageLeading
        button.title = badge.map { " \($0)" } ?? ""
        button.appearsDisabled = dim
    }

    func refreshIcon() {
        guard online, let s = summary else { return setIcon(symbol: "steeringwheel", badge: nil, dim: true) }
        let alerts = s.projects.reduce(0) { $0 + $1.alerts.count }
        let working = s.projects.contains { $0.agents.contains { $0.state == "working" || $0.state == "starting" } }
        let held = s.projects.contains { $0.hold != nil }
        let symbol = alerts > 0 ? "exclamationmark.triangle.fill" : held && !working ? "pause.circle" : working ? "steeringwheel.circle.fill" : "steeringwheel"
        setIcon(symbol: symbol, badge: alerts > 0 ? "\(alerts)" : nil, dim: false)
    }

    // MARK: network

    func request(_ method: String, _ path: String, done: ((Data?, Int) -> Void)? = nil) {
        // Without a token the request still goes out: a 401/404 tells "running, but no menu support" from "not running".
        let token = (try? String(contentsOf: dataDir.appendingPathComponent("local-token"), encoding: .utf8)) ?? ""
        guard let url = URL(string: baseURL + "/api/local" + path) else { done?(nil, 0); return }
        var req = URLRequest(url: url, timeoutInterval: 4)
        req.httpMethod = method
        req.setValue(token.trimmingCharacters(in: .whitespacesAndNewlines), forHTTPHeaderField: "x-selfdrive-local")
        if method == "POST" { req.setValue("application/json", forHTTPHeaderField: "content-type"); req.httpBody = Data("{}".utf8) }
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            DispatchQueue.main.async { done?(data, code) }
        }.resume()
    }

    func poll() {
        request("GET", "/summary") { [weak self] data, code in
            guard let self else { return }
            let wasOnline = self.online
            if code == 200, let data, let s = try? JSONDecoder().decode(Summary.self, from: data) {
                self.online = true
                self.summary = s
                self.notifyChanges(s)
                self.firstPoll = false
            } else {
                self.online = false
                self.summary = nil
                self.answersButNoLocal = code != 0
                if wasOnline && !self.stopping { self.notify(title: "SelfDrive kapandı", body: "Sunucuya ulaşılamıyor. Menüden yeniden başlatabilirsin.", project: nil) }
            }
            if self.online { self.stopping = false }
            self.refreshIcon()
        }
    }

    // MARK: notifications

    func notifyChanges(_ s: Summary) {
        for p in s.projects {
            for a in p.alerts where !seenAlerts.contains(a.id) {
                seenAlerts.insert(a.id)
                if !firstPoll { notify(title: "\(p.name): \(roleTr[a.role] ?? a.role) seni bekliyor", body: a.need, project: p.id) }
            }
            let prev = seenHolds[p.id]
            if !firstPoll, prev != p.hold {
                if p.hold == "paused" { notify(title: "\(p.name) duraklatıldı", body: "Ajanlar güvenli bir noktada durdu.", project: p.id) }
            }
            seenHolds[p.id] = p.hold
        }
    }

    func notify(title: String, body: String, project: String?) {
        guard notificationsOn else { return }
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = String(body.prefix(240))
        c.sound = .default
        if let project { c.userInfo = ["project": project] }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        openBrowser(project: response.notification.request.content.userInfo["project"] as? String)
        done()
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .sound])
    }

    // MARK: menu

    func menuWillOpen(_ m: NSMenu) { rebuild() }

    func add(_ title: String, _ action: Selector? = nil, to m: NSMenu? = nil, obj: Any? = nil, enabled: Bool = true, symbol: String? = nil) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: action, keyEquivalent: "")
        it.target = self
        it.representedObject = obj
        it.isEnabled = action != nil && enabled
        if let symbol { it.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
        (m ?? menu).addItem(it)
        return it
    }

    func info(_ title: String, to m: NSMenu? = nil, symbol: String? = nil) {
        let it = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        it.isEnabled = false
        if let symbol { it.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
        (m ?? menu).addItem(it)
    }

    func rebuild() {
        menu.removeAllItems()
        if !online && answersButNoLocal {
            info("SelfDrive çalışıyor ama menü desteği yok", symbol: "exclamationmark.circle")
            info("Sunucunun bir kez yeniden başlatılması gerekiyor (yeni sürüm)")
            menu.addItem(.separator())
            _ = add("SelfDrive'ı tarayıcıda aç", #selector(openMain), symbol: "safari")
            footer()
            return
        }
        guard online, let s = summary else {
            info(stopping ? "SelfDrive kapanıyor…" : "SelfDrive kapalı", symbol: "circle")
            menu.addItem(.separator())
            _ = add("SelfDrive'ı başlat", #selector(startDaemon), enabled: readDaemonInfo() != nil && !stopping, symbol: "play.fill")
            if readDaemonInfo() == nil { info("Bir kez terminalden başlatılması gerekiyor (pnpm dev / start)") }
            footer()
            return
        }
        info("SelfDrive çalışıyor · :\(port)\(s.caffeinated ? " · Mac uyanık" : "")", symbol: "steeringwheel")
        if let sys = s.system {
            let pressure = [2: " · bellek uyarı", 4: " · bellek KRİTİK"][sys.pressure] ?? ""
            info(String(format: "CPU %%%.0f · RAM %.1f / %.0f GB%@ · ajanlar %%%.0f", sys.cpu, sys.memUsedMb / 1024, sys.memTotalMb / 1024, pressure, sys.agentsCpu), symbol: "gauge.with.dots.needle.33percent")
        }
        for u in s.usage ?? [] where !u.windows.isEmpty {
            let parts = u.windows.map { "\($0.label.lowercased()) %\(Int($0.usedPercent))" }.joined(separator: " · ")
            let limited = (u.limitedUntil ?? 0) > Date().timeIntervalSince1970 * 1000 ? " · LİMİT DOLDU" : ""
            info("\(u.name): \(parts)\(limited)", symbol: limited.isEmpty ? "chart.bar" : "exclamationmark.octagon")
        }
        if let exp = s.usage?.compactMap({ $0.loginExpiresAt }).min(), exp - Date().timeIntervalSince1970 * 1000 < 4 * 86_400_000 {
            let f = DateFormatter(); f.locale = Locale(identifier: "tr_TR"); f.dateFormat = "d MMM HH:mm"
            info("Claude oturumu \(f.string(from: Date(timeIntervalSince1970: exp / 1000)))'de bitiyor — claude auth login", symbol: "key")
        }
        menu.addItem(.separator())

        let ordered = s.projects.sorted { a, b in
            func rank(_ p: ProjectSummary) -> Int { p.alerts.count > 0 ? 0 : p.agents.contains { $0.state != "stopped" } ? 1 : 2 }
            return rank(a) < rank(b)
        }
        for p in ordered.prefix(20) { projectItem(p) }
        if s.projects.isEmpty { info("Henüz proje yok") }

        menu.addItem(.separator())
        _ = add("SelfDrive'ı tarayıcıda aç", #selector(openMain), symbol: "safari")
        _ = add("Güvenli yeniden başlat…", #selector(safeRestart), symbol: "arrow.clockwise.circle")
        _ = add("SelfDrive'ı durdur…", #selector(stopDaemon), symbol: "stop.circle")
        footer()
    }

    func projectItem(_ p: ProjectSummary) {
        let live = p.agents.contains { $0.state != "stopped" }
        let working = p.agents.contains { $0.state == "working" || $0.state == "starting" }
        let state = p.hold == "pausing" ? "duraklatılıyor" : p.hold == "paused" ? "duraklatıldı" : working ? "çalışıyor" : live ? "boşta" : "kapalı"
        let alert = p.alerts.isEmpty ? "" : " · ⚠︎ \(p.alerts.count)"
        let symbol = !p.alerts.isEmpty ? "exclamationmark.triangle.fill" : p.hold != nil ? "pause.circle" : working ? "circle.fill" : live ? "circle.dotted" : "circle"
        let top = add("\(p.name) — \(state) · \(p.tasks.open) açık iş\(alert)", #selector(noop), symbol: symbol)
        let sub = NSMenu()
        sub.autoenablesItems = false
        for a in p.alerts {
            _ = add("⚠︎ \(roleTr[a.role] ?? a.role): \(String(a.need.prefix(80)))", #selector(openProject(_:)), to: sub, obj: p.id)
        }
        if !p.alerts.isEmpty { sub.addItem(.separator()) }
        for a in p.agents {
            let act = a.activity.isEmpty ? a.stateTr : "\(a.stateTr) — \(a.activity)"
            info("\(roleTr[a.role] ?? a.role): \(String(act.prefix(90)))", to: sub, symbol: a.state == "working" ? "bolt.fill" : a.state == "waiting" ? "hand.raised.fill" : a.state == "stopped" ? "moon.zzz" : "checkmark.circle")
        }
        info("Görevler: \(p.tasks.doing) yapılıyor · \(p.tasks.review) incelemede · \(p.tasks.blocked) engelli · \(p.tasks.done) bitti", to: sub, symbol: "checklist")
        if !p.autopilot && live { info("Otopilot kapalı", to: sub, symbol: "airplane") }
        sub.addItem(.separator())
        _ = add("Tarayıcıda aç", #selector(openProject(_:)), to: sub, obj: p.id, symbol: "safari")
        if live {
            if p.hold != nil { _ = add("Devam et", #selector(unhold(_:)), to: sub, obj: p.id, symbol: "play.fill") }
            else { _ = add("Duraklat", #selector(hold(_:)), to: sub, obj: p.id, symbol: "pause.fill") }
            _ = add("Ajanları kapat", #selector(closeProject(_:)), to: sub, obj: p.id, symbol: "power")
        } else {
            _ = add("Aç (ajanları başlat)", #selector(runProject(_:)), to: sub, obj: p.id, symbol: "play.fill")
        }
        top.submenu = sub
    }

    func footer() {
        menu.addItem(.separator())
        let n = add("Bildirimler", #selector(toggleNotifications))
        n.state = notificationsOn ? .on : .off
        let l = add("Girişte başlat", #selector(toggleLogin))
        l.state = SMAppService.mainApp.status == .enabled ? .on : .off
        _ = add("Menü uygulamasından çık", #selector(quit))
    }

    // MARK: actions

    @objc func noop() {}
    @objc func openMain() { openBrowser(project: nil) }
    @objc func openProject(_ s: NSMenuItem) { openBrowser(project: s.representedObject as? String) }
    func openBrowser(project: String?) {
        // before the first password: the one-time setup code goes along (only this user can read the file)
        let code = (try? String(contentsOf: dataDir.appendingPathComponent("setup-code"), encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let hash = code.isEmpty ? "" : "#kurulum=\(code)"
        if let url = URL(string: baseURL + "/" + (project.map { "?project=\($0)" } ?? "") + hash) { NSWorkspace.shared.open(url) }
    }
    func projectAction(_ s: NSMenuItem, _ verb: String) {
        guard let id = s.representedObject as? String else { return }
        request("POST", "/projects/\(id)/\(verb)") { [weak self] data, code in
            if code != 200 { self?.showError("İşlem yapılamadı", String(data: data ?? Data(), encoding: .utf8) ?? "HTTP \(code)") }
            self?.poll()
        }
    }
    @objc func hold(_ s: NSMenuItem) { projectAction(s, "hold") }
    @objc func unhold(_ s: NSMenuItem) { projectAction(s, "unhold") }
    @objc func runProject(_ s: NSMenuItem) { projectAction(s, "run") }
    @objc func closeProject(_ s: NSMenuItem) {
        if confirm("Ajanlar kapatılsın mı?", "Oturumlar ve bekleyen mesajlar saklanır; Aç ile kaldığı yerden açılır.", "Kapat") { projectAction(s, "pause") }
    }

    @objc func safeRestart() {
        guard confirm("Güvenli yeniden başlatma", "Projeler duraklatılır, ajanlar elindeki adımı bitirir; SelfDrive yeniden başlar ve ajanlar kaldıkları yerden devam eder.", "Başlat") else { return }
        stopping = true
        request("POST", "/safe-restart") { [weak self] _, code in
            if code != 200 { self?.stopping = false; self?.showError("Başlatılamadı", "HTTP \(code)") }
        }
    }

    @objc func stopDaemon() {
        guard confirm("SelfDrive durdurulsun mu?", "Tüm ajanlar kapatılır (oturumlar saklanır). Sonra bu menüden yeniden başlatabilirsin.", "Durdur") else { return }
        let pid = summary?.pid
        stopping = true
        request("POST", "/shutdown") { _, _ in }
        // If it has not gone in 15 s, offer to kill it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self, let pid, kill(pid_t(pid), 0) == 0 else { self?.stopping = false; return }
            if self.confirm("SelfDrive kapanmadı", "Süreç (pid \(pid)) 15 saniyedir kapanmıyor. Zorla sonlandırılsın mı? Ajan süreçleri yarıda kalabilir.", "Zorla kapat") {
                kill(pid_t(pid), SIGKILL)
            }
            self.stopping = false
        }
    }

    @objc func startDaemon() {
        guard let d = readDaemonInfo() else { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: d.node)
        p.arguments = d.args
        p.currentDirectoryURL = URL(fileURLWithPath: d.cwd)
        var env = ProcessInfo.processInfo.environment
        for (k, v) in d.env where !v.isEmpty { env[k] = v }
        env["SELFDRIVE_PORT"] = String(d.port)
        p.environment = env
        FileManager.default.createFile(atPath: d.log, contents: nil, attributes: nil)
        if let log = FileHandle(forWritingAtPath: d.log) {
            log.seekToEndOfFile()
            p.standardOutput = log
            p.standardError = log
        }
        p.standardInput = FileHandle.nullDevice
        do { try p.run() } catch { showError("Başlatılamadı", error.localizedDescription) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.poll() }
    }

    @objc func toggleNotifications() { notificationsOn.toggle() }
    @objc func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch { showError("Girişte başlatma ayarlanamadı", error.localizedDescription) }
    }
    @objc func quit() { NSApp.terminate(nil) }

    func confirm(_ title: String, _ text: String, _ ok: String) -> Bool {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.addButton(withTitle: ok)
        a.addButton(withTitle: "Vazgeç")
        return a.runModal() == .alertFirstButtonReturn
    }

    func showError(_ title: String, _ text: String) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.runModal()
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
