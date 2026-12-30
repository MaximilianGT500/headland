# Entwicklung

- [Loslegen](#loslegen)
- [Befehle](#befehle)
- [Aufbau](#aufbau)
- [So hängt es zusammen](#so-hängt-es-zusammen)
- [Tests](#tests)
- [Mit echten Containern](#mit-echten-containern)
- [Texte und Sprachen](#texte-und-sprachen)
- [Themes](#themes)
- [Demo für den Browser](#demo-für-den-browser)
- [Neue Version veröffentlichen](#neue-version-veröffentlichen)
- [Das Repository einrichten](#das-repository-einrichten)

## Loslegen

Du brauchst Node.js 24 oder neuer.

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci
npm run dev -- --demo
```

Danach läuft die Oberfläche unter `http://localhost:5173` mit erfundenen Servern und lädt bei jeder Änderung neu. Docker brauchst du dafür nicht. Ohne `--demo` arbeitet Headland mit deinem eigenen Docker und legt alles im Ordner `data` ab.

Was beim Code gilt, steht in der [CONTRIBUTING.md](../CONTRIBUTING.md#regeln-für-den-code).

## Befehle

| Befehl                  | Wirkung                                                      |
| ----------------------- | ------------------------------------------------------------ |
| `npm run dev`           | Server und Oberfläche mit Neuladen, Oberfläche auf Port 5173 |
| `npm run dev -- --demo` | Dasselbe mit erfundenen Daten                                |
| `npm run build`         | Oberfläche nach `dist` bauen                                 |
| `npm start`             | Server starten, liefert die gebaute Oberfläche aus           |
| `npm run demo`          | Server mit erfundenen Daten starten                          |
| `npm run demo:build`    | [Demo für den Browser](#demo-für-den-browser) bauen          |
| `npm run cli -- help`   | Kommandozeile für Passwörter und Sicherungen                 |
| `npm test`              | Tests                                                        |
| `npm run check`         | Typen prüfen                                                 |
| `npm run texte`         | [Übersetzungen](#texte-und-sprachen) prüfen und aufräumen    |
| `npm run themes`        | Farben der [Themes](#themes) neu schreiben                   |
| `npm run format`        | Code formatieren                                             |

## Aufbau

```
server/     Node-Server: Docker, Welten, Backups, Aufgaben, Schnittstelle
  ai/         KI in der Konsole: Anbieter, Werkzeuge, Vorschläge, Schutz privater Daten
  demo/       Erfundene Server, Spieler und Dienste für die Demo
shared/     Typen und Texte für Server und Oberfläche
  languages/  Übersetzungen
web/        Oberfläche mit React und Tailwind CSS
agent/      Java-Agent, der Ticks misst und sucht, was bremst
demo/       Demo, die ganz im Browser läuft
docker/     Caddy, der Befehl „headland“ und das fertige Image für Nodes
docs/       Anleitungen
test/       Tests und ein kleiner Server in Java, der sich wie Minecraft benimmt
```

Der Server läuft direkt aus den TypeScript-Dateien, Node.js entfernt die Typen beim Laden. Einen Build braucht nur die Oberfläche. Gespeichert wird in SQLite über das eingebaute `node:sqlite`, es gibt keine nativen Abhängigkeiten.

## So hängt es zusammen

- **Docker** spricht `server/docker.ts` direkt über den Socket an. Jeder Minecraft-Server ist ein Container mit fester Speichergrenze, ohne Rechte und mit schreibgeschütztem Dateisystem. Beschreibbar ist nur sein Ordner.
- **Konsole und Messwerte** kommen über eine WebSocket-Leitung je Browser. `server/live.ts` verteilt sie, jede Seite bestellt nur, was sie zeigt.
- **Rechenarbeit** wie Karten zeichnen, Welten durchsuchen und Backups packen läuft in Worker-Threads (`server/pool.ts`), damit die Oberfläche flüssig bleibt.
- **Backups** zerlegt `server/backups.ts` in Blöcke und legt gleiche nur einmal ab.
- **Bilder der Gegenstände** zeichnet `server/pictures` aus den Modellen und Texturen im Client von Mojang, den Headland nach `data/cache/bilder` lädt. Die Texturen gehören Mojang und nie ins Repository. In der Demo, in Tests und auf Bildern für die Anleitung stehen deshalb eigene Zeichnungen aus `server/demo/art.ts`.
- **Der Java-Agent** liest die Dauer jedes Ticks aus, ohne den Server zu verändern. `agent/messen.jar` liegt fertig im Repository. Nach einer Änderung baust du sie mit `sh agent/build.sh` neu, dafür brauchst du ein JDK.
- **Nodes** sind dieselbe Anwendung ohne Oberfläche. Der Hauptrechner reicht Anfragen an sie weiter (`server/nodes.ts` und `server/nodeapi.ts`).

## Tests

`npm test` läuft ohne Netz und ohne Docker. Mojang, Paper, Modrinth, CurseForge und Docker sind darin nachgebaut, und zwar so streng wie das Original: Was der echte Dienst ablehnt, lehnt auch der nachgebaute ab.

Neue Logik bekommt einen Test für ihr Verhalten. Der Name des Tests ist ein deutscher Satz.

Änderst du `install.sh` oder etwas in `docker/`, prüf es mit `shellcheck install.sh docker/headland docker/headland-host`.

## Mit echten Containern

Starte Headland mit deinem eigenen Docker und einem Ordner nur zum Ausprobieren:

```sh
npm run build
DATA_DIR=/tmp/headland RUN_AS=$(id -u):$(id -g) npm start
```

Willst du kein echtes Minecraft laden, bau den kleinen Testserver und leg damit einen Server mit **Eigene Datei** an. Er braucht wenig Speicher, startet in einer Sekunde und kennt Befehle wie `testjoin Emi`, `testchat Mia Hallo` und `testcrash`:

```sh
sh test/testserver/build.sh /tmp/testserver.jar
```

## Texte und Sprachen

Der deutsche Text im Code ist zugleich der Schlüssel für die Übersetzung. Auf dem Server und in `shared` steht davor ein `m`, in der Oberfläche ein `t`:

```ts
throw new Refusal(409, m`Auf ${name} läuft gerade ein Backup`)
```

Zahlen, Zeiten und Größen setzt Headland in der Schreibweise der jeweiligen Sprache ein. Zählst du etwas, nimm ``plural(anzahl, t`Backup`, t`Backups`)``. Braucht eine Sprache mehr als eine Mehrzahl, steht in ihrer Datei beides mit einem senkrechten Strich: `serwery|serwerów`. Hat ein Wort zwei Bedeutungen, hängst du einen Hinweis an, der nie zu sehen ist: ``t`Server¦mehrere` ``.

Die Übersetzungen liegen in `shared/languages`, eine Datei je Sprache. `npm run texte` sortiert sie, räumt Überflüssiges weg und zeigt, was fehlt und wo Platzhalter nicht passen. Fehlt eine Übersetzung, erscheint der deutsche Text. Ein Test lässt das nicht auf `main`.

Eine neue Sprache brauchst du an drei Stellen:

1. In `shared/speech.ts` unter `LANGUAGES`, mit Namen und Gebietsschema.
2. Als Datei in `shared/languages`, zum Beispiel `pt.json`, und in `web/src/lib/catalogs.ts`.
3. In den Listen von `install.sh` und der Beschreibung von `HEADLAND_LANGUAGE`.

## Themes

Alle Themes stehen in `shared/look.ts`: Farben, Form, Schrift und Hintergrund. Daraus schreibt `npm run themes` die Datei `web/src/themes.css` und die Farben für das erste Bild in `web/public/theme.js`. Beide änderst du nicht von Hand.

Die Formen sind in `web/src/forms.css` beschrieben, dort stehen nur Variablen und nie eine feste Farbe. Die bewegten Hintergründe zeichnet `web/src/ui/scenes.ts` mit wenigen, großen Bildpunkten, damit sie kaum Leistung brauchen. Ein Test prüft in jedem Theme, ob Text und Linien stark genug zu sehen sind.

## Demo für den Browser

```sh
npm run demo:build
```

Der Befehl startet Headland mit erfundenen Daten, zeichnet anderthalb Minuten lang auf, was es antwortet, und baut daraus eine Seite ohne Server. Befehle, Starten und Stoppen, Backups und Installationen spielt sie im Browser nach.

Das Ergebnis liegt in `demo/dist`. Es besteht nur aus Dateien und läuft auf jedem Webserver. Die Sprache richtet sich nach dem Browser, mit `?lang=en` an der Adresse gibst du sie vor. Ebenso öffnet `?theme=nether` ein bestimmtes Theme.

Im Repository der Website gehört der Inhalt von `demo/dist` nach `public/headland/demo`. Kopier ihn nach einer neuen Version dorthin, dazu die Anleitungen aus `docs` nach `projekte/headland/doku` und die `CHANGELOG.md` nach `projekte/headland`.

## Neue Version veröffentlichen

1. Setz die Version mit `npm version 0.3.0 --no-git-tag-version`.
2. Schreib den Eintrag oben in den [Changelog](../CHANGELOG.md), mit der Überschrift `## 0.3.0 (JJJJ-MM-TT)`.
3. Bring beides auf `main`.

Den Rest erledigt GitHub. Der Workflow **Docker-Image** baut das Image für `amd64` und `arm64`, startet es zur Probe und legt es als `latest`, `0.3.0` und `0.3` in die Registry. Danach entsteht das Release mit dem Text aus dem Changelog. Ein Release gibt es nur, wenn die Version neu ist, `latest` folgt jeder Änderung auf `main`.

## Das Repository einrichten

Diese Schritte sind nur einmal nötig. Den ersten brauchst du nur, wenn dein Repository anders heißt.

1. Ersetz `MaximilianGT500/headland` und `ghcr.io/maximiliangt500/headland` im ganzen Projekt durch deinen Namen. Docker erlaubt im Namen des Images nur Kleinbuchstaben.
2. Lad das Projekt auf GitHub hoch, zuerst privat, und sieh nach, ob alle Workflows grün sind.
3. Verlang unter **Settings › Rules** für `main` einen Pull Request und die Prüfungen aus `ci.yml`.
4. Schalte unter **Settings › Security** die Meldung von Sicherheitslücken ein.
5. Lad unter **Settings › General** bei **Social preview** das Bild `docs/bilder/social-preview.png` hoch. Es erscheint, wenn jemand den Link teilt.
6. Trag auf der Startseite des Repositorys unter **About** Beschreibung, Website und Themen ein, zum Beispiel `minecraft`, `minecraft-server`, `docker`, `game-server`, `panel`, `modpack` und `self-hosted`.
7. Mach das Repository öffentlich. Erst dann funktioniert der Befehl zur Installation, denn er lädt das Skript von GitHub.
8. Ist der Workflow **Docker-Image** zum ersten Mal durchgelaufen, mach auch das Image öffentlich. GitHub legt neue Pakete privat an, und dann kann es niemand ohne Anmeldung laden. Öffne auf der Startseite des Repositorys unter **Packages** das Paket `headland`, dann **Package settings** und ganz unten **Change visibility**.
