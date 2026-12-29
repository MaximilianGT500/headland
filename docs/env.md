# Die .env erklärt

In der `.env` steht, unter welcher Adresse Headland erreichbar ist und womit es Docker benutzt. Alles andere stellst du im Browser unter **Einstellungen** ein. Du brauchst die Datei nur, wenn der Standard nicht passt.

- [So änderst du sie](#so-änderst-du-sie)
- [Fertige Beispiele](#fertige-beispiele)
- [Adresse und Port](#adresse-und-port)
- [HTTPS](#https)
- [Minecraft-Server](#minecraft-server)
- [SFTP](#sftp)
- [Node](#node)
- [Nur das Panel](#nur-das-panel)
- [Selten nötig](#selten-nötig)
- [Ohne Container](#ohne-container)
- [Typische Fehler](#typische-fehler)

## So änderst du sie

Mit dem Installationsskript:

```sh
sudo headland env
```

Der Befehl öffnet die Datei, prüft sie beim Speichern und startet Headland mit den neuen Werten. Ohne ihn liegt die `.env` neben der `compose.yaml`, und du übernimmst Änderungen so:

```sh
docker compose up -d
```

Deine Minecraft-Server laufen dabei weiter. Ein `docker compose restart` reicht nicht, er liest die Datei nicht neu.

Geschrieben wird `NAME=wert`, ohne Leerzeichen um das Gleichheitszeichen. Zeilen mit `#` am Anfang zählen nicht.

## Fertige Beispiele

### Domain, Caddy kümmert sich um HTTPS

```ini
DOMAIN=panel.example.com
COMPOSE_PROFILES=caddy
TRUST_PROXY=1
```

### Domain, du hast schon einen Webserver

```ini
DOMAIN=panel.example.com
TRUST_PROXY=1
```

Wie du ihn einrichtest, steht unter [Eigener Webserver](https.md#eigener-webserver).

### Im Heimnetz, ohne Domain

```ini
APP_BIND=0.0.0.0
```

Headland antwortet dann unter `http://ADRESSE-DES-RECHNERS:8080`. Ohne HTTPS geht dein Passwort lesbar durchs Netz, mach das also nur zu Hause.

### Ein weiterer Rechner als Node

```ini
NODE_KEY=hier-steht-der-schlüssel-aus-headland
APP_BIND=0.0.0.0
APP_PORT=8081
SFTP_BIND=127.0.0.1
```

Mehr dazu unter [Nodes](nodes.md).

### Nur das Panel, die Server laufen auf Nodes

```ini
PANEL_ONLY=1
DOCKER_SOCKET=/dev/null
```

Headland legt dann auf diesem Rechner keine Server an und kommt nicht mehr an Docker heran. Unter Windows lässt du die zweite Zeile weg.

## Adresse und Port

| Variable      | Standard    | Bedeutung                                                                                                                                        |
| ------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_PORT`    | `8080`      | Der Port der Oberfläche auf deinem Rechner                                                                                                       |
| `APP_BIND`    | `127.0.0.1` | Wer den Port erreicht. `127.0.0.1` ist nur der Rechner selbst, `0.0.0.0` sind alle.                                                              |
| `TRUST_PROXY` | `0`         | `1`, wenn ein Webserver davorsteht. Dann liest Headland die Adresse der Besucher aus dessen Kopfzeile. Ohne Webserver davor muss es `0` bleiben. |

Docker öffnet Ports an `ufw` vorbei. Mit `APP_BIND=0.0.0.0` hilft deshalb nur eine Firewall vor dem Rechner, zum Beispiel die deines Anbieters.

## HTTPS

| Variable           | Standard | Bedeutung                                                                                                        |
| ------------------ | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`           | leer     | Die Domain, unter der Headland erreichbar ist. Caddy holt dafür das Zertifikat, der Befehl `headland` zeigt sie. |
| `COMPOSE_PROFILES` | leer     | Mit `caddy` startet Caddy mit. Die Ports 80 und 443 müssen dafür frei sein.                                      |

## Minecraft-Server

| Variable         | Standard                     | Bedeutung                                                                                                                                                               |
| ---------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT_RANGE`     | `25565-25664`                | Aus diesem Bereich nimmt Headland den Port für einen neuen Server. Du kannst beim Anlegen auch einen anderen eintragen.                                                 |
| `JAVA_IMAGE`     | `eclipse-temurin:{java}-jre` | Woher das Java kommt. `{java}` ersetzt Headland durch 8, 11, 17, 21 oder 25, je nachdem, was der Server braucht. Es passt jedes Image, in dem `java` im Pfad liegt.     |
| `DATABASE_IMAGE` | `mariadb:12.3`               | Das Image für [Datenbanken](server.md#datenbanken). Es startet erst mit der ersten Datenbank. Nimm eine andere Version nur nach oben, zurück geht es bei MariaDB nicht. |

## SFTP

SFTP ist aus, bis du es unter **Verwaltung › Einstellungen** einschaltest.

| Variable    | Standard  | Bedeutung                                                                  |
| ----------- | --------- | -------------------------------------------------------------------------- |
| `SFTP_PORT` | `2022`    | Der Port für Programme wie FileZilla oder WinSCP                           |
| `SFTP_BIND` | `0.0.0.0` | Wer ihn erreicht. Mit `127.0.0.1` ist er nur für den Rechner selbst offen. |

## Node

| Variable        | Standard | Bedeutung                                                                                                                                     |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_KEY`      | leer     | Steht hier ein Schlüssel, gehört der Rechner zu einer anderen Headland und hat keine eigene Oberfläche. Du bekommst ihn dort unter **Nodes**. |
| `HEADLAND_FROM` | leer     | Die Adresse des Panels, von dem sich der Node das Programm holt. Das Installationsskript trägt sie ein.                                       |

## Nur das Panel

| Variable        | Standard               | Bedeutung                                                                                                                                     |
| --------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `PANEL_ONLY`    | `0`                    | Mit `1` laufen auf diesem Rechner keine Minecraft-Server, und Headland fragt nicht nach Docker. Ohne diese Zeile stellst du es im Browser um. |
| `DOCKER_SOCKET` | `/var/run/docker.sock` | Welchen Socket die `compose.yaml` in den Container legt. `/dev/null` nimmt ihm den Zugriff auf Docker.                                        |

## Selten nötig

| Variable            | Standard                      | Bedeutung                                                                                                                                                                                     |
| ------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TZ`                | `Europe/Berlin`               | Zeitzone für Zeitpläne, tägliche Backups und den Verlauf                                                                                                                                      |
| `HEADLAND_LANGUAGE` | `de`                          | Sprache von Headland, bis unter **Einstellungen** eine andere gewählt ist: `de`, `en`, `fr`, `es`, `it`, `nl`, `pl` oder `pt`                                                                 |
| `RUN_AS`            | `1000:1000`                   | Benutzer und Gruppe, unter denen Headland und die Minecraft-Server laufen. Bevor du sie änderst, stopp deine Server. Headland übergibt den Ordner `data` dann beim nächsten Start.            |
| `APP_TAG`           | `latest`                      | Welche Fassung des Images läuft, zum Beispiel `0.4` oder `0.4.0`                                                                                                                              |
| `DOCKER_HOST`       | `unix:///var/run/docker.sock` | Wo Headland Docker findet. Ein Socket-Proxy geht als `tcp://proxy:2375`.                                                                                                                      |
| `DATA_HOST_DIR`     | leer                          | Der Ordner `data` aus Sicht des Rechners, zum Beispiel `/opt/headland/data`. Headland findet ihn selbst. Nötig ist er nur, wenn beim Start steht, dass es den eigenen Container nicht findet. |

## Ohne Container

Startest du Headland [direkt mit Node.js](installation.md#ohne-container-für-headland), gelten statt `APP_PORT` und `APP_BIND` diese drei:

| Variable   | Standard    | Bedeutung                                        |
| ---------- | ----------- | ------------------------------------------------ |
| `PORT`     | `8080`      | Der Port der Oberfläche                          |
| `HOST`     | `127.0.0.1` | Die Adresse, an der sie lauscht                  |
| `DATA_DIR` | `data`      | Der Ordner für Welten, Backups und Einstellungen |

## Typische Fehler

| Was passiert                                            | Woran es liegt                                                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Eine Änderung wirkt nicht                               | `docker compose restart` liest die Datei nicht neu. Nimm `docker compose up -d` oder `sudo headland env`.              |
| „Zu viele Versuche“, obwohl du dich nicht vertippt hast | `TRUST_PROXY` steht auf `0`, obwohl ein Webserver davorsteht. Headland hält dann alle Besucher für denselben.          |
| „… stimmt nicht“ beim Start                             | Der Wert hat die falsche Form. Die Meldung nennt den Namen und ein Beispiel.                                           |
| „Zugriff auf Docker ist nicht erlaubt“                  | Headland läuft ohne Container, und der Benutzer gehört nicht zur Gruppe `docker`. Füg ihn hinzu und melde dich neu an. |
