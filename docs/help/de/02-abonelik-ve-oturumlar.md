# Abos und bestehende Sitzungen

## Kein API-Schlüssel nötig: Dein eigenes Abo wird verwendet

SelfDrive verbindet sich nicht selbst mit den Modellen. Es führt die auf deinem Computer installierten Agent-Tools aus, und diese
verwenden **das Konto, bei dem du angemeldet bist**:

| Tool | Wie es angebunden wird | Was genutzt wird |
|---|---|---|
| Claude Code | `claude`-Terminaloberfläche, Hooks | Dein Claude-Abo (Pro / Max) |
| Codex | `codex app-server` | Dein ChatGPT-Abo |
| opencode und andere | Agent Client Protocol (ACP) | Die eigene Einstellung des Tools |

Deshalb:

- Es gibt keine separate API-Rechnung; die Nutzung wird von den Limits deines Abos abgezogen.
- Der Bereich **NUTZUNG** links zeigt die 5-Stunden- / Wochennutzung von Claude und Codex.
- Ist ein Limit erreicht, pausiert das Projekt und läuft automatisch weiter, sobald das Limit zurückgesetzt wird.
- Kurz bevor die Claude-Sitzung abläuft, erscheint eine Warnung. Im Terminal erneuerst du sie mit `claude auth login`.

## Bestehende Sitzungen übernehmen

Wenn du vor SelfDrive in einem Ordner mit Claude oder Codex gearbeitet hast, kannst du diese Unterhaltung fortsetzen:

1. Öffne das Projekt.
2. Klicke im Agent-Kopf auf das **Uhr-Symbol** (Sitzungen).
3. Die Liste zeigt alle in diesem Ordner geöffneten Unterhaltungen, auch die außerhalb von SelfDrive gestarteten.
4. Mit **Mit dieser Sitzung fortsetzen** startet der Agent mit dieser Unterhaltung neu.

![Sitzungsauswahl](../img/sessions.png)

Das **Stift-Symbol** (Neue Sitzung) im Agent-Kopf startet dagegen eine frische Unterhaltung.

Weiter: [Erstes Projekt](03-ilk-proje.md)
