# Bildschirmaufbau

![Hauptbildschirm](../img/main.jpg)

| Bereich | Inhalt |
|---|---|
| Links | Projekte, Nutzung (Claude / Codex), System (CPU, Speicher, Festplatte). Ein Klick auf die Überschriften klappt sie ein. |
| Obere Leiste | Starten/Beenden, Pausieren, Projektpfad, Planung, drei Pillen (**Steuerung**, **Rhythmus**, **Schutz**), Warnungen |
| Mitte | Links der **Manager** (Chat), rechts der **Entwickler** (Terminal). Farben: Manager violett, Entwickler orange, Prüfer cyan. |
| Unten | Kanban, Historie, Kommunikation, Subagents, Prozesse, Verlauf, Trigger |
| Rechte Leiste | Prüfer, Verifizierung, Skills, Dokumente, Checkpoints; ganz unten der Wächter |

## Agent-Kopf

Mit einem Klick auf das Rollenetikett wählst du das Tool (Claude Code, Codex…), das Modell und die **Berechtigungs**stufe. Die
Berechtigungsoptionen sind die des jeweiligen Tools:

| Tool | Optionen (von "fragt viel" bis "fragt nie") |
|---|---|
| Claude Code | Ask every time · Accept edits · Plan only · Auto (classifier) · Bypass permissions |
| Codex | Read only (ask) · Workspace write, ask when needed · Workspace write, never ask · Bypass approvals and sandbox |

Die **Bypass**-Optionen fragen nichts; verwende sie nur bei Code, dem du vertraust. Solange eine davon gewählt ist, warnt der
Agent-Kopf mit einem roten Rahmen. Für den Prüfer reicht eine Nur-Lesen-Option.

Weitere Schaltflächen im Kopf: Turn stoppen, Kontext komprimieren, neu starten, beenden, Sitzungen, neue Sitzung.

## Eingabefeld

- **Enter** sendet, **Shift+Enter** fügt eine neue Zeile ein.
- Ist das Feld leer, holt **↑** deine zuletzt gesendeten Nachrichten zurück.
- Ist der Agent beschäftigt, wird deine Nachricht eingereiht und nach seinem Turn zugestellt.

## Bestätigungen

Wenn ein Agent um Erlaubnis bittet oder auf eine Entscheidung von dir wartet, leuchtet der Bildschirmrand auf, ein
Warnfenster öffnet sich und (wenn du es erlaubt hast) kommt eine Desktop-Benachrichtigung. Verschiebst du die Warnung mit
"Später", öffnest du sie über die Glocke in der Werkzeugleiste wieder.

## Die Pillen in der oberen Leiste

Zusammengehörige Einstellungen sitzen in einer Pille. Die Symbole zeigen den Zustand farblich (an: farbig, aus: blass); beim
Darüberfahren (am Telefon beim Antippen) erscheinen Name, kurze Beschreibung und Schalter jeder Einstellung.

| Pille | Inhalt |
|---|---|
| **Steuerung** | Autopilot (Kompass), Vollautomatik (Blitz) |
| **Rhythmus** | Heartbeat (Herz; die Zahl in der Ecke sind Minuten), Trigger (Kalender; die Zahl in der Ecke ist die Anzahl), "Jetzt wecken" |
| **Schutz** | Sicherung (Schild; wird gelb, wenn sie fast voll ist), Wächter (Auge; die Farbe zeigt den Zustand des Wächters) |

## Für mich

Die **Glocke** unten in der linken Leiste zeigt die Summe dessen, was auf allen Rechnern auf dich wartet. Das Fenster, das sich
beim Klick öffnet, ist nach Rechnern gegliedert: Fragen der Agents (mit Auswahlmöglichkeiten direkt beantwortbar), wegen Limit
oder Speicher pausierte Projekte (**Fortsetzen**), blockierte Aufgaben und nicht angemeldete Agent-Tools (**Anmelden**).
**Öffnen** holt das Projekt auf den Bildschirm; liegt es auf einem anderen Rechner, wechselt die Ansicht zu diesem Rechner.

Weiter: [Kanban](05-kanban.md)

## Am Telefon und auf schmalen Bildschirmen

Ist der Bildschirm schmaler als 860 Pixel, ändert sich das Layout:

- **Tabs in der Mitte:** Manager · Entwickler · Prüfer (falls aktiv) · Kanban. Der Punkt in jedem Tab zeigt den Zustand dieses Agents.
- **Agent-Kopf:** Name des Tools (roter Punkt = läuft ohne Rückfrage), Füllstand des Kontexts und eine einzige Hauptschaltfläche (**Stoppen**, wenn er arbeitet, **Starten**, wenn er aus ist). Die anderen Aktionen (komprimieren, neu starten, beenden, Sitzungen, Modell und Berechtigung) stehen im Menü **⋯**. Die Zeile darunter sagt, was der Agent gerade tut; antippen zeigt sie vollständig.
- **Kanban:** Die Spalten werden einzeln angezeigt; über die Chips oben wählst du eine Spalte. Beim ersten Öffnen erscheint die erste Spalte mit Arbeit.
- **Linke Leiste:** Das Ordner-Symbol öffnet die Schublade Projekte · Nutzung · System; sie schließt sich, wenn du ein Projekt wählst.
- **Rechte Leiste:** Unter den Symbolen stehen Kurznamen. Panels öffnen sich über dem Inhalt; mit **‹ Zurück** schließt du sie.
- **Werkzeugleiste:** Sie hat zwei Zeilen; unter den Schaltflächen steht, wofür sie sind. Selten Genutztes steht im Menü **Mehr**.
