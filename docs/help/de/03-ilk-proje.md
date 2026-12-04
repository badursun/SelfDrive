# Erstes Projekt: der Planungsassistent

## 1. Projekt hinzufügen

Klicke oben links in der Überschrift **PROJEKTE** auf die Schaltfläche **+**.

![Neues Projekt](../img/new-project.png)

- **Ordner**: wo das Projekt liegen soll. Der Browser oben im Fenster zeigt die Ordner des angezeigten Rechners und beginnt im
  **Projektordner** dieses Rechners (`~/Developer/projects`, falls vorhanden, sonst `~/selfdrive-projects`).
  - Jeder Teil der Pfadleiste ist anklickbar; **Projektordner** / **Home** springen dorthin; das Feld **filtern…** grenzt die
    Liste ein; das Augen-Symbol zeigt versteckte Dateien; **Neuer Ordner** legt am aktuellen Ort einen Ordner an und wählt ihn aus.
  - Ordner stehen oben, Dateien blasser (mit Größe und Datum) darunter. Git-Repos erscheinen mit rotem Ordner, Technologien
    (Node, Go, Python…) und bereits bestehende SelfDrive-Projekte mit einem Etikett.
  - Klicken wählt aus, Doppelklick oder Enter öffnet, Backspace geht zum übergeordneten Ordner, die Pfeiltasten navigieren.
  - Die Vorschau rechts beschreibt den ausgewählten Ordner: Inhalt, Git-Branch, CLAUDE.md / AGENTS.md, den Anfang der README.
  - Gibst du im Feld **Ordner** einen Pfad ein und drückst Enter, springt der Browser dorthin. Wählst du keinen Ordner und gibst
    nur einen **Namen** ein, wird das Projekt im Projektordner mit einem eigenen Unterordner angelegt.
- **Mit dem Planungsassistenten beginnen**: Wenn du bei null anfängst, lass das angehakt.

## 2. Was hast du vor?

Der Assistent hat vier Schritte. Im ersten beschreibst du das Projekt: was es tun soll, wer es nutzt, die unverzichtbaren
Funktionen und Einschränkungen. Gibt es im Ordner schon Code, hake das letzte Kästchen an; der Manager liest ihn dann zuerst.

![Assistent: Was hast du vor?](../img/plan-brief.jpg)

## 3. Technologie

- **KI vorschlagen lassen**: Der Manager bereitet 2–3 Optionen vor; zu jeder siehst du Komponenten, Vor- und Nachteile und
  warum sie passt. Wähle eine aus.
- **Ich lege das selbst fest**: Schreib die Technologien auf, die du verwenden möchtest.

![Assistent: Technologie](../img/plan-stacks.jpg)

Mit **Planung starten** beginnt der Manager zu arbeiten. Du kannst das Fenster schließen; die Planung läuft im Hintergrund
weiter, und das Fenster öffnet sich wieder, sobald sie fertig ist.

## 4. Planung: wie der Manager das Projekt organisiert

Der Manager folgt den Schritten des mit SelfDrive gelieferten Skills **project-planning**:

1. **Verstehen:** Er liest die Zusammenfassung und die gewählte Technologie; gibt es im Ordner Code, untersucht er ihn zuerst. Er klärt,
   was zum Umfang gehört und was nicht, wer die Nutzer sind und was "erledigt" bedeutet.
2. **Dokumente schreiben** (unter `docs/agents/`, sichtbar im Panel Dokumente):
   - **brief**: Problem, Nutzer, Umfang, Erfolgskriterien (Pflicht)
   - **architecture**: Technologie und Begründung, Komponenten, Datenmodell, Ausführung und Installation
   - **decisions**: getroffene Entscheidungen, Alternativen und Begründung
   - **conventions**: Ordnerstruktur, Code-Regeln, Teststrategie, die Definition of Done jeder Aufgabe (Pflicht)
3. **In Phasen aufteilen:** `P01` ist immer das Fundament (Projektgerüst, Prüfungen, der einfachste Weg, der Ende-zu-Ende
   funktioniert). Jede weitere Phase liefert ein für den Nutzer sichtbares Stück.
4. **Aufgaben schreiben:** etwa `P02-T03 — Anmeldeformular hinzufügen`; jede Aufgabe enthält Kontext, To-dos, Abhängigkeiten
   und `- [ ]`-Abnahmekriterien. Die Aufgaben von `P01` kommen nach **Zu erledigen**, die anderen in den **Backlog**.
5. **Konsistenzprüfung:** Ist jede Funktion durch eine Aufgabe abgedeckt, zeigen Abhängigkeiten nur nach hinten, hat jede
   Aufgabe prüfbare Kriterien, sagen Dokumente und Aufgaben dasselbe, sind Tests eingeplant?
6. **Dir vorlegen.** In dieser Zeit bekommt der Entwickler keine Arbeit und es wird kein Code geschrieben.

## 5. Prüfung

![Assistent: Prüfung](../img/plan-review.jpg)

- **Zusammenfassung**, **Phasen**, **Konsistenzprüfung** und **Dokumente** werden angezeigt. Ein Klick auf einen Dokumentnamen öffnet den Inhalt.
- Gefällt dir etwas nicht, schreib es in das Feld **Änderung anfordern**. Der Manager aktualisiert Dokumente und Aufgaben und legt den Plan erneut vor.
- Wenn alles passt: **Annehmen und starten**. Der Manager gibt dem Entwickler die erste Aufgabe, und die Arbeit beginnt.

Während der Planung kann der Manager einen Skill vorschlagen; dann erscheint ein Bestätigungsfenster:

![Skill-Vorschlag](../img/skill-approval.jpg)

Um den Assistenten später zu öffnen, nutze das **Zauberstab-Symbol** (Planung) in der Werkzeugleiste.

Weiter: [Bildschirmaufbau](04-ekran.md)
