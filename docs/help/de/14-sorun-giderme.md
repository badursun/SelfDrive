# Fehlerbehebung

**Der Agent startet nicht und meldet "not installed".** Stell sicher, dass das Tool installiert und im `PATH` ist (`claude --version`,
`codex --version`). Startest du über die Menüleiste, öffne SelfDrive einmal im Terminal mit `pnpm start`.

**Der Manager steht und kommt nicht voran.** Schau, ob es an der Glocke in der Werkzeugleiste eine Warnung gibt. Vielleicht hat die
Sicherung ausgelöst; wähle in der Warnung "Fortsetzen" oder erhöhe die Grenze der Sicherung. Stell sicher, dass der Autopilot an ist.

**Die Frage "Diesem Ordner vertrauen?".** Claude fragt das, wenn es zum ersten Mal in einem Ordner geöffnet wird. Wähle in der Karte,
die im Agent-Kopf erscheint, **Ja**.

**Limit erreicht.** Das Projekt pausiert von selbst und läuft zum Zeitpunkt der Zurücksetzung weiter. In der Adressleiste steht, wann
es weitergeht.

**Ich habe mein Passwort vergessen.** Auf dem Rechner, auf dem SelfDrive läuft: `selfdrive reset-password` (aus dem Quellcode:
`node scripts/reset-password.mjs`). Alle Sitzungen werden abgemeldet, und es wird ein einmaliger Link für ein neues Passwort
ausgegeben; öffne ihn auf diesem Rechner.

**Es heißt "Anmeldungen sind für alle gesperrt".** Werden innerhalb von zehn Minuten von verschiedenen Adressen mehr als 30 falsche
Passwörter versucht, sperrt SelfDrive die Anmeldung für alle (auch für dich) für höchstens 10 Minuten; danach steht unter **Für mich**,
wann und wie viele Versuche es gab. Wenn du es nicht warst, kennt jemand anderes deine Tunneladresse: Schließ den Tunnel oder ändere
die Adresse, und ändere dein Passwort, falls es kurz ist. Die Agents arbeiten währenddessen weiter.

**Wo sind die Daten?** `~/.selfdrive/`: Datenbank, von dir hinzugefügte Skills, Log (`daemon.log`). Für einen anderen Ort
`SELFDRIVE_HOME`, für einen anderen Port `SELFDRIVE_PORT` verwenden.

**Der Rechner erscheint nicht in der Liste der SelfDrive-Instanzen im Netzwerk.** Prüfe, ob SelfDrive auf diesem Rechner läuft, ob
**Verbindungen zwischen Rechnern** aktiviert sind und ob Tailscale auf beiden Rechnern mit demselben Konto aktiv ist. Erscheint er
immer noch nicht, gib unter **Nicht in der Liste? Adresse manuell eingeben** die Tailscale-Adresse des Rechners ein (`100.x.y.z`
oder `rechner.tailnet.ts.net`).

**"Verbindung abgelehnt" / "nicht erreichbar".** Auf dem anderen Rechner ist SelfDrive aus, die Verbindungen zwischen Rechnern sind
deaktiviert oder Tailscale ist nicht verbunden. Stell auf Linux-Servern sicher, dass die Firewall Verkehr über die Schnittstelle
`tailscale0` zulässt.

**"Die Kopplung mit diesem Rechner ist nicht mehr gültig".** Auf dem anderen Rechner wurde die Kopplung entfernt. Kopple ihn im
Fenster Rechner neu.

**Wo sind die Kopplungen und die Rechner-ID?** `~/.selfdrive/node.json` (dieser Rechner) und `~/.selfdrive/peers.json` (gekoppelte
Rechner, nur für dich lesbar). Wird `peers.json` gelöscht, sind alle Kopplungen weg.
