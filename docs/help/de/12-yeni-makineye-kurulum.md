# Installation auf einem neuen Rechner

Du installierst SelfDrive mit einem einzigen Befehl aus deinem laufenden SelfDrive heraus auf einem anderen Computer oder Server.
Nach der Installation wird der neue Rechner mit deinem gekoppelt und erscheint in der Rechnerauswahl.

## Voraussetzungen

| Wo | Was |
|---|---|
| **Quellrechner** (auf dem SelfDrive läuft) | Verbindungen zwischen Rechnern **aktiviert**; Tailscale aktiv; ein Release-Paket bereit (siehe unten). |
| **Neuer Rechner** | macOS oder Linux (x64/arm64, glibc — Ubuntu, Debian, Fedora…). Im selben Tailscale-Konto und aktiv. `curl` und `tar`. |

Auf dem neuen Rechner werden Node.js, Compiler oder npm **nicht benötigt**; das Installationsprogramm bringt sein eigenes Node mit.
Systeme auf musl-Basis wie Alpine werden nicht unterstützt.

## Schritt für Schritt

**1. Release-Paket vorbereiten (auf dem Quellrechner, einmalig).** Im SelfDrive-Ordner:

```
pnpm release
```

Es nimmt nur committeten Code; es erzeugt Pakete mit fertigen Abhängigkeiten für macOS, Linux x64 und Linux arm64 (die
Linux-Pakete werden mit Docker gebaut, das dauert ein paar Minuten). Führe es erneut aus, wann immer du SelfDrive aktualisierst.

**2. Installationsbefehl holen.** Rechnerauswahl → **Rechner hinzufügen und verwalten…** → **Auf neuem Rechner installieren** → **Installationsbefehl erstellen**.
Es erscheint ein Befehl wie dieser (30 Minuten gültig):

```
curl -fsSL http://100.x.y.z:1881/mesh/install/… | sh
```

Sitzt du nicht vor dem Rechner oder hat er kein Passwort, liefert `selfdrive invite` im Terminal denselben Befehl.

**3. Befehl auf dem neuen Rechner ausführen.**

- **Linux-Server:** als `root` (`sudo -i` oder SSH als root). Das Installationsprogramm legt einen Systembenutzer namens `selfdrive` an
  und führt SelfDrive unter ihm aus; die Agents laufen **niemals als root**. Daten liegen unter `/var/lib/selfdrive/.selfdrive`.
- **Mac oder dein eigenes Linux-Konto:** mit deinem eigenen Benutzer (nicht root). Daten liegen unter `~/.selfdrive`.

Das Installationsprogramm erledigt der Reihe nach Folgendes und schreibt jeden Schritt auf den Bildschirm:

1. Erkennt die Plattform und holt die Versionsinfo.
2. Lädt Node.js von nodejs.org und das SelfDrive-Paket vom Quellrechner herunter; vergleicht die **SHA-256-Prüfsummen** beider mit
   den Werten in der Versionsinfo. Stimmen sie nicht, bricht es ab, ohne etwas zu installieren.
3. Installiert und startet als Dienst (macOS: launchd, Linux: systemd). Startet beim Hochfahren automatisch und nach einem Absturz neu.
4. Aktiviert die Verbindungen zwischen Rechnern und **koppelt** sich mit dem Quellrechner.

In der letzten Zeile steht `✓ SelfDrive … installed` und `Paired: …`.

**4. Den neuen Rechner nutzen.** Wähle auf dem Quellrechner in der Rechnerauswahl den neuen Rechner; die Ansicht wechselt zu ihm. Du
musst auf dem neuen Rechner kein eigenes Passwort setzen: Du verwaltest ihn vom Quellrechner aus über die Kopplung. Wenn du willst,
kannst du das Passwort dieses Rechners später über den einmaligen Link aus `selfdrive setup-link` festlegen; da nur das Konto,
unter dem SelfDrive läuft, den Code lesen kann, kann niemand sonst auf diesem Rechner vor dir ein Passwort setzen.

- **Agent-Tools:** Rechnerauswahl → **… Agent-Tools…**. Installiere dort Claude Code, Codex oder opencode.
- **Anmelden:** im selben Fenster **Anmelden**; der Anmeldeablauf des Tools öffnet sich auf diesem Rechner, und du siehst ihn in deinem
  Browser. So aktivierst du dein Abo; die Anmeldedaten bleiben auf diesem Rechner.
- **Projekt:** Jedes Projekt läuft auf dem Rechner, auf dem sein Code liegt. Das Fenster Neues Projekt zeigt die Ordner dieses Rechners
  und beginnt im **Projektordner**: `~/Developer/projects`, falls vorhanden, sonst `~/selfdrive-projects` (auf einem Linux-Server
  `/var/lib/selfdrive/selfdrive-projects`). Gibst du nur einen Namen ein, ohne einen Ordner zu wählen, wird das Projekt in diesem
  Ordner mit einem eigenen Unterordner angelegt.

## Befehle auf dem neuen Rechner

| Befehl | Was er tut |
|---|---|
| `selfdrive status` | Version, Dienst, läuft es |
| `selfdrive logs` | verfolgt das Log |
| `selfdrive restart` / `stop` / `start` | verwaltet den Dienst |
| `selfdrive pair-code` | 10-Minuten-Kopplungscode für diesen Rechner (um ihn von einem anderen Rechner aus hinzuzufügen) |
| `selfdrive invite` | Installationsbefehl von diesem Rechner für einen weiteren Rechner |
| `selfdrive setup-link` | zeigt den einmaligen Link für das erste Passwort erneut an |
| `selfdrive reset-password` | löscht das Passwort, meldet alle Sitzungen ab und liefert einen Link für ein neues Passwort |
| `selfdrive rollback` | kehrt zur vorherigen Version zurück |
| `selfdrive uninstall` | entfernt Dienst und Programm (die Daten bleiben) |

## Deinstallation

Auf diesem Rechner in einem Terminal (unter Linux als `root` oder mit `sudo`):

```
selfdrive uninstall
```

Stoppt und entfernt den Dienst, löscht das Programm und sein eigenes Node.js. **Die Daten bleiben** (Projekte, Kopplungen, Agent-Tools
und deren Anmeldungen): `~/.selfdrive` (auf einem Linux-Server `/var/lib/selfdrive/.selfdrive`). Willst du auch sie löschen, führe die
Zeile `rm -rf …` aus, die der Befehl am Ende ausgibt. Unter Linux bleibt auch der vom Installationsprogramm angelegte Benutzer; um
ihn vollständig zu löschen: `sudo userdel -r selfdrive` (zusammen mit Home-Ordner, den Projekten darin und den SSH-Schlüsseln).

Entferne den Rechner auch aus der Liste der anderen Rechner: auf dem Hauptrechner Rechner → in der Zeile dieses Rechners der
**Papierkorb**. Dabei werden auch die ihm über SelfDrive gegebenen GitHub-Deploy-Keys aus GitHub gelöscht (welche Repos das sind,
steht im Bestätigungsfenster).

## Aktualisierung

Bereite auf dem Quellrechner mit `pnpm release` das neue Paket vor. Im Fenster Rechner erscheint in der Zeile eines gekoppelten
Rechners mit anderer Version **Aktualisieren**: Ein Klick lässt diesen Rechner das Paket herunterladen, die Prüfsumme verifizieren,
auf die neue Version wechseln und neu starten, und die Zeile zeigt dann die neue Version. Ein Rechner mit laufenden Agents wird nicht
aktualisiert (pausiere zuerst das Projekt). Ändert sich mit einem Paket die Node-Version, führe den Installationsbefehl auf dem Rechner
erneut aus. Daten, Kopplungen, installierte Agent-Tools und Anmeldungen bleiben erhalten; die vorherige Version wird für
`selfdrive rollback` aufbewahrt.

## Wenn etwas schiefgeht

- **"Prüfsumme stimmt nicht"**: Die heruntergeladene Datei ist beschädigt oder verändert. Es wurde nichts installiert; versuche es
  erneut, und wenn es so bleibt, führe auf dem Quellrechner `pnpm release` noch einmal aus.
- **"dieser Einrichtungslink ist ungültig oder abgelaufen"**: Die 30 Minuten sind vorbei; hol dir einen neuen Befehl.
- **"127.0.0.1:1881 is in use"**: Auf diesem Rechner nutzt bereits ein SelfDrive (oder etwas anderes) diesen Port.
  Bei einem Update stoppt das Installationsprogramm seinen eigenen Dienst; andernfalls gib mit `SELFDRIVE_PORT=1882` einen anderen Port an.
- **Kopplung hat nicht geklappt**: Die Installation ist trotzdem fertig. Kopple manuell über das Fenster Rechner; auf dem neuen Rechner
  liefert `selfdrive pair-code` den Code.
- **Details**: `selfdrive logs` (unter macOS und bei Benutzerinstallation `~/.selfdrive/daemon.log`; auf einem als root installierten Linux-Server das Systemlog: `sudo journalctl -u selfdrive`).

Weiter: [Gemeinsames Projekt auf zwei Rechnern](13-iki-makine-ortak-proje.md)
