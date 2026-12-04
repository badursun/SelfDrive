# Kanban

![Kanban](../img/kanban.png)

## Spalten

**Backlog** → **Zu erledigen** → **In Arbeit** → **In Prüfung** → **Erledigt**, außerdem **Blockiert**.

- Die Aufgabe, an der der Entwickler gerade arbeitet, ist **gelb gefüllt**.
- Du kannst Karten per Drag & Drop verschieben. Der Manager bekommt automatisch eine Notiz.
- Das Zeichen `0/2` auf einer Karte zeigt, wie viele Abnahmekriterien erfüllt sind, `↻2`, wie oft die Aufgabe von der
  Verifizierung zurückgekommen ist.

## Phasen

Aufgabentitel beginnen mit der Phase: `P01-T02 — …`. Die Linie über dem Board zeigt die Phasen:

- Grüne Punkte sind abgeschlossene Phasen, der blaue Punkt die aktuelle Phase, die blassen die kommenden.
- Der Ring um einen Punkt zeigt, wie viel dieser Phase erledigt ist.
- Ein Klick auf einen Punkt filtert das Board auf diese Phase.

Einstellungen rechts:

- **WIP**: Anzahl der Aufgaben, die der Entwickler gleichzeitig bearbeiten kann (Standard 1).
- **Phasenwechsel**: Wenn eine Phase fertig ist, fragt der Manager dich (**mich fragen**) oder wechselt selbst (**automatisch**).

## Aufgabenkarte

Ein Klick auf die Karte öffnet sie:

![Aufgabenkarte](../img/task-card.jpg)

- Links Beschreibung und Kommentare. Mit **Bearbeiten** änderst du den Text.
- Rechts Status, Priorität, **Fortschritt** (Abnahmekriterien; per Klick abhaken), die letzte Verifizierungsentscheidung und die Historie der Aufgabe.
- **An den Entwickler senden** gibt die Aufgabe direkt an den Entwickler.

Abnahmekriterien sind die Zeilen `- [ ] Punkt` in der Beschreibung.

## Historie

Der Tab **HISTORIE** unten zeigt Stunde für Stunde, welche Aufgabe seit dem gewählten Zeitpunkt wohin gegangen ist. Die
Schaltfläche **Bericht** erstellt eine einseitige Zusammenfassung desselben Zeitraums. Wenn du eine Weile weg warst und
zurückkommst, erscheint oben ein Banner "Was passiert ist, während du weg warst…".

Weiter: [Prüfer](06-denetci.md)
