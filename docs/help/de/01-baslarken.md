# Erste Schritte

SelfDrive lässt die KI-Coding-Tools auf deinem Computer (Claude Code, Codex, opencode) wie ein Projektteam arbeiten:

- Der **Manager** plant die Arbeit, teilt sie in Aufgaben auf, gibt sie dem Entwickler und prüft das Ergebnis. Mit ihm sprichst du im Chatfenster.
- Der **Entwickler** schreibt den Code in einem echten Terminal. Wenn du willst, kannst du auch selbst direkt ins Terminal schreiben.
- Der **Prüfer** (optional) verifiziert jede als "erledigt" gemeldete Arbeit unabhängig.

Die Agents arbeiten über ein gemeinsames Kanban-Board, wecken sich gegenseitig und kommen auch voran, wenn du nicht da bist.

## Installation

Eine Zeile (macOS oder Linux; sonst wird auf dem Rechner nichts benötigt):

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

Das Installationsprogramm lädt das passende SelfDrive-Paket für deine Plattform und das offizielle Node.js herunter, verifiziert
die Prüfsummen (SHA-256) beider, installiert unter `~/.selfdrive` und startet SelfDrive als Dienst (unter macOS launchd, unter
Linux systemd; startet beim Hochfahren automatisch). Führst du es unter Linux als `root` aus, legt es einen eigenen Benutzer
`selfdrive` an, unter dem SelfDrive läuft. Denselben Befehl später erneut auszuführen aktualisiert SelfDrive; die Daten bleiben erhalten.

Nach der Installation öffnet sich der Browser automatisch (unter Linux wird der Link ins Terminal geschrieben): `http://127.0.0.1:1881/#setup=ABCD-EFGH`.
Dort legst du dein Passwort fest; spätere Anmeldungen (auch über den Tunnel) erfolgen mit diesem Passwort. Der Code im Link ist
einmalig und nur für das Konto lesbar, unter dem SelfDrive läuft: So kann niemand sonst auf diesem Rechner und kein anderes
Programm das Passwort vor dir festlegen. Wenn du den Link verloren hast: `selfdrive setup-link`. Wenn du aus dem Quellcode
startest, steht der Link in der Ausgabe von `pnpm start`.

Nach der Installation im Terminal: `selfdrive status`, `selfdrive logs`, `selfdrive restart`, `selfdrive rollback` (zur
vorherigen Version zurück), `selfdrive uninstall` (deinstallieren; Details: [Installation auf einem neuen Rechner → Deinstallation](12-yeni-makineye-kurulum.md)).

### Aus dem Quellcode

Wenn du mitentwickeln oder das Installationsprogramm nicht verwenden willst (Node.js 24+ und pnpm erforderlich):

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

## Voraussetzungen

- macOS oder Linux (x64/arm64, glibc).
- Mindestens ein Agent-Tool und die Anmeldung bei deinem Konto: `claude`, `codex` oder `opencode`. Ist keins installiert, kannst
  du es im Fenster **Agent-Tools** von SelfDrive installieren und dich anmelden.

Weiter: [Abos und bestehende Sitzungen](02-abonelik-ve-oturumlar.md)
