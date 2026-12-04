# Rechner: mehrere Computer, ein Bildschirm

Läuft SelfDrive auch auf anderen Computern (ein zweiter Mac, ein Linux-Server…), kannst du alle von einem Bildschirm aus verwalten. Jedes Projekt läuft auf dem Rechner, auf dem sein Code liegt; der Bildschirm ändert nur, welchen Rechner du gerade ansiehst.

## Rechnerauswahl

Über dem Bereich Projekte gibt es die Zeile **RECHNER**. Ein Klick listet die gekoppelten Rechner; wählst du einen aus, wechselt der gesamte Arbeitsbereich (Projekte, Agents, Kanban, Nutzung, System) zu diesem Rechner. Während du einen entfernten Rechner ansiehst, ist die Zeile eingefärbt und zeigt **REMOTE**; auch im Titel des Browser-Tabs steht der Name des Rechners.

Ist der entfernte Rechner nicht erreichbar, erscheint eine Warnung unter der Zeile und oben im Hauptbereich. Sobald die Verbindung steht, aktualisiert sich der Bildschirm automatisch; mit **Zurück zu diesem Rechner** kehrst du jederzeit zurück.

## Zwei Rechner koppeln

1. **Auf beiden Rechnern**: Rechnerauswahl → **Rechner hinzufügen und verwalten…** → **Verbindungen zwischen Rechnern** aktivieren. Wenn sie deaktiviert sind, kann sich kein Rechner verbinden.
2. Auf dem hinzuzufügenden Rechner auf **Kopplungscode erstellen** drücken. Es erscheint ein einmaliger Code, der 10 Minuten gültig ist (z. B. `K7M-Q3X`).
3. Auf dem anderen Rechner im Bereich **Rechner hinzufügen** diesen Rechner suchen, den Code eingeben, **Koppeln**.

Die Kopplung gilt in beide Richtungen: Beide Rechner sehen sich gegenseitig in der Liste. Ist ein Rechner vom anderen aus nicht erreichbar (z. B. keine Internetadresse), ist die Kopplung einseitig, und das Fenster weist darauf hin.

## Verbindungsweg

| Weg | Wann | Was nötig ist |
|---|---|---|
| **Tailscale** (empfohlen) | Wenn die Rechner im selben Tailscale-Konto sind | Tailscale muss auf beiden Rechnern aktiv sein. **SelfDrive-Instanzen im Netzwerk finden** findet sie von selbst. |
| **Internet** | Ein Rechner ohne Tailscale | Eine **https**-Adresse des Zielrechners, die über deinen eigenen Tunnel (z. B. Cloudflare Tunnel) bereitgestellt wird. Sie wird auf diesem Rechner im Feld **Internetadresse** eingetragen. |

Beim Tailscale-Weg öffnet SelfDrive nur auf der Tailscale-Adresse dieses Rechners (`100.x.y.z:1881`) einen eigenen Port; durch ihn laufen nur Anfragen zwischen Rechnern, ins Internet wird kein Port geöffnet. Beim Internet-Weg wird einfaches `http` abgelehnt.

## SelfDrive auf einem neuen Rechner installieren

Auf einem Rechner ohne SelfDrive kannst du es von hier aus mit einem einzigen Befehl installieren: **Auf neuem Rechner installieren** →
Befehl auf dem neuen Rechner ausführen → nach der Installation wird automatisch gekoppelt. Schritt für Schritt: [Installation auf einem neuen Rechner](12-yeni-makineye-kurulum.md).

## Terminal auf einem Rechner

Rechnerauswahl → **… Terminal…** (oder im Menü **⋯** des Projekts → **Terminal in diesem Projekt…**) öffnet eine echte Shell auf
dem angezeigten Rechner; das funktioniert auch auf entfernten Rechnern. Auf einem Server öffnet sich das Terminal unter dem
Benutzer, unter dem SelfDrive läuft (bei der Installation `selfdrive`, nicht root).

- Das Schließen des Fensters beendet das Terminal nicht: Öffnest du es wieder, kommt dieselbe Sitzung samt Verlauf. Höchstens 8 Terminals pro Rechner.
- **Neues Terminal** öffnet im Home-Ordner; mit **anderer Ordner…** kannst du es im Ordner eines Projekts öffnen. "Terminal in diesem Projekt…"
  zeigt ein bereits in diesem Ordner offenes Terminal, sonst öffnet es ein neues.
- **×** in der Liste schließt das Terminal (der darin laufende Prozess wird ebenfalls beendet).
- Startet SelfDrive auf dem Rechner neu (z. B. durch ein Update), werden die Terminals geschlossen. Ein Rechner mit offenen
  Terminals wird mit **Aktualisieren** nicht aktualisiert.

## Agent-Tools und Anmeldung

Rechnerauswahl → Fenster **Agent-Tools** zeigt für den angezeigten Rechner, ob Claude Code, Codex und opencode installiert sind,
in welcher Version und ob eine Anmeldung besteht.

- **Installieren / Aktualisieren / Entfernen:** Das Tool wird von npm in SelfDrives eigenen Ordner (`~/.selfdrive/tools`) installiert.
  Vorher wird das Paket bei npm abgefragt: Ist es als veraltet markiert, wird es nicht installiert; wurde es lange nicht
  veröffentlicht, gibt es eine Warnung.
- **Anmelden:** Der eigene Anmeldeablauf des Tools öffnet sich auf diesem Rechner in einem echten Terminal, das du im Browser
  siehst. So kannst du dein Abo auch auf einem Server aktivieren, vor dem du nicht sitzt. Codex meldet sich mit einem Gerätecode
  an (Link + Code); Claude Code und opencode zeigen einen Link, nach der Bestätigung fügst du den Code ins Terminal ein. Die
  Anmeldedaten bleiben auf diesem Rechner.

## Gemeinsames Projekt: dasselbe Projekt auf zwei Rechnern

Ein durchgehendes Beispiel (Installation, Anmeldung, Repo-Zugriff, Verbinden, täglicher Ablauf): [Gemeinsames Projekt auf zwei Rechnern](13-iki-makine-ortak-proje.md).

Ist dasselbe Git-Repo auf beiden Rechnern als Projekt geöffnet, kannst du die beiden verbinden; zum Beispiel arbeiten dann auf
dem Mac und auf dem Server getrennte Agent-Teams an derselben Anwendung.

**Verbinden:** Menü **⋯** des Projekts → **Gemeinsames Projekt (mit anderem Rechner)…**. Das Fenster listet Projekte auf gekoppelten
Rechnern, die dasselbe Repo verwenden (gleiche Remote-Adresse oder gleicher erster Commit); wähle den **Hauptrechner** und klicke
**Verbinden**. Im verbundenen Projekt erscheint in der Werkzeugleiste ein kleines Abzeichen (auf dem Hauptrechner ein Merge-Symbol,
auf dem anderen ein Branch-Symbol).

**Regeln:**
- Der Code fließt über das gemeinsame **Remote-Repo (origin)**.
- Der Nicht-Hauptrechner arbeitet nur auf `sd/<rechner>/<thema>`-Branches und pusht seinen Branch nach origin; **nach main kann er
  nicht pushen** (SelfDrive setzt dort einen Git-Hook; gibt es schon einen anderen Hook, bleibt er unberührt und SelfDrive meldet das).
- Der Manager des Hauptrechners mergt diese Branches **nach Freigabe durch den Prüfer** in main; bei Konflikten fragt er dich.
- SelfDrive holt auf dem Hauptrechner alle paar Minuten origin ab und meldet neue Branches, neue Commits, Merges und Löschungen
  an den Manager.

**Postfach:** Über dem Tab Kommunikation erscheint die Auswahl **Auf diesem Rechner / Zwischen Rechnern**. In der Ansicht zwischen Rechnern:
- Links die **Threads**: Titel, letzte Nachricht und wessen Antwort erwartet wird ("Antwort erwartet: hier" in Gelb).
  Tabs **Offen** und **Archiv**; die Suche durchsucht Titel und Nachrichten.
- Rechts die **Zeitleiste** des gewählten Threads: wer (Rechner + Rolle) wem geschrieben hat, ob Nachricht, Anfrage oder Antwort, Git-Ereignisse.
- Unten das Eingabefeld: **An:** (Manager, Entwickler oder Prüfer des anderen Rechners) und **Antwort / Anfrage**.
- Ist ein Thread erledigt: **Schließen** — er wandert auf beiden Rechnern ins Archiv; mit einem Klick wieder zu öffnen. Die Ereignisse
  eines Branches sammeln sich in dessen eigenem Thread; wird der Branch in main gemergt, schließt sich der Thread automatisch.

Ist der andere Rechner gerade aus, bleibt die Nachricht hier als "wartet auf Zustellung" und wird automatisch gesendet, sobald er an ist.

Auch die Agents nutzen dieses Postfach (`shared_mail_send`, `shared_mail_list`, `shared_mail_close`); eine Anfrage vom anderen
Rechner erreicht den zuständigen Agent mit Thread und Absender in der Überschrift.

## Sicherheit

- Ohne den Code kann niemand koppeln; nach 5 Fehlversuchen wird der Code ungültig.
- Zwei gekoppelte Rechner verbinden sich über ein langes, zufälliges Token. Jeder Rechner speichert vom selbst ausgegebenen Token nur die Prüfsumme (Hash).
- Ein gekoppelter Rechner kann dich mit vollen Rechten verwalten (einschließlich Agents starten und Nachrichten senden). Kopple nur deine eigenen Rechner.
- Ein gekoppelter Rechner kann deine Rechnerliste nicht verwalten: Er kann keinen Kopplungscode erzeugen und keinen neuen Rechner hinzufügen.
- Dein Browser verbindet sich nie direkt mit einem anderen Rechner; die Anfragen laufen über das SelfDrive, vor dem du sitzt. Dein Anmeldepasswort bleibt auf dem Rechner.
- **Entfernen** löscht die Kopplung auf beiden Seiten (ist der andere Rechner an, wird er benachrichtigt). Projekte bleiben unberührt. Die
  diesem Rechner über "Von Git-Adresse" gegebenen GitHub-Deploy-Keys werden ebenfalls aus GitHub gelöscht; welche Repos das sind, steht im Bestätigungsfenster.

## Gut zu wissen

- Die SelfDrive-Versionen auf beiden Rechnern müssen dasselbe Protokoll sprechen; sind sie inkompatibel, wird das beim Koppeln gemeldet.
- Die Agents eines Projekts auf verschiedene Rechner zu verteilen (Manager auf einem, Entwickler auf dem anderen) gibt es noch nicht; jedes Projekt läuft auf einem Rechner.

Weiter: [Installation auf einem neuen Rechner](12-yeni-makineye-kurulum.md)
