# Während du weg bist: Vollautomatik, Pausieren, Wächter

## Vollautomatik

Das **Blitz-Symbol** in der Werkzeugleiste. Wenn an:

- Berechtigungsanfragen werden automatisch bestätigt.
- Sind die Agents untätig und liegt auf dem Board noch Arbeit, wird der Manager angestoßen.
- Ist eine Phase fertig, wirst du je nach Einstellung gefragt, oder es geht zur nächsten Phase.

Diese Einstellungen stecken in den Pillen **Steuerung**, **Rhythmus** und **Schutz** in der oberen Leiste; sie öffnen sich beim Darüberfahren.
**Autopilot** (Kompass-Symbol) bedeutet, dass die Agents sich gegenseitig von selbst wecken; ist er aus, steuerst nur du.
**Heartbeat** weckt den Manager in festen Abständen. Die **Sicherung** begrenzt die Zahl automatischer Weckrufe, die ohne eine
Nachricht von dir möglich sind; ist sie voll, schaltet sich der Autopilot aus und du wirst gefragt. Für die Nachtarbeit erhöhe
die Grenze oder setze sie auf 0 (unbegrenzt).

## Pausieren

Die Schaltfläche **Pausieren** in der Werkzeugleiste:

- Laufende Agents bringen ihren aktuellen Schritt an einen sicheren Punkt und halten an. Sie werden nicht beendet.
- Während der Pause werden Nachrichten zwischen Agents, Weckrufe und Heartbeat zurückgehalten. Was du selbst schreibst, wird trotzdem zugestellt.
- Mit **Fortsetzen** machen sie dort weiter, wo sie aufgehört haben.

Während der Pause teilt sich die Projektadressleiste in zwei Hälften; rechts erscheinen der Status und die Schaltfläche **Fortsetzen**.

## Wächter

Die Figur ganz unten in der rechten Leiste. Alle 20 Sekunden prüft er:

- **Lang laufende Befehle**: Nach 20 Minuten fragt er den Agent, ob er hängt, nach 45 Minuten fragt er dich, in der Vollautomatik
  bricht er den Turn nach 90 Minuten ab.
- **Speicher**: Bei kritischem Druck pausiert er die Projekte und setzt sie fort, sobald er wieder normal ist.
- **Nutzungslimits** und **Entscheidungen, die auf dich warten**.

![Wächter](../img/bekci.png)

## Morgenbericht

Jeden Tag zur eingestellten Uhrzeit (Standard 08:00) wird für die Projekte mit Aktivität an diesem Tag ein einseitiger Bericht
erstellt: erledigte, zurückgegebene und blockierte Aufgaben, Entscheidungen, die von dir erwartet werden, Ereignisse, Commits und Phasenfortschritt.

## Sicherer Neustart

**Einstellungen → System → Sicherer Neustart** (oder über die Menüleisten-App): Die Projekte werden pausiert, SelfDrive startet
neu, und die Agents öffnen sich mit denselben Sitzungen und machen dort weiter, wo sie aufgehört haben.

## Checkpoints

Das Panel **Checkpoints** in der rechten Leiste führt das Git-Protokoll jeder erledigten Aufgabe: Commits, geänderte Zeilen und
eine Warnung bei nicht committeten Änderungen. **Rückgängig machen** macht die Commits der Aufgabe mit `git revert` rückgängig;
die Historie wird nicht gelöscht.

Weiter: [Skills und Dokumente](08-skill-ve-belgeler.md)
