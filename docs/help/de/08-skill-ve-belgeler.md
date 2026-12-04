# Skills und Projektdokumente

## Skills

Ein Skill ist ein Anweisungspaket, das dem Agent erklärt, wie eine bestimmte Arbeit erledigt wird (testgetriebene Entwicklung,
Sicherheitsprüfung, Planung…). Das Panel **Skills** in der rechten Leiste:

- Listet die mit SelfDrive gelieferten Skills mit geprüfter Quelle und Lizenz. Du schaltest sie pro Projekt ein und aus.
- Ein Klick auf einen Skill zeigt seinen Inhalt; du kannst ihn bearbeiten und die **Nutzungsregeln** festlegen (welche Rolle wann, ob Pflicht).
- Mit **+** fügst du einen eigenen Skill hinzu: über einen GitHub-Link, von deinem Computer oder von Grund auf selbst geschrieben.
  Vor dem Hinzufügen läuft eine Sicherheitsprüfung, und ohne deine Auswahl wird nichts hinzugefügt.

Von dir hinzugefügte Skills liegen nicht im Projekt, sondern unter `~/.selfdrive/skills/`.

Der Manager kann passende Skills für das Projekt mit Begründung vorschlagen; dann öffnet sich ein Bestätigungsfenster, und erst
mit deiner Bestätigung wird der Skill aktiviert. Details: [Funktionsübersicht → Skill-Auswahl durch den Manager](10-ozellik-rehberi.md).

## Projektdokumente

Das Panel **Dokumente** in der rechten Leiste verwaltet die Dokumente, die die Agents lesen sollen (Skill-Matrix, API-Vertrag,
zusätzliche Regeln…):

- Die Dokumente liegen im Projekt unter `docs/agents/`.
- In `CLAUDE.md` / `AGENTS.md` wird ein markierter Abschnitt eingefügt; so sehen Claude, Codex und opencode sie auch außerhalb
  von SelfDrive. Was du selbst geschrieben hast, bleibt unberührt.
- Für jedes Dokument gibt es "Wann soll es gelesen werden?" und die Option **Pflicht**.

Auch die vom Planungsassistenten geschriebenen Dokumente stehen in diesem Panel.

Weiter: [Einstellungen und Menüleiste](09-ayarlar.md)
