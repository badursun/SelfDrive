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
struct Summary: Decodable { let pid: Int; let caffeinated: Bool; let projects: [ProjectSummary]; let system: SystemSample?; let usage: [ProviderUsage]?; let uiLanguage: String? }
struct DaemonInfo: Decodable {
    let pid: Int; let port: Int; let node: String; let args: [String]; let cwd: String
    let env: [String: String]; let log: String; let root: String?
}

// MARK: - Language
// The interface language SelfDrive was set to (sent with the summary, remembered while it is off); messages come from
// the same catalogs as the web UI: i18n/locales/<lang>.json, keyed by the Turkish text.
var uiLang: String = UserDefaults.standard.string(forKey: "uiLanguage")
    ?? (["tr", "en", "de", "es", "ru"].first { Locale.preferredLanguages.first?.hasPrefix($0) == true } ?? "en")
var catalogs: [String: [String: Any]] = [:]
func catalog(_ lang: String) -> [String: Any] {
    if let c = catalogs[lang] { return c }
    guard let root = readDaemonInfo()?.root,
          let d = try? Data(contentsOf: URL(fileURLWithPath: root).appendingPathComponent("i18n/locales/\(lang).json")),
          let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
    catalogs[lang] = j
    return j
}
func setUiLang(_ l: String?) {
    guard let l, l != uiLang else { return }
    uiLang = l
    UserDefaults.standard.set(l, forKey: "uiLanguage")
}
func L(_ key: String, _ vars: [String: Any] = [:]) -> String {
    var s = key
    if uiLang != "tr" {
        for lang in [uiLang, "en"] {
            let v = catalog(lang)[key]
            if let v = v as? String, !v.isEmpty { s = v; break }
            if let o = v as? [String: String] { s = ((vars["n"] as? Int) == 1 ? o["one"] : nil) ?? o["other"] ?? key; break }
        }
    }
    for (k, v) in vars { s = s.replacingOccurrences(of: "{\(k)}", with: "\(v)") }
    return s
}
func roleName(_ r: String) -> String { ["manager": L("Yönetici"), "developer": L("Yazılımcı"), "auditor": L("Denetçi")][r] ?? r }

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
                setUiLang(s.uiLanguage)
                self.notifyChanges(s)
                self.firstPoll = false
            } else {
                self.online = false
                self.summary = nil
                self.answersButNoLocal = code != 0
                if wasOnline && !self.stopping { self.notify(title: L("SelfDrive kapandı"), body: L("Sunucuya ulaşılamıyor. Menüden yeniden başlatabilirsin."), project: nil) }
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
                if !firstPoll { notify(title: L("{project}: {role} seni bekliyor", ["project": p.name, "role": roleName(a.role)]), body: a.need, project: p.id) }
            }
            let prev = seenHolds[p.id]
            if !firstPoll, prev != p.hold {
                if p.hold == "paused" { notify(title: L("{project} duraklatıldı", ["project": p.name]), body: L("Ajanlar güvenli bir noktada durdu."), project: p.id) }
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
            info(L("SelfDrive çalışıyor ama menü desteği yok"), symbol: "exclamationmark.circle")
            info(L("Sunucunun bir kez yeniden başlatılması gerekiyor (yeni sürüm)"))
            menu.addItem(.separator())
            _ = add(L("SelfDrive'ı tarayıcıda aç"), #selector(openMain), symbol: "safari")
            footer()
            return
        }
        guard online, let s = summary else {
            info(stopping ? L("SelfDrive kapanıyor…") : L("SelfDrive kapalı"), symbol: "circle")
            menu.addItem(.separator())
            _ = add(L("SelfDrive'ı başlat"), #selector(startDaemon), enabled: readDaemonInfo() != nil && !stopping, symbol: "play.fill")
            if readDaemonInfo() == nil { info(L("Bir kez terminalden başlatılması gerekiyor ({cmd})", ["cmd": "pnpm dev / start"])) }
            footer()
            return
        }
        info(L("SelfDrive çalışıyor") + " · :\(port)" + (s.caffeinated ? " · " + L("Mac uyanık") : ""), symbol: "steeringwheel")
        if let sys = s.system {
            let pressure = [2: " · " + L("bellek uyarı"), 4: " · " + L("bellek KRİTİK")][sys.pressure] ?? ""
            info(String(format: "CPU %%%.0f · RAM %.1f / %.0f GB%@ · %@ %%%.0f", sys.cpu, sys.memUsedMb / 1024, sys.memTotalMb / 1024, pressure, L("ajanlar"), sys.agentsCpu), symbol: "gauge.with.dots.needle.33percent")
        }
        for u in s.usage ?? [] where !u.windows.isEmpty {
            let parts = u.windows.map { "\(L($0.label).lowercased()) %\(Int($0.usedPercent))" }.joined(separator: " · ")
            let limited = (u.limitedUntil ?? 0) > Date().timeIntervalSince1970 * 1000 ? " · " + L("LİMİT DOLDU") : ""
            info("\(u.name): \(parts)\(limited)", symbol: limited.isEmpty ? "chart.bar" : "exclamationmark.octagon")
        }
        if let exp = s.usage?.compactMap({ $0.loginExpiresAt }).min(), exp - Date().timeIntervalSince1970 * 1000 < 4 * 86_400_000 {
            let f = DateFormatter(); f.locale = Locale(identifier: uiLang); f.dateFormat = "d MMM HH:mm"
            info(L("Claude oturumu {time} tarihinde bitiyor", ["time": f.string(from: Date(timeIntervalSince1970: exp / 1000))]) + " — claude auth login", symbol: "key")
        }
        menu.addItem(.separator())

        let ordered = s.projects.sorted { a, b in
            func rank(_ p: ProjectSummary) -> Int { p.alerts.count > 0 ? 0 : p.agents.contains { $0.state != "stopped" } ? 1 : 2 }
            return rank(a) < rank(b)
        }
        for p in ordered.prefix(20) { projectItem(p) }
        if s.projects.isEmpty { info(L("Henüz proje yok")) }

        menu.addItem(.separator())
        _ = add(L("SelfDrive'ı tarayıcıda aç"), #selector(openMain), symbol: "safari")
        _ = add(L("Güvenli yeniden başlat…"), #selector(safeRestart), symbol: "arrow.clockwise.circle")
        _ = add(L("SelfDrive'ı durdur…"), #selector(stopDaemon), symbol: "stop.circle")
        footer()
    }

    func projectItem(_ p: ProjectSummary) {
        let live = p.agents.contains { $0.state != "stopped" }
        let working = p.agents.contains { $0.state == "working" || $0.state == "starting" }
        let state = p.hold == "pausing" ? L("duraklatılıyor") : p.hold == "paused" ? L("duraklatıldı") : working ? L("çalışıyor") : live ? L("boşta") : L("kapalı")
        let alert = p.alerts.isEmpty ? "" : " · ⚠︎ \(p.alerts.count)"
        let symbol = !p.alerts.isEmpty ? "exclamationmark.triangle.fill" : p.hold != nil ? "pause.circle" : working ? "circle.fill" : live ? "circle.dotted" : "circle"
        let top = add("\(p.name) — \(state) · " + L("{n} açık iş", ["n": p.tasks.open]) + alert, #selector(noop), symbol: symbol)
        let sub = NSMenu()
        sub.autoenablesItems = false
        for a in p.alerts {
            _ = add("⚠︎ \(roleName(a.role)): \(String(a.need.prefix(80)))", #selector(openProject(_:)), to: sub, obj: p.id)
        }
        if !p.alerts.isEmpty { sub.addItem(.separator()) }
        for a in p.agents {
            let act = a.activity.isEmpty ? a.stateTr : "\(a.stateTr) — \(a.activity)"
            info("\(roleName(a.role)): \(String(act.prefix(90)))", to: sub, symbol: a.state == "working" ? "bolt.fill" : a.state == "waiting" ? "hand.raised.fill" : a.state == "stopped" ? "moon.zzz" : "checkmark.circle")
        }
        info(L("Görevler: {doing} yapılıyor · {review} incelemede · {blocked} engelli · {done} bitti", ["doing": p.tasks.doing, "review": p.tasks.review, "blocked": p.tasks.blocked, "done": p.tasks.done]), to: sub, symbol: "checklist")
        if !p.autopilot && live { info(L("Otopilot kapalı"), to: sub, symbol: "airplane") }
        sub.addItem(.separator())
        _ = add(L("Tarayıcıda aç"), #selector(openProject(_:)), to: sub, obj: p.id, symbol: "safari")
        if live {
            if p.hold != nil { _ = add(L("Devam et"), #selector(unhold(_:)), to: sub, obj: p.id, symbol: "play.fill") }
            else { _ = add(L("Duraklat"), #selector(hold(_:)), to: sub, obj: p.id, symbol: "pause.fill") }
            _ = add(L("Ajanları kapat"), #selector(closeProject(_:)), to: sub, obj: p.id, symbol: "power")
        } else {
            _ = add(L("Aç (ajanları başlat)"), #selector(runProject(_:)), to: sub, obj: p.id, symbol: "play.fill")
        }
        top.submenu = sub
    }

    func footer() {
        menu.addItem(.separator())
        let n = add(L("Bildirimler"), #selector(toggleNotifications))
        n.state = notificationsOn ? .on : .off
        let l = add(L("Girişte başlat"), #selector(toggleLogin))
        l.state = SMAppService.mainApp.status == .enabled ? .on : .off
        _ = add(L("Menü uygulamasından çık"), #selector(quit))
    }

    // MARK: actions

    @objc func noop() {}
    @objc func openMain() { openBrowser(project: nil) }
    @objc func openProject(_ s: NSMenuItem) { openBrowser(project: s.representedObject as? String) }
    func openBrowser(project: String?) {
        // before the first password: the one-time setup code goes along (only this user can read the file)
        let code = (try? String(contentsOf: dataDir.appendingPathComponent("setup-code"), encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let hash = code.isEmpty ? "" : "#setup=\(code)"
        if let url = URL(string: baseURL + "/" + (project.map { "?project=\($0)" } ?? "") + hash) { NSWorkspace.shared.open(url) }
    }
    func projectAction(_ s: NSMenuItem, _ verb: String) {
        guard let id = s.representedObject as? String else { return }
        request("POST", "/projects/\(id)/\(verb)") { [weak self] data, code in
            if code != 200 { self?.showError(L("İşlem yapılamadı"), String(data: data ?? Data(), encoding: .utf8) ?? "HTTP \(code)") }
            self?.poll()
        }
    }
    @objc func hold(_ s: NSMenuItem) { projectAction(s, "hold") }
    @objc func unhold(_ s: NSMenuItem) { projectAction(s, "unhold") }
    @objc func runProject(_ s: NSMenuItem) { projectAction(s, "run") }
    @objc func closeProject(_ s: NSMenuItem) {
        if confirm(L("Ajanlar kapatılsın mı?"), L("Oturumlar ve bekleyen mesajlar saklanır; Aç ile kaldığı yerden açılır."), L("Kapat")) { projectAction(s, "pause") }
    }

    @objc func safeRestart() {
        guard confirm(L("Güvenli yeniden başlatma"), L("Projeler duraklatılır, ajanlar elindeki adımı bitirir; SelfDrive yeniden başlar ve ajanlar kaldıkları yerden devam eder."), L("Başlat")) else { return }
        stopping = true
        request("POST", "/safe-restart") { [weak self] _, code in
            if code != 200 { self?.stopping = false; self?.showError(L("Başlatılamadı"), "HTTP \(code)") }
        }
    }

    @objc func stopDaemon() {
        guard confirm(L("SelfDrive durdurulsun mu?"), L("Tüm ajanlar kapatılır (oturumlar saklanır). Sonra bu menüden yeniden başlatabilirsin."), L("Durdur")) else { return }
        let pid = summary?.pid
        stopping = true
        request("POST", "/shutdown") { _, _ in }
        // If it has not gone in 15 s, offer to kill it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self, let pid, kill(pid_t(pid), 0) == 0 else { self?.stopping = false; return }
            if self.confirm(L("SelfDrive kapanmadı"), L("Süreç (pid {pid}) 15 saniyedir kapanmıyor. Zorla sonlandırılsın mı? Ajan süreçleri yarıda kalabilir.", ["pid": pid]), L("Zorla kapat")) {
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
        do { try p.run() } catch { showError(L("Başlatılamadı"), error.localizedDescription) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.poll() }
    }

    @objc func toggleNotifications() { notificationsOn.toggle() }
    @objc func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch { showError(L("Girişte başlatma ayarlanamadı"), error.localizedDescription) }
    }
    @objc func quit() { NSApp.terminate(nil) }

    func confirm(_ title: String, _ text: String, _ ok: String) -> Bool {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.addButton(withTitle: ok)
        a.addButton(withTitle: L("Vazgeç"))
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
