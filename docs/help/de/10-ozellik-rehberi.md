# Funktionsübersicht

Für jede Funktion kurz: wofür sie gut ist, wo sie zu finden ist, wie man sie nutzt.

## Zusammenarbeit der Agents

### Autopilot
- **Wofür:** Die Agents wecken sich gegenseitig von selbst. Berichtet der Entwickler, wacht der Manager auf, prüft und vergibt
  die nächste Arbeit.
- **Wo:** Kompass-Symbol in der Werkzeugleiste.
- **Wenn aus:** Nachrichten zwischen Agents warten in der Warteschlange; den Manager bringst du in Gang, indem du ihm schreibst oder auf **Wecken** drückst.

Sagst du dem Manager "stopp" oder "machen wir Pause", **pausiert** er das Projekt selbst (`project_pause`): Die Agents beenden
ihren Schritt an einem sicheren Punkt und halten an; nennst du eine Dauer, geht es danach automatisch weiter.

### Heartbeat
- **Wofür:** Weckt den Manager in festen Abständen; er prüft das Board und bringt Hängengebliebenes voran.
- **Wo:** Herz-Symbol in der Werkzeugleiste (z. B. `10 Min.`). 5, 10, 15, 30, 60 Minuten oder aus.
- **Wann er läuft:** Nur bei aktivem Autopilot, wenn der Manager läuft und untätig ist. Einen beendeten Agent startet er nicht von selbst.

### Sicherung
- **Wofür:** Begrenzt die Zahl automatischer Weckrufe, die ohne eine Nachricht von dir möglich sind. Verhindert, dass die Agents
  in eine Endlosschleife geraten und dein Abo aufbrauchen.
- **Wo:** Unten im Fenster, das sich beim Klick auf das Herz-Symbol öffnet.
- **Wenn voll:** Der Autopilot schaltet sich aus und ein Warnfenster öffnet sich: **Fortsetzen** (der Zähler wird zurückgesetzt),
  **Grenze aufheben und fortsetzen** oder **Weiter angehalten lassen**.
- **Für die Nacht:** Erhöhe die Grenze oder setze sie auf 0 (unbegrenzt); Wächter und Limitüberwachung fangen lange Schleifen zusätzlich ab.

### Vollautomatik
- **Wofür:** Weiterarbeiten, bis das Board fertig ist, während du weg bist.
- **Wo:** Blitz-Symbol in der Werkzeugleiste.
- **Was sich ändert:** Berechtigungsanfragen werden automatisch bestätigt; sind beide Agents untätig und liegt Arbeit auf dem
  Board, wird der Manager angestoßen; ist eine Phase fertig, wirst du je nach Einstellung **Phasenwechsel** gefragt oder es geht
  zur nächsten Phase; gibt es nach drei Anstößen keinen Fortschritt, wirst du gefragt.

### Trigger
- **Wofür:** Regeln nach dem Muster "Wenn das passiert, sag diesem Agent das".
- **Wo:** Tab **TRIGGER** im unteren Panel.
- **Ereignisse:** Wenn der Entwickler seinen Turn beendet, berichtet, eine Frage stellt; wenn der Manager seinen Turn beendet; wenn
  sich der Aufgabenstatus ändert; bei jedem Heartbeat; wenn der Kontext komprimiert wird.
- **Beispiel:** "Wenn der Entwickler berichtet, an den Manager: `Prüfe den Bericht, verlange die Testausgabe`".
- Mit einem optionalen Muster (Regex) greift die Regel nur bei bestimmten Texten. Sie läuft nur bei aktivem Autopilot. Auch der
  Manager kann eigene Regeln hinzufügen.

### Nachrichten zwischen Agents
- **Wofür:** Der Austausch zwischen Manager und Entwickler: Aufgabe, Frage, Antwort, Notiz.
- **Wo:** Tab **KOMMUNIKATION** im unteren Panel.
- **Notiz (btw):** Eine Nebeninformation, die übermittelt wird, ohne die Arbeit zu unterbrechen. Ist der Agent beschäftigt, fließt sie in seinen laufenden Turn ein; ist er untätig, liest er sie im nächsten Turn.
- Du kannst einem Agent auch selbst über das Chatfeld schreiben. Ist er beschäftigt, wird deine Nachricht eingereiht.

### Subagents
- **Wofür:** Die Hilfs-Agents sehen, die die Agents selbst gestartet haben.
- **Wo:** Tab **SUBAGENTS**. Laufende Subagents, was sie tun, und ihre Gesprächsprotokolle werden angezeigt.

### Prozesse
- **Wofür:** Die von den Agents gestarteten Shell-Befehle, Server und offenen Ports sehen.
- **Wo:** Tab **PROZESSE**. Einen hängenden Prozess kannst du hier beenden.

### Ersatz-Agents und Modellwahl

Jede Rolle (Manager, Entwickler, Prüfer) kann einen **Haupt-Agent** und bis zu **4 Ersatz-Agents** in fester Reihenfolge haben;
jedes Glied der Ersatzkette ist ein Tool (Claude Code, Codex, opencode…) mit Modell, Denkstufe und Berechtigungsmodus. Klick im
Agent-Kopf auf den Namen → Fenster **Agent und Ersatz**.

- **Vorübergehender Fehler** (Anbieter überlastet, 5xx, Verbindung abgebrochen): Derselbe Agent wird nach 30 s, 2 Min. und 5 Min.
  erneut versucht. Im Kopf steht **Versuch 1/3**.
- **Wenn die Versuche aufgebraucht sind, das Limit erreicht ist oder die Anmeldung wegfällt:** Es geht zum nächsten Ersatz-Agent.
  Im Kopf steht **Ersatz 2/5**. Der Ersatz-Agent bekommt eine **Übergabenotiz**: warum er übernimmt, was zuletzt von ihm verlangt
  wurde, die offene Aufgabe, die letzte Nachricht des vorherigen Agents und die Änderungen in Git. So fängt er nicht von vorn an.
- **Ist die Aufgabe erledigt**, geht es zurück zum Haupt-Agent (ist dessen Limit noch erreicht, macht der Ersatz weiter).
- Gibt es keinen Ersatz mehr, ist es wie bisher: Beim Limit pausiert das Projekt bis zur Zurücksetzung; bei anderen Fehlern
  kommt eine Notiz in den Chat.

Die Schaltfläche **Modell wählen** öffnet eine Tabelle: Kontextfenster, Reasoning, Listenpreis pro 1M Token (models.dev),
Release-Datum, wie oft SelfDrive bei diesem Modell in den letzten 7 Tagen ein Limit gesehen hat, und die Abrechnungsart
(**Abo** oder **API**). Ein Klick auf eine Spaltenüberschrift sortiert; es gibt eine Suche und den Filter "nur Abo". Da Abos
keine Limits pro Modell veröffentlichen, ist die Spalte "Limit 7T" SelfDrives eigene Beobachtung.

## Planung und Board

### Planung
Plant ein neu beginnendes Projekt, bevor Code geschrieben wird. Details: [Erstes Projekt](03-ilk-proje.md).

### WIP-Grenze und Phasen
- **WIP:** Anzahl der Aufgaben, die der Entwickler gleichzeitig bearbeiten kann (Standard 1). Der Manager kann keine neue
  Aufgabe schicken, bevor eine fertig ist.
- **Phasen:** `P01`, `P02`… im Aufgabentitel. Die Linie über dem Board zeigt den Fortschritt; ist eine Phase fertig, fragt dich der Manager.
- **Rückgabezähler:** Kommt eine Aufgabe dreimal von der Verifizierung zurück, wird verlangt, sie aufzuteilen.

### Erledigt-Prüfungen
- **Wofür:** Befehle, die SelfDrive selbst ausführt, wenn eine Aufgabe als "erledigt" gemeldet wird (z. B. `pnpm test`, `make ci`).
  Die Ergebnisse dienen bei der Verifizierung als Nachweis.
- **Wo:** In der rechten Leiste oben im Panel **Verifizierung** (sichtbar, wenn der Prüfer aktiv ist). Ein Befehl pro Zeile.

### Historie und Bericht
- Tab **HISTORIE**: jede Aufgabenbewegung seit dem gewählten Zeitpunkt.
- **Bericht:** Einseitige Zusammenfassung dieses Zeitraums. Wird außerdem jeden Morgen automatisch erstellt (Einstellungen → Morgenbericht).

### Checkpoints
Das Git-Protokoll jeder erledigten Aufgabe und Rückgängigmachen mit einem Klick. In der rechten Leiste das Symbol über dem Wächter.

## Skills

- **Wofür:** Anweisungspakete, die den Agents beibringen, wie bestimmte Arbeiten erledigt werden: testgetriebene Entwicklung,
  Sicherheitsprüfung, Nebenläufigkeit, Planung…
- **Wo:** **Skills** in der rechten Leiste. Pro Projekt ein- und ausschaltbar.
- **Nutzungsregeln:** Klick auf den Skill → **Nutzungsregeln**: welche Rolle, wann, ob Pflicht, Priorität. Pflicht-Skills muss
  der Agent bei jeder passenden Arbeit verwenden und in seinem Bericht angeben.

### Skill-Auswahl durch den Manager
1. Beim Planen des Projekts oder auf deinen Wunsch schlägt der Manager passende Skills mit Begründung vor.
2. Auf dem Bildschirm öffnet sich ein Bestätigungsfenster: welcher Skill, warum.
3. Mit **Bestätigen** wird er aktiviert; die Agents nutzen ihn, sobald sie ihren Turn beendet haben. Mit **Ablehnen** wiederholt
   der Manager denselben Vorschlag nicht.

Du kannst dem Manager auch direkt schreiben: "Schlag passende Skills für dieses Projekt vor".

### Eigenen Skill hinzufügen
Im Panel Skills **+**: über einen GitHub-Link, von deinem Computer (Ordner oder `SKILL.md`) oder von Grund auf selbst geschrieben.
Vor dem Hinzufügen läuft eine Sicherheitsprüfung; Lizenz, Skripte und Links werden angezeigt.

## Dokumente

Dokumente, die die Agents lesen sollen (einschließlich der von der Planung geschriebenen). **Dokumente** in der rechten Leiste.
Details: [Skills und Dokumente](08-skill-ve-belgeler.md).

## Überwachung und Sicherheitsnetz

| Funktion | Wofür | Wo |
|---|---|---|
| Nutzung | 5-Stunden- und Wochennutzung von Claude / Codex, Sitzungsende | Linkes Panel |
| System | CPU, Speicher, Festplatte, Last der Agents, letzte 30 Minuten | Linkes Panel |
| Wächter | Hängende Befehle, Speicher, Limits, offene Entscheidungen | Ganz unten in der rechten Leiste |
| Pausieren | Agents an einem sicheren Punkt anhalten, später fortsetzen | Werkzeugleiste |
| Sicherer Neustart | Nach einem Update dort weitermachen, wo es aufgehört hat | Einstellungen → System |
| Warnungen | Wenn ein Agent etwas von dir braucht | Glocke in der Werkzeugleiste; für alle Rechner die Glocke unten links (Für mich) |
| Benachrichtigungen und Effekte | Aufleuchten des Bildschirms, Ton, Desktop-Benachrichtigung | Einstellungen |

Weiter: [Rechner](11-makineler.md)
