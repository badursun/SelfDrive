# Prüfer

Der Prüfer ist der dritte Agent, der die Arbeit, die der Entwickler als "erledigt" meldet, **unabhängig** kontrolliert. Er
übernimmt den Bericht nicht einfach: Er liest den geänderten Code, führt die Tests selbst aus und hakt jedes Abnahmekriterium
einzeln ab. Ohne seine Freigabe wird die Aufgabe nicht geschlossen.

## Einschalten

1. Klicke in der rechten Leiste auf das Symbol **Prüfer**.
2. **Prüfer hinzufügen**.
3. Wähle im Kopf Tool und Modell. Ein anderes Modell als beim Entwickler verringert blinde Flecken.

![Prüfer](../img/auditor.png)

Der Prüfer ändert keinen Code; er liest und prüft nur.

## So funktioniert es

1. Der Entwickler beendet die Aufgabe und berichtet. Die Aufgabe wechselt in die Spalte **In Prüfung**.
2. SelfDrive hat während der Aufgabe aufgezeichnet, was sich geändert hat: Commits, Dateien, ausgeführte Befehle. Falls vorhanden,
   führt es auch die Erledigt-Prüfungen des Projekts aus.
3. Der Prüfer untersucht diese Daten und den Code und trifft seine Entscheidung:
   - **Abgenommen**: Die Aufgabe wechselt nach **Erledigt**.
   - **Korrektur nötig** oder **Nachweis fehlt**: Die Aufgabe geht zurück, die Befunde gehen an den Manager, und der Manager vergibt die Aufgabe erneut.
4. Kommt eine Aufgabe dreimal zurück, wird verlangt, sie aufzuteilen.

Entscheidungen und Nachweise erscheinen Aufgabe für Aufgabe im Panel **Verifizierung** in der rechten Leiste. Auch rechts auf
der Aufgabenkarte stehen die letzte Entscheidung und die Ergebnisse Punkt für Punkt.

Ist der Prüfer aus, übernimmt der Manager die Verifizierung.

Weiter: [Nachtarbeit](07-gece-calismasi.md)
