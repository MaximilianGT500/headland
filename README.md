<div align="center">
  <a href="https://lunoxia-studio.de/headland/"><img src="docs/bilder/banner.webp" alt="Läuft der Server? Ja, mit Emi, Mia und Lea. Darunter die Karte einer Minecraft-Welt mit den drei Spielerinnen." width="100%"></a>
  <h1>Headland</h1>
  <p>Minecraft-Server in Docker verwalten</p>

[![Prüfung](https://img.shields.io/github/actions/workflow/status/MaximilianGT500/headland/ci.yml?branch=main&label=Pr%C3%BCfung&style=flat-square&labelColor=000000&color=404040)](https://github.com/MaximilianGT500/headland/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/package-json/v/MaximilianGT500/headland?label=Version&style=flat-square&labelColor=000000&color=404040)](CHANGELOG.md)
[![Docker-Image](https://img.shields.io/badge/Docker-ghcr.io-404040?style=flat-square&logo=docker&logoColor=white&labelColor=000000)](https://github.com/MaximilianGT500/headland/pkgs/container/headland)
[![Lizenz](https://img.shields.io/github/license/MaximilianGT500/headland?label=Lizenz&style=flat-square&labelColor=000000&color=404040)](LICENSE)

<a href="https://lunoxia-studio.de/headland/">Website</a> &emsp; <a href="https://lunoxia-studio.de/headland/demo/">Demo</a> &emsp; <a href="#installation">Installation</a> &emsp; <a href="docs/server.md">Was&nbsp;geht</a> &emsp; <a href="CHANGELOG.md">Changelog</a> &emsp; <a href="README.en.md">English</a>

</div>

Headland verwaltet Minecraft-Server im Browser. Du suchst ein Modpack oder eine Version aus, den Rest macht Headland: Es lädt, was nötig ist, nimmt das passende Java und startet den Server in seinem eigenen Docker-Container. Stürzt er ab, sagt es dir, woran es lag, und startet ihn wieder. Alles liegt in normalen Ordnern auf deinem Rechner.

<img src="docs/bilder/uebersicht.webp" alt="Übersicht: vier Server laufen, vier Spieler sind online, darunter die Liste aller Server" width="100%">

## Was Headland kann

<img src="docs/bilder/themes.webp" alt="Sechs Themes: Nether mit Lava, Das Ende mit schwebenden Inseln, Neonnacht mit Sonne und Raster, Blockwelt bei Nacht, Skizzenbuch auf kariertem Papier und Kirschgarten mit Blütenblättern" width="100%">

26 Themes, viele mit eigener Form, Schrift und bewegtem Hintergrund. Oder du mischst dir dein eigenes.

<table>
  <tr>
    <td width="50%"><img src="docs/bilder/modpacks.webp" alt="Katalog mit Modpacks, zu jedem ein Bild, eine Beschreibung und die Downloads"></td>
    <td width="50%"><img src="docs/bilder/karte.webp" alt="Karte einer Welt in 3D am Abend, im Dorf und am Steinbruch leuchten Lichter, darunter der Schieber für die Tageszeit"></td>
  </tr>
  <tr>
    <td>Modpacks aussuchen, Headland richtet den Rest ein</td>
    <td>Die Welt in 3D, bei Tag und bei Nacht</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/whitelist.webp" alt="Whitelist: oben Leute vor der Tür mit Knöpfen zum Zulassen, darunter die Liste mit dem Tag, an dem jemand von selbst rausfliegt"></td>
    <td><img src="docs/bilder/schluessel.webp" alt="Ein Schlüssel für die Whitelist als QR-Code und Link, dahinter die Liste aller Schlüssel"></td>
  </tr>
  <tr>
    <td>Wer mitspielt, wer vor der Tür steht und wer zu lange nicht da war</td>
    <td>Ein Link genügt, und deine Freunde stehen auf der Whitelist</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/inventar.webp" alt="Inventar einer Spielerin mit Bildern, Mengen und Haltbarkeit, daneben die Verzauberungen eines Schwerts"></td>
    <td><img src="docs/bilder/glocke.webp" alt="Neuigkeiten: jemand möchte mitspielen, jemand steht vor der Tür, darunter Updates und ein Absturz"></td>
  </tr>
  <tr>
    <td>Inventare mit Bildern, hier eigene Zeichnungen, bei dir die echten aus Minecraft</td>
    <td>Erfahren, was passiert, und gleich darauf antworten</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/zeitreise.webp" alt="Karte von oben, links die Welt vom 19. Dezember, rechts heute mit den neuen Häusern, darunter ein Schieber mit allen Backups"></td>
    <td><img src="docs/bilder/spielleitung.webp" alt="Ein Kit mit Steinschwert, Spitzhacke, Brot und Fackeln, das sich Spieler im Chat abholen"></td>
  </tr>
  <tr>
    <td>Durch die Backups reisen und damals mit heute vergleichen</td>
    <td>Kits, Effekte und Bestenlisten ohne einen einzigen Befehl</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/treffpunkt.webp" alt="Öffentliche Seite eines Servers mit Adresse, wer gerade spielt und dem Stand im Wettfischen"></td>
    <td><img src="docs/bilder/mods.webp" alt="Liste der Mods, darüber der Hinweis, dass ein Update ausgelassen wurde, weil der Server damit nicht startet"></td>
  </tr>
  <tr>
    <td>Eine Seite für deine Spieler, mit Terminen und Anfragen für die Whitelist</td>
    <td>Updates zuerst in einer Kopie testen und schuldige Mods finden</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/wettbewerbe.webp" alt="Wettfischen läuft noch 18 Minuten, Lea führt vor Emi und Mia, darunter der nächste geplante Wettbewerb"></td>
    <td><img src="docs/bilder/formular.webp" alt="Die config.yml eines Plugins als Formular, mit Zahlenfeldern und den Erklärungen aus der Datei"></td>
  </tr>
  <tr>
    <td>Wettbewerbe, deren Stand live im Spiel steht, mit Preisen am Ende</td>
    <td>Plugins und Mods im Formular einstellen statt in YAML</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/discord.webp" alt="Der Discord-Bot ist mit einem Server verbunden, darunter alle Befehle und wer sie benutzen darf"></td>
    <td><img src="docs/bilder/mitspielen.webp" alt="Öffentliche Seite eines Servers mit Mods: Adresse, Modpack mit Version und der Sprachchat"></td>
  </tr>
  <tr>
    <td>Ein eigener Discord-Bot mit Chat in beide Richtungen und Befehlen für eure Rollen</td>
    <td>Adresse, Modpack und Sprachchat, alles für neue Mitspieler auf einer Seite</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/chat.webp" alt="Eine Ansage mit Farbverlauf, daneben die Vorschau, wie sie im Spiel groß in der Mitte steht"></td>
    <td><img src="docs/bilder/rueckblick.webp" alt="182 Stunden habt ihr 2026 hier gespielt, darunter Personen, Besuche, der vollste Tag und Stunden je Monat"></td>
  </tr>
  <tr>
    <td>Ansagen gestalten, mitreden und abstimmen lassen</td>
    <td>Zurückblicken auf das Jahr, mit einem Bild zum Teilen</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/leistung.webp" alt="Tabelle, welche Plugins und Teile des Spiels wie viel Zeit brauchen"></td>
    <td><img src="docs/bilder/backups.webp" alt="Fünf Backups, die zusammen 87 Prozent weniger Platz brauchen als einzelne Kopien"></td>
  </tr>
  <tr>
    <td>Sehen, was den Server bremst</td>
    <td>Backups, die nur speichern, was sich geändert hat</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/ki.webp" alt="Konsole mit einem Fehler, daneben nennt die KI die Ursache und schlägt ein Update vor"></td>
    <td><img src="docs/bilder/nodes.webp" alt="Dialog mit dem Befehl, der einen weiteren Rechner als Node einrichtet"></td>
  </tr>
  <tr>
    <td>Die KI fragen, was eine Meldung heißt, und sie beheben lassen</td>
    <td>Weitere Rechner mit einem Befehl anbinden</td>
  </tr>
  <tr>
    <td><img src="docs/bilder/verwaltung.webp" alt="Verwaltung: was dich braucht, darunter Zahlen zu Servern, Spielern und Personen"></td>
    <td><img src="docs/bilder/aussehen.webp" alt="Dialog für ein eigenes Theme mit Farben, Form, Schrift und Hintergrund, daneben die Vorschau"></td>
  </tr>
  <tr>
    <td>Wissen, was dich braucht, auf allen Rechnern</td>
    <td>Eigene Marke, eigene Themes und fünf Designs für die Anmeldung</td>
  </tr>
</table>

- **Server:** Paper, Purpur, Folia, Vanilla, Fabric, Quilt, NeoForge, Forge, Velocity oder deine eigene `.jar`. Jeder läuft im eigenen Container mit fester Grenze für Arbeitsspeicher und CPU.
- **Modpacks:** Aus den Katalogen von Modrinth und CurseForge oder aus einer Datei. Updates behalten, was du selbst geändert hast.
- **Mods und Plugins:** Suchen, mit Abhängigkeiten installieren, aktualisieren und ausschalten. Updates laufen auf Wunsch zuerst in einer Kopie des Servers. Startet er nicht, sucht Headland den Mod, der schuld ist. Ihre Einstellungen änderst du in einem Formular, und der Sprachchat ist mit einem Klick eingerichtet. Dazu Datenpakete, Ressourcenpakete und Bedrock-Spieler über Geyser.
- **Karte:** In 3D und von oben, bei Tag und Nacht, mit Orten, Biomen und Weltgrenze. Du reist durch die Backups, vergleichst damals mit heute, machst ein Video daraus und findest das nächste Dorf.
- **Welten:** Neue Welten, Import und Export, Spielregeln, Nether und Ende zurücksetzen. Unbenutzte Chunks löschen oder einen Ausschnitt aus einem Backup zurückholen.
- **Whitelist:** Ein Link oder QR-Code bringt Freunde direkt drauf, für immer oder für ein Wochenende. Wer zu lange nicht da war, fliegt von selbst raus und kommt ohne Nachfragen zurück. Dazu Plätze mit Warteliste, eine Spielzeit am Tag, Einladungen unter Spielern und die Leute, die gerade vor der Tür stehen.
- **Spieler:** Operatoren und Sperren, auch auf allen Servern zugleich. Inventar mit Bildern, wo auf dem Server welcher Gegenstand liegt, Statistik, Besuche und Bestenlisten, dazu ein früherer Stand aus dem Backup, Belohnungen für Spielzeit, Fortschritte, Sperren auf Zeit, eine Akte je Person und wann am meisten los ist.
- **Spielleitung:** Gegenstände, Effekte, Wetter und Tageszeit ohne Befehle, Kits zum Abholen im Chat und Bestenlisten auf der Anzeigetafel. Wettbewerbe in 14 Disziplinen, mit dem Stand im Spiel und Preisen.
- **Treffpunkt:** Termine mit Erinnerung im Spiel, eine öffentliche Seite je Server mit Karte, Kalender und dem passenden Modpack und Anfragen für die Whitelist.
- **Discord:** Ein eigener Bot, der den Chat in beide Richtungen bringt, immer zeigt, wer spielt, und den Server auf Befehl startet oder stoppt. Wer das darf, bestimmen eure Rollen, und auf Wunsch setzt sich jede Rolle selbst auf die Whitelist.
- **Chat:** Mitlesen und antworten, Ansagen mit Farbverlauf, Umfragen, eigene Chatbefehle und Nachrichten für alle, die gerade nicht da sind.
- **Rückblick:** Was in einem Jahr auf dem Server los war, mit einem Bild zum Teilen.
- **Konsole:** In Echtzeit, mit Vervollständigung der Befehle, Schnellbefehlen und Suche in alten Protokollen. Nach einem Absturz steht dort in klaren Worten, woran es lag, oft mit einem Knopf zum Beheben.
- **KI:** Mit einem Schlüssel von Claude, GPT, Gemini und anderen oder ganz auf deinem Rechner mit Ollama. Sie erklärt Fehler, schlägt vor, wie du sie behebst, und setzt es um, wenn du zustimmst.
- **Backups:** Bei laufendem Server, auf Wunsch verschlüsselt zu einem S3-Speicher oder über SFTP auf einen anderen Rechner.
- **Leistung:** Ticks, CPU und Arbeitsspeicher über 30 Tage, eine Messung, was bremst, Vorschläge zum Übernehmen und ein Blick darauf, was den Speicherplatz belegt.
- **Aufgaben:** Sichern, neu starten oder Befehle ausführen, nach Uhrzeit oder wenn etwas passiert. Leere Server legen sich auf Wunsch schlafen und wachen auf, sobald jemand beitritt.
- **Netzwerke:** Mehrere Server hinter einem Velocity-Proxy, mit wenigen Klicks verbunden.
- **Nodes:** Beliebig viele Rechner in einer Oberfläche. Server ziehen mit Welten und Backups von einem zum anderen. Auf Wunsch läuft auf dem Hauptrechner nur das Panel.
- **Dateien und Datenbanken:** Editor mit Verlauf, SFTP mit Passwort oder SSH-Schlüssel, MariaDB für Plugins.
- **Verwaltung:** Alle Rechner mit Auslastung und Erreichbarkeit, und zuerst das, was dich braucht. Server lassen sich sperren, Rechner in Wartung nehmen.
- **Personen:** Drei Stufen je Server und zehn einzelne Rechte, Rollen, Kontingente für eigene Server, Einladungen per Link, Protokoll aller Änderungen und API-Schlüssel.
- **Anmeldung:** Mit Passwort und zweitem Faktor, mit Passkey oder über Discord, GitHub, Google und jeden Dienst mit OpenID Connect.
- **Vorlagen:** Ein bewährter Server als Muster für weitere, mit Einstellungen, Mods oder Plugins und Aufgaben.
- **Aussehen:** Dein Name, dein Logo und deine Farbe, 26 Themes und eigene, fünf Designs für die Anmeldung und eigenes CSS.
- **Meldungen:** In der Glocke, wo du gleich darauf antwortest, direkt auf dein Handy, über Discord, Telegram, Slack, ntfy oder an deine eigene Adresse, mit einem Wochenbericht am Montag. Dazu eine öffentliche Statusseite und Messwerte für Prometheus.

Kommst du von Pterodactyl, nimmst du [deine Server mit](docs/server.md#umziehen-von-pterodactyl-und-anderen). Die Oberfläche spricht Deutsch, Englisch, Französisch, Spanisch, Italienisch, Niederländisch, Polnisch und Portugiesisch.

## Installation

Du brauchst einen Rechner mit Linux, gemietet oder zu Hause. Headland selbst kommt mit 140 MB Arbeitsspeicher aus, ein kleiner Minecraft-Server braucht 2 GB dazu. Ein Befehl erledigt den Rest:

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash
```

Das Skript prüft deinen Rechner und fragt, was darauf laufen soll: alles, nur das Panel oder nur Minecraft-Server als Node. Fehlt Docker, richtet es Docker ein, und für eine Domain kümmert es sich mit Caddy um HTTPS. Am Ende zeigt es dir die Adresse, unter der du dein Konto anlegst. Später öffnet `sudo headland` ein Menü für alles Weitere.

Hast du das Repository geklont oder als ZIP geladen, startest du dasselbe Skript in seinem Ordner:

```sh
sudo bash install.sh
```

### Unter Windows

Mit [Docker Desktop](https://www.docker.com/products/docker-desktop/) entpackst du das ZIP und klickst doppelt auf `install.cmd`. Es stellt dieselben Fragen und öffnet am Ende den Browser.

### Einen weiteren Rechner dazunehmen

Unter **Verwaltung › Nodes › Node hinzufügen** zeigt Headland den fertigen Befehl für den anderen Rechner. Skript und Programm holt er sich dabei von deinem Panel. Mehr dazu steht unter [Nodes](docs/nodes.md).

### Nur ansehen

Im Browser geht das ohne Installation, in der [Demo](https://lunoxia-studio.de/headland/demo/). Auf deinem Rechner mit Node.js 24, erfundenen Servern und ohne Docker:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci && npm run build && npm run demo
```

Alle Wege, auch mit Docker Compose von Hand, stehen in der [Anleitung zur Installation](docs/installation.md).

## Anleitungen

| Anleitung                                     | Darin steht                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| [Installation](docs/installation.md)          | Skript, Docker Compose, Quellcode, erster Start                          |
| [Server, Modpacks und Welten](docs/server.md) | Was du mit deinen Servern machen kannst, Umzug von Pterodactyl           |
| [Verwaltung](docs/verwaltung.md)              | Rechner, Personen, Rollen, Kontingente, Marke und Themes                 |
| [Nodes](docs/nodes.md)                        | Weitere Rechner verbinden, Server umziehen                               |
| [Domain und HTTPS](docs/https.md)             | Caddy, eigener Webserver, SSH-Tunnel                                     |
| [Die .env erklärt](docs/env.md)               | Fertige Beispiele, jede Variable, typische Fehler                        |
| [Betrieb](docs/betrieb.md)                    | Aktualisieren, sichern, umziehen, Passwort vergessen, API und Prometheus |
| [Entwicklung](docs/entwicklung.md)            | Mitprogrammieren, Tests, neue Sprachen, neue Version                     |

Auf Englisch gibt es sie unter [docs/en](docs/en/installation.md).

## Sicherheit und Daten

Jeder Minecraft-Server läuft abgeschottet, ohne Root und mit Zugriff nur auf seinen eigenen Ordner. Headland selbst braucht den Socket von Docker und ist damit so mächtig wie root. Mach es deshalb nur über HTTPS erreichbar und schalte den zweiten Faktor ein. Mehr dazu, auch wie du eine Lücke vertraulich meldest, steht in der [SECURITY.md](SECURITY.md).

## Mitmachen

Fehler und Ideen sind in den [Issues](https://github.com/MaximilianGT500/headland/issues) willkommen, Pull Requests und bessere Übersetzungen auch. Wie es geht, steht in der [CONTRIBUTING.md](CONTRIBUTING.md).

## Lizenz

[MIT](LICENSE). Headland ist ein eigenständiges Projekt und gehört nicht zu Mojang, Microsoft, Pterodactyl, Modrinth, CurseForge oder den anderen genannten Projekten. „Minecraft“ ist eine Marke von Mojang Synergies AB.
