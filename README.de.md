<p align="center">
  <img src="web/src/assets/self-drive-logo.png" alt="SelfDrive" width="360">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <b>Deutsch</b> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a>
</p>

<p align="center">
  <b>Claude Code, Codex und OpenCode als autonomes KI-Entwicklungsteam betreiben.</b><br>
  Manager, Entwickler und Prüfer auf einem Kanban-Board — unbeaufsichtigt über Nacht, über mehrere Rechner, mit deinen eigenen Abos.
</p>

<p align="center">
  <a href="https://github.com/badursun/SelfDrive/releases/latest"><img alt="Neueste Version" src="https://img.shields.io/github/v/release/badursun/SelfDrive"></a>
  <a href="LICENSE"><img alt="Lizenz: Apache-2.0" src="https://img.shields.io/github/license/badursun/SelfDrive"></a>
  <img alt="macOS und Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-informational">
</p>

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

SelfDrive betreibt KI-Coding-Agenten als kleines Team auf deinem eigenen Rechner. Pro Projekt gibt es einen
**Manager**, der plant und prüft, einen **Entwickler**, der den Code in einem echten Terminal schreibt, und optional
einen unabhängigen **Prüfer**, der fertige Arbeit verifiziert, bevor sie angenommen wird. Sie teilen sich ein
Kanban-Board, wecken einander und arbeiten weiter, während du weg bist. Du verfolgst und steuerst alles im Browser.

<p align="center">
  <img src="docs/assets/selfdrive-board.png" alt="SelfDrive: Manager, Entwickler und Prüfer an einem Kanban-Board" width="900">
</p>

Die Agenten sind die Kommandozeilen-Tools, die du schon nutzt: [Claude Code](https://code.claude.com/docs),
[Codex](https://github.com/openai/codex), [opencode](https://opencode.ai) oder jedes Tool, das das Agent Client
Protocol spricht. Jede Rolle kann ein anderes verwenden, jeweils mit deinem eigenen Abo.

**Sprachen:** Oberfläche, Meldungen des Daemons, die eingebaute Anleitung und die macOS-Menüleisten-App gibt es auf
English, Türkçe, Deutsch, Español und Русский. Die Sprache folgt deinem Browser; ändern kannst du sie unter
Einstellungen → Darstellung oder auf dem Anmeldebildschirm. Die Agenten schreiben dir in der gewählten Sprache.

## Funktionen

**Planung und Board**

- **Assistent für die Projektplanung**: beschreibe, was du willst, wähle einen Stack (vom Manager vorgeschlagen oder
  deinen eigenen); der Manager schreibt die Projektdokumente, legt Phasen und Aufgaben mit Abnahmekriterien aufs Board
  und prüft den Plan auf Konsistenz. Du prüfst, bittest um Änderungen und nimmst an; erst dann beginnt die Arbeit.
- **Manager / Entwickler / Prüfer pro Projekt**, jeweils mit eigenem Tool, Modell, Denkaufwand und Berechtigungsstufe.
  Der Manager spricht mit dir in einem Chat mit vollem Markdown (Tabellen, Links, Aufgabenlisten); der Entwickler
  arbeitet in einem echten Terminal, in das du tippen kannst.
- **Kanban-Board**, das die Agenten über MCP-Tools lesen und schreiben: Phasen (`P01`, `P02`… aus den Titeln), ein
  Limit für parallele Arbeit, Abnahmekriterien als `- [ ]`-Zeilen, Verlauf jeder Bewegung.
- **Wartet auf dich**: eine Liste in der Seitenleiste mit jeder Frage, die deine Antwort braucht, über alle Projekte.
  Nur der Manager schreibt hinein: Entwickler und Prüfer fragen den Manager, der sie selbst beantwortet oder die Frage
  auf die Liste setzt, wenn nur du entscheiden kannst. Jede Frage ist eine blinkende Zeile; anklicken, Antwort
  schreiben, senden. Auch Antworten Stunden später erreichen den Manager mit der Frage, ihrer Begründung und ihrem
  Alter.

**Vertrauen ist gut, Prüfen ist besser**

- **Verifizieren statt vertrauen**: SelfDrive zeichnet auf, was sich während einer Aufgabe geändert hat, führt deine
  „Fertig“-Prüfungen aus und lässt (optional) den Prüfer die Arbeit Kriterium für Kriterium annehmen oder ablehnen.
  Abgelehntes geht mit den Befunden an den Entwickler zurück.
- **Der eigene Browser der Agenten**: Claude- und Codex-Agenten bekommen einen eigenen Headless-Browser (Playwright MCP
  mit Wegwerf-Profil), um Oberflächen mit textuellen Belegen zu prüfen: Accessibility-Snapshot, Konsole, Netzwerk. Er
  berührt nie deinen Browser oder Bildschirm und läuft auch auf Servern ohne Display. Einstellungen → Agenten-Browser
  schaltet ihn ab.
- **Git-Checkpoint pro abgeschlossener Aufgabe** (mit Diff und Rücknahme per Klick) und ein **Morgenbericht** über das
  Geschehene.

**Unbeaufsichtigt**

- **Vollautomatik**: Heartbeats, das Board läuft von Phase zu Phase weiter, eine Sicherung gegen endloses
  Selbst-Aufwecken und ein Watchdog, der hängende Befehle und kritischen Speicherdruck erkennt. Agenten bleiben nie
  einfach stehen: brauchen sie dich, landet die Frage auf deiner Liste, in einer Benachrichtigung und im Morgenbericht.
- **Live-Fortschritt**: was jeder Agent gerade tut, mit laufender Uhr, während das Modell seine Antwort vorbereitet,
  und einem Hinweis, während es seine Unterhaltung verdichtet.
- **Nutzungslimits**: Sitzungs- und Wochennutzung von Claude und Codex live; ist ein Limit erreicht, pausiert das
  Projekt und läuft nach dem Reset von selbst weiter.
- **Ersatz-Agenten**: bis zu vier pro Rolle. Vorübergehende Anbieterfehler werden wiederholt; danach, bei einem
  Nutzungslimit oder einer verlorenen Anmeldung übernimmt der nächste Agent mit einer Übergabenotiz, und der primäre
  kommt nach der Aufgabe zurück. Eine Modellauswahl zeigt Kontext, Reasoning, Listenpreis und ob ein Modell über dein
  Abo oder pro Token läuft.
- **Pause und sicherer Neustart**: die Agenten bringen ihren aktuellen Schritt zu einem sicheren Punkt; SelfDrive
  startet neu und holt sie in denselben Sitzungen zurück. Ändert sich Modell oder Einstellung eines Agenten mitten in
  einer Runde, gilt die Änderung, sobald diese Runde endet.

**Mehrere Rechner**

- **Alle auf einem Bildschirm**: koppele das SelfDrive auf einem anderen Rechner mit einem Einmalcode (über Tailscale
  oder über das Internet mit deinem eigenen https-Tunnel) und schalte den ganzen Arbeitsbereich in der Seitenleiste
  darauf um. Installiere es mit einem Befehl von deinem Rechner aus, aktualisiere es per Klick, öffne dort Terminals,
  installiere die Agenten-Tools und melde sie dort an (die Anmeldung läuft auf jenem Rechner, du siehst sie im
  Browser).
- **Ein Projekt auf zwei Rechnern**: verknüpfe dasselbe Git-Repository auf zwei Rechnern und wähle den Hauptrechner;
  der andere arbeitet auf eigenen Branches und kann main nicht pushen, der Hauptrechner merged, nachdem der Prüfer
  zugestimmt hat. Branch-Änderungen werden beobachtet, und die Rechner sprechen über ein Postfach mit Threads
  (Anfragen, Antworten, durchsuchbares Archiv).
- **Ein Projekt auf einen anderen Rechner verschieben**: Board (Aufgabennummern bleiben), Kommentare, Verlauf, Belege,
  Chat und Checkpoints ziehen mit; die Agenten starten dort frisch mit einer Übergabenotiz (lokale API, siehe unten).
- **Projekte per Git-URL**: ein Repository direkt in den Projektordner eines Rechners klonen; für einen anderen
  Rechner richtet SelfDrive über dein eigenes `gh`-Login einen schreibenden Deploy-Key nur für dieses Repository ein.
- **Für mich**: ein Posteingang (die Glocke) für alles, was auf dich wartet, auf jedem Rechner: Fragen, Pausen,
  blockierte Aufgaben, ablaufende Anmeldungen.

**Und außerdem**

- **Skills**: mitgelieferte, geprüfte Skills (Planung, TDD, systematisches Debugging, Sicherheitsreviews,
  Semgrep/CodeQL, ein Designsystem für Admin-Oberflächen und mehr, siehe [skills/NOTICE.md](skills/NOTICE.md)) plus
  deine eigenen; der Manager schlägt Skills vor, du bestätigst. **Projektdokumente** werden aus `CLAUDE.md` /
  `AGENTS.md` referenziert.
- macOS-**Menüleisten-App** mit Projektübersicht, Hinweisen als Benachrichtigungen, Pause/Fortsetzen, sicherem
  Neustart und Start/Stopp.

## Voraussetzungen

- macOS oder Linux (x64/arm64, glibc) — z. B. ein Server, den du über Tailscale erreichst. Menüleisten-App und
  Schlafverhinderung gibt es nur unter macOS.
- Mindestens ein angemeldetes Agenten-Tool: `claude`, `codex` oder `opencode` (SelfDrive kann sie für dich
  installieren).
- Für den Agenten-Browser auf einem Linux-Server einmalig als root die Systembibliotheken von Chromium:
  `npx playwright install-deps chromium` (Chromium selbst wird beim ersten Gebrauch geladen).
- Nur aus dem Quellcode: Node.js 24 oder neuer und pnpm; die Xcode Command Line Tools für die Menüleisten-App.

## Installation

Der Befehl oben lädt das Release-Paket für deine Plattform und den offiziellen Node.js-Build, prüft beide gegen die
im Release-Manifest festgelegten sha256-Werte, installiert nach `~/.selfdrive` und startet SelfDrive als Dienst
(launchd oder systemd). Sonst wird nichts auf dem Rechner gebraucht. Unter Linux als root legt er einen Benutzer
`selfdrive` an und läuft als dieser. Am Ende öffnet (auf einem Server: druckt) er einen Einmal-Link,
`http://127.0.0.1:1881/#setup=ABCD-EFGH`: öffne ihn **auf diesem Rechner** und wähle ein Passwort. Den Code darin kann
nur das Konto lesen, unter dem SelfDrive läuft; so kann niemand sonst auf dem Rechner das Passwort vor dir setzen.

Der Befehl `selfdrive` verwaltet die Installation:

| Befehl | |
|---|---|
| `selfdrive status` / `logs` / `version` | Zustand, Log, installierte Version |
| `selfdrive start` / `stop` / `restart` | der Dienst |
| `selfdrive update` / `rollback` | neueste Version / zurück zur vorherigen (auch ein erneuter Installer-Lauf aktualisiert) |
| `selfdrive setup-link` | den Einrichtungslink erneut anzeigen |
| `selfdrive reset-password` | zurück zur Ersteinrichtung, wenn das Passwort verloren ist |
| `selfdrive uninstall` | entfernen (deine Projekte bleiben unberührt) |

### Aus dem Quellcode

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

`pnpm start` gibt den Einmal-Link zur Einrichtung aus: öffne ihn **auf demselben Rechner** und wähle ein Passwort.
Spätere Anmeldungen, auch über einen Tunnel, verwenden dieses Passwort. Vergessen: `node scripts/reset-password.mjs`
gibt einen neuen Link aus.

Für die Entwicklung (automatisches Neuladen, Oberfläche auf Port 5317): `pnpm dev`.

Menüleisten-App (optional): `menubar/build.sh --install` baut und öffnet `~/Applications/SelfDrive Menu.app`.

### Auf einem anderen Rechner, von deinem aus

**Rechner → Auf neuem Rechner installieren** liefert einen Einzeiler
(`curl -fsSL http://<tailnet-ip>:1881/mesh/install/<token> | sh`, 30 Minuten gültig). Führe ihn auf dem neuen Rechner
aus: er installiert aus dem Release deines Rechners und koppelt sich am Ende damit. Spätere Updates sind ein Klick
(**Aktualisieren** in der Zeile dieses Rechners).

## Erstes Projekt

1. **Projekt hinzufügen**: einen Ordner wählen oder eine Git-URL einfügen. `CLAUDE.md` / `AGENTS.md` des Projekts
   werden übernommen.
2. Im Kopf jedes Agenten Tool, Modell und Berechtigung wählen. Bypass-Modi führen Befehle ohne Rückfrage aus: nur bei
   Code verwenden, bei dem du dich damit wohlfühlst.
3. **Starten** drücken, dann dem Manager sagen, was gebaut werden soll (oder zuerst den Planungsassistenten den Plan
   schreiben lassen).
4. **Vollautomatik** einschalten, wenn du gehst; das Board läuft weiter, und alles, was dich braucht, landet auf deiner
   Liste **Wartet auf dich**, in einer Benachrichtigung und im Morgenbericht.

Eine Schritt-für-Schritt-Anleitung mit Screenshots ist in die App eingebaut (das Buch-Symbol unten links) und liegt in
[docs/help](docs/help/de/01-baslarken.md): [Deutsch](docs/help/de/01-baslarken.md) ·
[English](docs/help/en/01-baslarken.md) · [Türkçe](docs/help/01-baslarken.md) ·
[Español](docs/help/es/01-baslarken.md) · [Русский](docs/help/ru/01-baslarken.md).

## Daten und Konfiguration

Der gesamte Zustand liegt in `~/.selfdrive/`: die SQLite-Datenbank, der Passwort-Hash, deine eigenen Skills, Logs. In
deine Projekte wird nichts geschrieben außer dem, was die Agenten tun, und – wenn du Projektdokumente hinzufügst –
`docs/agents/` plus ein markierter Block in `CLAUDE.md` / `AGENTS.md`.

| Variable | Standard | |
|---|---|---|
| `SELFDRIVE_PORT` | `1881` | HTTP-Port |
| `SELFDRIVE_HOME` | `~/.selfdrive` | Datenordner |

Eigene Agenten-Tools lassen sich ohne Code in `~/.selfdrive/adapters.json` hinzufügen; siehe
[docs/guide.tr.md](docs/guide.tr.md).

**Lokale API** (für Skripte auf demselben Rechner; nur Loopback, Token in `~/.selfdrive/local-token`, Header
`x-selfdrive-local`): `GET /api/local/summary`, ein Projekt pausieren/fortsetzen/starten,
`POST /api/local/safe-restart`, `POST /api/local/projects/:id/agents/:role/message` und das Verschieben eines Projekts
mit `GET /api/local/projects/:id/export` + `POST /api/local/projects/import` (den Ordner selbst mit rsync oder git
kopieren).

## Sicherheit

- Der Daemon lauscht nur auf `127.0.0.1`. Fernzugriff liegt bei dir (ein Tunnel wie cloudflared oder ngrok); Passwort,
  ein HttpOnly-Sitzungscookie und Same-Origin-Prüfungen schützen ihn.
- Gekoppelte Rechner (opt-in, standardmäßig aus) sprechen über Tailscale auf einem eigenen, an die Tailnet-Adresse
  gebundenen Listener, der nur Rechner-zu-Rechner-Routen bedient, oder über https. Jede Seite speichert nur einen Hash
  des Tokens, das sie ausgestellt hat; ein Peer kann auf der anderen Seite keine Rechner hinzufügen oder entfernen.
- Das erste Passwort kann nur auf dem Rechner selbst gesetzt werden, mit dem Einmal-Link zur Einrichtung.
- Die lokale API akzeptiert nur Loopback-Anfragen mit dem aktuellen Token, geprüft bevor ein Request-Body gelesen wird.
- Ein Agent im Bypass-Modus ist eine Remote-Shell. Setze vor jeden Tunnel eine starke Authentifizierung.

## Projektstruktur

```
server/      Daemon: Orchestrator, Agenten-Adapter, MCP-Server, Watchdog, Berichte
web/         Browser-Oberfläche (React + xterm.js)
menubar/     macOS-Menüleisten-App (Swift)
i18n/        Übersetzungen der Oberfläche (en, de, es, ru; Türkisch ist der Ausgangstext)
skills/      mitgelieferte Skills mit ihren Lizenzen (skills/NOTICE.md)
agent-kit/   der SelfDrive-Skill, der in jeden Agenten geladen wird
tests/       Unit-Tests (tests/unit) und End-to-End-Tests mit Stellvertreter-Agenten (tests/e2e)
docs/        Benutzeranleitung in fünf Sprachen (docs/help/), Screenshots
scripts/     Installer, Release, Passwort-Reset, Übersetzungswerkzeuge
```

## Entwicklung

```bash
pnpm test         # Unit-Tests
pnpm test:e2e     # echte Daemons mit Stellvertreter-Agenten, kein Abo-Verbrauch
pnpm typecheck
pnpm build
pnpm i18n:check   # jeder Oberflächentext übersetzt
```

Für Übersetzer: `pnpm i18n:extract` trägt neue Texte in `i18n/locales/*.json` ein, danach
`node scripts/i18n-validate.mjs`.

Release-Pakete: `pnpm release` baut sie aus dem committeten Code nach `release/` (für die Linux-Pakete wird Docker
gebraucht); `pnpm release:publish` lädt das neueste als GitHub-Release hoch, das der Installer dann verwendet.

## Lizenz

Apache License 2.0 — siehe [LICENSE](LICENSE). Nutzen, ändern, forken, ausliefern; behalte die Datei [NOTICE](NOTICE)
(und ihre Namensnennung) in Kopien und abgeleiteten Werken. Mitgelieferte Skills behalten ihre eigenen Lizenzen
([skills/NOTICE.md](skills/NOTICE.md)).
