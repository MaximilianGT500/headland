# Installation

Headland läuft als ein Container neben deinen Minecraft-Servern. Du richtest es in etwa fünf Minuten ein, am einfachsten mit dem Skript.

- [Was du brauchst](#was-du-brauchst)
- [Was auf welchem Rechner läuft](#was-auf-welchem-rechner-läuft)
- [Mit dem Installationsskript](#mit-dem-installationsskript)
- [Mit Docker Compose](#mit-docker-compose)
- [Aus dem Quellcode](#aus-dem-quellcode)
- [Ohne Container für Headland](#ohne-container-für-headland)
- [Unter Windows](#unter-windows)
- [Unter macOS](#unter-macos)
- [Nur ansehen](#nur-ansehen)
- [Der erste Start](#der-erste-start)
- [Wenn etwas nicht klappt](#wenn-etwas-nicht-klappt)

## Was du brauchst

| Was             | Wie viel                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Rechner         | Linux mit `amd64` oder `arm64`, gemietet oder zu Hause. Root-Rechte sind nötig. Windows geht mit [Docker Desktop](#unter-windows). |
| Arbeitsspeicher | Etwa 140 MB für Headland. Dazu kommen deine Server, ein kleiner braucht 2 GB, ein großes Modpack 8 GB und mehr.                    |
| Speicherplatz   | Etwa 400 MB für das Image. Welten und Backups brauchen meist mehr als 10 GB.                                                       |
| Docker          | Ab Version 25, mit Compose ab 2.24. Fehlt Docker, richtet das Skript es ein.                                                       |
| Ports           | `25565` für deine Spieler. Für jeden weiteren Server einen mehr, normalerweise von `25566` an aufwärts.                            |
| Domain          | Freiwillig. Ohne Domain erreichst du Headland über einen [SSH-Tunnel](https.md#ssh-tunnel).                                        |

Läuft Docker auf einem virtuellen Server mit OpenVZ oder LXC, frag zuerst deinen Anbieter, ob Container erlaubt sind.

## Was auf welchem Rechner läuft

Headland besteht aus dem Panel, das ist die Oberfläche im Browser, und deinen Minecraft-Servern. Beides kann auf einem Rechner laufen oder getrennt:

| Aufteilung                         | Wann sie passt                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Alles auf einem Rechner            | Für die meisten. Weitere Rechner kommen später als [Nodes](nodes.md) dazu.                              |
| Nur das Panel, die Server woanders | Das Panel liegt auf einem kleinen gemieteten Rechner, gespielt wird auf starken Rechnern zu Hause.      |
| Panel mit Servern und Nodes dazu   | Ein Rechner reicht nicht mehr, oder Freunde stellen einen dazu. Server ziehen zwischen den Rechnern um. |

Festlegen musst du dich nicht. Du änderst es im Browser unter **Verwaltung › Nodes** oder im Menü des Skripts.

## Mit dem Installationsskript

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash
```

Das Skript prüft zuerst den Rechner und stellt dann ein paar Fragen. Du wählst mit den Pfeiltasten, Enter geht weiter, Esc geht einen Schritt zurück:

1. In welcher Sprache Headland spricht.
2. Was auf diesem Rechner laufen soll: alles, nur das Panel oder nur Minecraft-Server als Node.
3. Wie du das Panel erreichst: über eine Domain mit HTTPS, über deinen eigenen Webserver, im Heimnetz oder nur vom Rechner selbst. Mehr dazu unter [Domain und HTTPS](https.md).
4. Am Ende stehen alle Angaben untereinander, auch Ports, Zeitzone und Ordner. Jede Zeile lässt sich noch ändern. Erst mit **Loslegen** verändert das Skript etwas.

Danach läuft alles von selbst. Fehlt Docker, richtet es das offizielle Skript von get.docker.com ein. Dann holt es das Image, startet Headland und zeigt dir die Adresse, unter der du dein Konto anlegst.

Das fertige Image kommt aus der GitHub Container Registry. Lässt es sich von dort nicht laden, baut das Skript es auf deinem Rechner aus dem Quellcode, das dauert ein paar Minuten.

Was es tut, steht in `/var/log/headland-install.log`. Willst du das Skript vorher lesen, lade es herunter und starte es dann:

```sh
curl -fsSLO https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh
less install.sh
sudo bash install.sh
```

### Das Menü

Ist Headland eingerichtet, zeigt derselbe Aufruf ein Menü, und `sudo headland` auch. Dort aktualisierst du, änderst den Zugang, die Ports oder die Rolle, sicherst und spielst Sicherungen ein, liest das Protokoll mit, reparierst eine Installation oder entfernst sie. Alle Befehle für Skripte stehen unter [Betrieb](betrieb.md#der-befehl-headland).

### Optionen

Ohne Rückfragen geht es mit Optionen:

```sh
curl -fsSL https://raw.githubusercontent.com/MaximilianGT500/headland/main/install.sh | sudo bash -s -- --domain panel.example.com --yes
```

| Option             | Bedeutung                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `--role ROLLE`     | Was hier läuft: `all` für alles, `panel` nur für das Panel, `node` nur für Minecraft-Server                  |
| `--node SCHLÜSSEL` | Den Rechner als [Node](nodes.md) einrichten, den Schlüssel zeigt das Panel                                   |
| `--from ADRESSE`   | Adresse des Panels. Der Node holt sich das Programm dann von dort                                            |
| `--access ART`     | Zugang zum Panel: `domain` mit Caddy, `own` für deinen Webserver, `lan` im Heimnetz, `local` nur vom Rechner |
| `--domain NAME`    | Domain für HTTPS                                                                                             |
| `--proxy ART`      | Wer HTTPS übernimmt: `caddy` oder `own`. Sonst wählt das Skript                                              |
| `--port ZAHL`      | Port auf dem Rechner, Standard `8080`, als Node `8081`                                                       |
| `--bind ADRESSE`   | Adresse, an der der Port lauscht                                                                             |
| `--ports BEREICH`  | Ports für Minecraft-Server, Standard `25565-25664`                                                           |
| `--zone NAME`      | Zeitzone für Zeitpläne und Verlauf, zum Beispiel `Europe/Berlin`                                             |
| `--lang KÜRZEL`    | Sprache von Headland: `de`, `en`, `fr`, `es`, `it`, `nl`, `pl` oder `pt`                                     |
| `--dir ORDNER`     | Installationsordner, Standard `/opt/headland`                                                                |
| `--update`         | Eine bestehende Installation aktualisieren                                                                   |
| `--menu`           | Das Menü einer bestehenden Installation zeigen                                                               |
| `--check`          | Nur prüfen, ob der Rechner passt, ohne etwas zu verändern                                                    |
| `--yes`            | Keine Rückfragen                                                                                             |

Ein zweiter Aufruf mit Optionen ändert die Einstellungen und aktualisiert Headland dabei, zum Beispiel wenn du später eine Domain dazunimmst:

```sh
sudo bash /opt/headland/install.sh --domain panel.example.com
```

## Mit Docker Compose

Das Image liegt in der GitHub Container Registry unter `ghcr.io/maximiliangt500/headland`, für `amd64` und `arm64`.

```sh
mkdir headland && cd headland
curl -fsSLO https://raw.githubusercontent.com/MaximilianGT500/headland/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/MaximilianGT500/headland/main/.env.example
docker compose up -d
docker compose logs headland
```

Im Protokoll steht die Adresse zum Einrichten. Headland lauscht zuerst nur auf `127.0.0.1:8080`. Wie du es unter einer Domain erreichbar machst, steht unter [Domain und HTTPS](https.md), alle Einstellungen unter [Die .env erklärt](env.md).

Zwei Dinge bindet die `compose.yaml` ein:

- `./data` neben der Datei. Dort liegen Welten, Backups, Einstellungen und die Datenbank von Headland. Docker-Volumes gibt es nicht.
- Den Socket von Docker. Darüber startet Headland für jeden Minecraft-Server einen eigenen Container. Was das für die Sicherheit heißt, steht in der [SECURITY.md](https://github.com/MaximilianGT500/headland/blob/main/SECURITY.md#so-ist-headland-gesichert).

Headland gibt seine Root-Rechte beim Start ab und läuft als Benutzer 1000, deine Minecraft-Server auch. Ihnen gehört der Ordner `data`, andere Benutzer des Rechners können ihn nicht lesen. Eine andere Nummer trägst du als [`RUN_AS`](env.md#selten-nötig) ein.

Eigene Anpassungen schreibst du in eine `compose.override.yaml` daneben. Docker nimmt sie von selbst dazu, und ein Update lässt sie in Ruhe.

## Aus dem Quellcode

Hast du das Repository geklont oder als ZIP geladen, baut das Skript das Image an Ort und Stelle:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
sudo bash install.sh
```

Deine Daten liegen dann in diesem Ordner unter `data`. Von Hand geht dasselbe so:

```sh
cp .env.example .env
docker compose up -d --build
docker compose logs headland
```

## Ohne Container für Headland

Headland selbst läuft auch direkt mit Node.js 24 oder neuer. Docker brauchst du trotzdem, für die Minecraft-Server.

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci
npm run build
cp .env.example .env
npm start
```

Der Benutzer, der Headland startet, muss Docker bedienen dürfen, also zur Gruppe `docker` gehören. Trag seine Nummern als `RUN_AS` in die `.env` ein, `id` zeigt sie dir. Statt `APP_PORT` und `APP_BIND` nimmst du hier [`PORT` und `HOST`](env.md#ohne-container).

Damit Headland nach einem Neustart des Rechners wieder läuft, legst du einen Dienst an, zum Beispiel `/etc/systemd/system/headland.service`:

```ini
[Unit]
Description=Headland
After=network-online.target docker.service
Wants=network-online.target
Requires=docker.service

[Service]
User=emi
WorkingDirectory=/opt/headland
ExecStart=/usr/bin/node --env-file-if-exists=.env server/index.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now headland
```

## Unter Windows

Du brauchst [Docker Desktop](https://www.docker.com/products/docker-desktop/) und das ZIP von Headland.

1. Entpack das ZIP in einen Ordner, der bleiben darf. Dort liegen später auch deine Welten.
2. Klick doppelt auf `install.cmd`. Es fragt nach Sprache, Rolle, Zugang und Port, baut das Image, startet Headland und öffnet den Browser. Warnt Windows, weil die Datei aus dem Internet kommt, wähl **Weitere Informationen** und **Trotzdem ausführen**.
3. Fragt die Windows-Firewall, erlaub den Zugriff. Sonst erreicht dich niemand.

Rufst du `install.cmd` später noch einmal auf, zeigt es ein Menü zum Aktualisieren, Ändern und Anhalten. In PowerShell geht dasselbe mit Optionen, zum Beispiel nur das Panel im Heimnetz:

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1 -Role panel -Access lan
```

Für eine neue Version entpackst du das neue ZIP über den alten Ordner. `data` und `.env` bleiben, danach wählst du im Menü **Neu bauen und starten**.

Welten liest Docker von einer Windows-Festplatte langsamer als unter Linux. Wird es zäh, leg den Ordner in WSL ab, zum Beispiel unter `\\wsl$\Ubuntu\opt\headland`, und folge dort der Anleitung für Linux. Wie viel Arbeitsspeicher Docker benutzen darf, stellst du in Docker Desktop unter **Settings › Resources** ein.

## Unter macOS

Unter macOS läuft jeder Container in einer virtuellen Maschine. Zum Ausprobieren reicht das: Installier Docker Desktop und folge dem Weg [Aus dem Quellcode](#aus-dem-quellcode) von Hand. Für einen Server mit Spielern nimm einen Rechner mit Linux.

## Nur ansehen

Im Browser geht das ohne Installation, in der [Demo](https://lunoxia-studio.de/headland/demo/). Auf deinem Rechner startest du Headland mit erfundenen Servern, Spielern und Welten so:

```sh
git clone https://github.com/MaximilianGT500/headland.git
cd headland
npm ci
npm run build
npm run demo
```

Danach öffnest du `http://127.0.0.1:8080`. Docker brauchst du dafür nicht, und beim Beenden ist alles wieder weg.

## Der erste Start

1. Öffne die Adresse, die das Skript oder das Protokoll zeigt. Sie endet auf `/einrichten?code=…`.
2. Wähl die Sprache, einen Namen und ein Passwort mit mindestens zehn Zeichen. Das ist das Konto des Administrators.
3. Headland fragt, wo deine Minecraft-Server laufen. Nimmst du andere Rechner dazu, verbindest du sie gleich hier als [Nodes](nodes.md).
4. Trag die Adresse ein, unter der deine Spieler den Rechner erreichen. Headland zeigt sie dann überall zum Kopieren an.
5. Leg den ersten Server an. Beim ersten Mal lädt Headland Java, das dauert eine Minute.
6. Gib den Port in deiner Firewall frei, beim ersten Server `25565` für TCP. Steht der Rechner zu Hause, leitest du ihn auch im Router weiter.

Die Fragen findest du unter `/start` wieder, alles davon lässt sich auch in der **Verwaltung** ändern.

Was es sonst noch gibt, steht unter [Server, Modpacks und Welten](server.md). Die Adresse zum Einrichten zeigt dir auch dieser Befehl noch einmal:

```sh
sudo headland code
```

## Wenn etwas nicht klappt

| Was passiert                                         | Woran es liegt                                                                                                                                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Docker ist nicht erreichbar“                        | Der Dienst läuft nicht, oder der Socket fehlt in der `compose.yaml`. Prüf es mit `systemctl status docker`.                                                                                               |
| „Das Image … lässt sich nicht laden“                 | Der Rechner erreicht Docker Hub nicht, oder dort ist das Limit für heute erreicht. Warte ein paar Stunden, oder hol das Image selbst: `docker login`, danach `docker pull` mit dem Namen aus der Meldung. |
| „Port … ist schon belegt“                            | Ein anderes Programm nutzt ihn. Gib dem Server unter **Einstellungen** einen anderen, oder beende das andere Programm.                                                                                    |
| Spieler kommen nicht auf den Server, du selbst schon | Der Port ist in der Firewall, beim Anbieter oder im Router nicht frei. Teste mit einem Rechner außerhalb deines Netzes.                                                                                   |
| Die Seite lädt nicht                                 | Ohne Domain ist Headland nur auf dem Rechner selbst offen. Öffne einen [SSH-Tunnel](https.md#ssh-tunnel).                                                                                                 |
| „Headland findet seinen eigenen Container nicht“     | Trag in der `.env` als [`DATA_HOST_DIR`](env.md#selten-nötig) den vollen Pfad zum Ordner `data` ein.                                                                                                      |
| Ein Server startet nicht                             | Über der Konsole steht, woran es liegt, oft mit einem Knopf, der es behebt. Steht dort nichts, hilft die [Suche im Protokoll](server.md#konsole-und-protokoll).                                           |

Kommst du nicht weiter, eröffne ein [Issue](https://github.com/MaximilianGT500/headland/issues). Nimm vorher Passwörter und Adressen heraus.
