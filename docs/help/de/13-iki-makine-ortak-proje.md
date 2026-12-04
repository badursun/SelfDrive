# Gemeinsames Projekt auf zwei Rechnern: Schritt für Schritt

Beispiel: Auf deinem Mac läuft ein SelfDrive; du möchtest im selben Projekt ein zweites Team (Manager + Entwickler + Prüfer)
auch auf einem Linux-Server arbeiten lassen. Der Mac wird der **Hauptrechner**: Nur dort wird in main gemergt. Der Server
arbeitet auf seinen eigenen Branches. Beide verwenden dasselbe GitHub-Repo.

## 1. SelfDrive auf dem Server installieren

1. Tailscale muss auf dem Mac und auf dem Server aktiv und im selben Konto sein.
2. Auf dem Mac: Rechnerauswahl → **Rechner hinzufügen und verwalten…** → **Verbindungen zwischen Rechnern** aktivieren.
3. Im selben Fenster **Auf neuem Rechner installieren** → **Installationsbefehl erstellen**. Führe den angezeigten Befehl auf dem Server als `root` aus.
   Am Ende steht `Paired: <Name des Macs>`; der Server erscheint auf dem Mac in der Liste **Gekoppelte Rechner**.

Details: [Installation auf einem neuen Rechner](12-yeni-makineye-kurulum.md). Für spätere Updates brauchst du keinen Befehl: Nach
`pnpm release` auf dem Mac erscheint in der Zeile des Servers **Aktualisieren**.

## 2. Agent-Tools auf dem Server installieren und anmelden

Wechsle in der Rechnerauswahl zum Server (die Ansicht schaltet auf ihn um) → Rechnerauswahl → **<Server>: Agent-Tools…**

1. Klicke neben den Tools, die du nutzen willst, auf **Installieren** (Claude Code, Codex, opencode). SelfDrive installiert sie in seinen eigenen Ordner.
2. Neben jedem Tool **Anmelden**. Das Terminal öffnet sich auf dem Server, du siehst es in deinem Browser; die Anmeldedaten bleiben auf dem Server.

| Tool | Was im Terminal passiert | Was du tust |
|---|---|---|
| **Claude Code** | Ein Link `claude.ai/oauth/authorize…` und die Zeile `Paste code here if prompted >` | Öffne den Link in deinem eigenen Browser, bestätige mit deinem Claude-Konto, füge den erhaltenen Code ins Terminal ein, Enter |
| **Codex** | Die Adresse `https://auth.openai.com/codex/device` und ein 15 Minuten gültiger Code | Öffne die Adresse, melde dich mit deinem ChatGPT-Konto an, gib den Code ein; das Terminal beendet sich von selbst |
| **opencode** | Eine Anbieterliste | Wähle den Anbieter mit den Pfeiltasten, Enter; bei einem Abo den angezeigten Link öffnen, bei einem API-Schlüssel diesen einfügen |

Nach der Anmeldung steht im Tools-Fenster **Angemeldet**. Ein nicht angemeldetes Tool erscheint unter **Für mich** (Glocke unten links)
mit der Schaltfläche **Anmelden**.

## 3. Das Repo auf dem Server als Projekt öffnen (Zugriff automatisch)

Während der Server angezeigt wird: **Neues Projekt** → **Von Git-Adresse** → Repo-Adresse einfügen (`git@github.com:benutzer/repo.git`
oder `https://github.com/benutzer/repo`) → **Klonen und hinzufügen**.

Ist auf deinem Mac die GitHub CLI angemeldet (`gh auth status`; sonst einmal `gh auth login`), steht im Fenster **Zugriff: automatisch**,
und SelfDrive erledigt Folgendes selbst:

1. Der Server erzeugt einen eigenen SSH-Schlüssel für dieses Repo (er hat nur Zugriff auf dieses Repo).
2. Der Mac fügt diesen Schlüssel mit deiner GitHub-Anmeldung als **Deploy-Key mit Schreibrecht** zum Repo hinzu ("SelfDrive · <Server>").
3. Der Server klont das Repo in seinen Projektordner (`/var/lib/selfdrive/selfdrive-projects/<repo>`); die Agents können ihre
   Branches von hier aus pushen.

Du musst dich weder bei GitHub anmelden noch Schlüssel kopieren. Ist der Planungsassistent angehakt, schalte ihn aus: Das Projekt ist auf dem Mac bereits geplant.

- Du brauchst Admin-Rechte für das Repo (um einen Deploy-Key hinzuzufügen).
- Meldest du dich bei gh ab (oder entziehst gh die Berechtigung), werden die von gh hinzugefügten Deploy-Keys auch aus GitHub gelöscht.
- **Repos außerhalb von GitHub / ohne gh:** Kopiere den Schlüssel im selben Fenster aus dem Bereich **SSH-Schlüssel dieses Rechners** und
  füge ihn selbst zum Repo hinzu (GitHub: Settings → Deploy keys → Add, "Allow write access"), dann klonen.

## 4. Die beiden Projekte verbinden

In der Rechnerauswahl **Zurück zu diesem Rechner** (zum Mac) → das Projekt auf dem Mac öffnen → **⋯** → **Gemeinsames Projekt (mit anderem Rechner)…**

- Im Bereich **Dasselbe Repo auf anderen Rechnern** erscheint das Projekt auf dem Server (gleiche Remote-Adresse oder gleicher erster Commit).
- **Hauptrechner: dieser Rechner (hier wird gemergt)** wählen → **Verbinden**.

In den Werkzeugleisten beider Seiten erscheint ein Abzeichen. Die Agents auf dem Server arbeiten jetzt nur noch auf
`sd/<Server>/…`-Branches; ein Push nach main wird durch einen Git-Hook verhindert.

## 5. Täglicher Ablauf

- **Arbeit vergeben:** Arbeit für den Server schreibst du dem dortigen Manager, nachdem du die Ansicht auf den Server umgestellt hast
  (oder trägst sie dort ins Kanban ein). Der Entwickler des Servers öffnet pro Aufgabe einen Branch `sd/<Server>/<thema>`, committet und pusht ihn.
- **Der Mac erfährt davon:** Der Mac holt das Repo alle paar Minuten ab; neue Branches und Commits werden dem Manager des Macs gemeldet
  und landen unter Kommunikation → **Zwischen Rechnern** im Thread dieses Branches.
- **Mergen:** Der Manager des Macs lässt den Branch vom Prüfer prüfen; besteht er, mergt er in main und pusht. Sobald der Branch
  gemergt ist, schließt sich der Thread automatisch, und der Manager des Servers bekommt "gemergt" mitgeteilt. Bei Konflikten wirst du gefragt.
- **Sich austauschen:** Beide Seiten öffnen Threads unter Kommunikation → **Zwischen Rechnern** (eine **Anfrage** wartet auf die Antwort
  der Gegenseite, gelb erscheint "Antwort erwartet: hier"). Auch die Agents nutzen dieses Postfach. Einen erledigten Thread **Schließen**; er
  findet sich im **Archiv**.
- **Überblick:** Die Glocke unten links zeigt alles, was auf beiden Rechnern auf dich wartet, an einer Stelle.

## Tipp: auf dem Server selbst etwas erledigen

Musst du auf dem Server einen Befehl ausführen (z. B. `git status` oder in ein Log schauen), brauchst du kein SSH: Während der Server
angezeigt wird, Menü **⋯** des Projekts → **Terminal in diesem Projekt…**.

## Wenn etwas schiefgeht

- **Server nicht in der Liste / nicht erreichbar:** Ist Tailscale auf beiden Rechnern aktiv? Auf dem Server `selfdrive status`.
- **Klonen meldet "Kein Zugriff auf das Repo":** Hat der automatische Zugriff nicht funktioniert (keine gh-Anmeldung, keine Admin-Rechte am Repo), füge den Schlüssel manuell hinzu.
- **"Du darfst … keinen Deploy-Key hinzufügen":** Gehört das Repo jemand anderem, bitte den Eigentümer um Admin-Rechte oder darum, den Schlüssel hinzuzufügen.
- **"Dasselbe Repo auf anderen Rechnern" ist leer:** Das Repo wurde auf dem Server nicht als Projekt geöffnet, oder die beiden Seiten zeigen auf verschiedene Repos.
- **Der Entwickler des Servers kann nicht nach main pushen:** Das ist so gewollt; es reicht, wenn er seinen Branch pusht.
- **Ich habe mich angemeldet, aber das Tool zeigt immer noch "nicht angemeldet":** Schließ das Tools-Fenster und öffne es wieder (der Status wird neu gelesen).

Weiter: [Fehlerbehebung](14-sorun-giderme.md)
