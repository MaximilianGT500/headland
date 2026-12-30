# Betrieb

- [Der Befehl `headland`](#der-befehl-headland)
- [Aktualisieren](#aktualisieren)
- [Welten sichern](#welten-sichern)
- [Fernsicherung](#fernsicherung)
- [Headland selbst sichern](#headland-selbst-sichern)
- [Auf einen anderen Rechner umziehen](#auf-einen-anderen-rechner-umziehen)
- [Passwort vergessen](#passwort-vergessen)
- [Benachrichtigungen](#benachrichtigungen)
- [Statusseite und Abzeichen](#statusseite-und-abzeichen)
- [Prometheus und API](#prometheus-und-api)
- [Was Headland speichert und wie lange](#was-headland-speichert-und-wie-lange)
- [Mit wem Headland spricht](#mit-wem-headland-spricht)
- [Entfernen](#entfernen)

## Der Befehl `headland`

Das Installationsskript richtet ihn ein. Auf einem [Node](nodes.md) fehlen die Befehle für Personen und Sicherungen, die liegen beim Hauptrechner.

| Befehl                          | Was er tut                                                              |
| ------------------------------- | ----------------------------------------------------------------------- |
| `sudo headland`                 | Zeigt ein Menü mit allem, was du hier brauchst                          |
| `sudo headland status`          | Zeigt Zustand, Adresse, Version und wie viele Server laufen             |
| `sudo headland logs`            | Zeigt das Protokoll und liest mit                                       |
| `sudo headland start`, `stop`   | Startet Headland oder hält es an. Deine Minecraft-Server laufen weiter. |
| `sudo headland restart`         | Startet Headland neu                                                    |
| `sudo headland env`             | Öffnet die [`.env`](env.md) und übernimmt, was du änderst               |
| `sudo headland update`          | Sichert die Einstellungen und spielt die neueste Version ein            |
| `sudo headland backup [ordner]` | Sichert Personen, Einstellungen und Verlauf                             |
| `sudo headland restore <datei>` | Spielt so eine Sicherung ein                                            |
| `sudo headland code`            | Zeigt die Adresse für das erste Konto                                   |
| `sudo headland users`           | Zeigt alle Personen                                                     |
| `sudo headland password <name>` | Setzt ein vergessenes Passwort zurück                                   |
| `sudo headland uninstall`       | Entfernt Headland und seine Container, die Daten bleiben                |

## Aktualisieren

```sh
sudo headland update
```

Läuft Headland aus einem ZIP, entpackst du das neue über den alten Ordner und startest dann `sudo bash install.sh --update` darin. `data` und `.env` bleiben.

Deine Minecraft-Server laufen weiter, nur die Oberfläche ist ein paar Sekunden weg. Vorher sichert der Befehl Personen und Einstellungen nach `backups`, die letzten drei Stände bleiben. Scheitert das Update, gelten die alten Einstellungen.

Mit Docker Compose von Hand:

```sh
docker compose pull
docker compose up -d
```

Was neu ist, steht im [Changelog](../CHANGELOG.md).

## Welten sichern

Backups legst du beim Server unter **Backups** an, oder du lässt es eine [Aufgabe](server.md#aufgaben) machen. Der Server darf dabei weiterlaufen.

- Das erste Backup kopiert alles, jedes weitere nur, was sich geändert hat. Gleiche Teile liegen nur einmal auf der Platte.
- Ohne weitere Einstellung bleiben die letzten zehn, dazu sieben tägliche und vier wöchentliche. Das änderst du unter **Einstellungen › Server**.
- Ein Backup, das du mit **Dauerhaft behalten** markierst, räumt Headland nie auf.
- Zurückholen kannst du alles oder einzelne Ordner. Den jetzigen Stand sichert Headland vorher.
- **Unversehrtheit prüfen** liest ein Backup ganz durch und meldet beschädigte Teile.

Einzelne Dinge holst du ohne den Rest zurück: einen [Ausschnitt der Karte](server.md#welten-und-karte), den [Stand eines Spielers](server.md#spieler) oder die [frühere Fassung einer Datei](server.md#dateien-und-sftp).

## Fernsicherung

Backups auf demselben Rechner helfen nicht, wenn er kaputtgeht. Unter **Verwaltung › Fernsicherung** legst du jedes Backup zusätzlich woanders ab:

- in einem S3-Speicher, zum Beispiel von Hetzner, Backblaze, Cloudflare, AWS oder deinem eigenen MinIO,
- oder über SFTP auf einem anderen Rechner.

Gib eine Passphrase an. Dann ist alles mit AES-256 verschlüsselt, bevor es deinen Rechner verlässt. Bewahr sie außerhalb des Rechners auf, ohne sie öffnet niemand die Backups, auch du nicht.

Auf einem neuen Rechner richtest du dieselbe Fernsicherung ein. Headland zeigt dann alle Server, die dort liegen, und holt sie mit **Zurückholen** samt Welten, Einstellungen und Aufgaben zurück.

## Headland selbst sichern

```sh
sudo headland backup
```

Die Datei landet in `/opt/headland/backups` und enthält Personen, Einstellungen, Schlüssel, dein Logo und den Verlauf, aber keine Welten. Bewahr sie gut auf. So spielst du sie ein:

```sh
sudo headland restore /opt/headland/backups/headland-2026-12-24-120000.tar.gz
```

Ohne den Befehl `headland`:

```sh
docker compose exec -T headland headland backup > headland.tar.gz
docker compose stop headland
docker compose run --rm -T --no-deps headland headland restore < headland.tar.gz
docker compose up -d
```

## Auf einen anderen Rechner umziehen

Am einfachsten machst du den neuen Rechner zuerst zum [Node](nodes.md) und ziehst die Server einzeln um. Sie sind dann nur kurz aus.

Soll alles auf einmal mit, kopierst du den ganzen Ordner. Liegt Headland bei dir nicht unter `/opt/headland`, nimmst du deinen Pfad:

1. Stopp in Headland alle Server.
2. Nimm Headland auf dem alten Rechner heraus, die Daten bleiben liegen: `sudo headland uninstall`
3. Kopier den Ordner auf den neuen Rechner, mit Rechten und Besitzern. `rsync` muss dafür auf beiden Rechnern installiert sein:

   ```sh
   sudo rsync -aHAX --numeric-ids /opt/headland/ root@neuer-rechner:/opt/headland/
   ```

4. Starte dort das Skript. Es findet die Dateien und richtet nur ein, was fehlt:

   ```sh
   sudo bash /opt/headland/install.sh
   ```

5. Trag im DNS die neue Adresse ein.

## Passwort vergessen

```sh
sudo headland password emi
```

Headland setzt ein neues Passwort und zeigt es an. Dabei beendet es alle Sitzungen dieser Person und schaltet ihren zweiten Faktor aus. Ohne den Befehl `headland`:

```sh
docker compose exec headland headland password emi
```

## Benachrichtigungen

Headland meldet sich auf drei Wegen: in der [Glocke](#die-glocke) in der Oberfläche, [auf deinen Geräten](#auf-dem-handy-und-am-rechner) und [in euren Kanälen](#in-euren-kanälen). Für jeden Weg wählst du aus, was dich interessiert:

| Thema     | Ereignisse                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whitelist | Jemand möchte mitspielen, steht vor der Tür, wurde eingeladen, rückt nach, sein Zugang ist abgelaufen, oder jemand war zu lange nicht da                      |
| Server    | Abgestürzt, ruckelt, gestartet, gestoppt, CPU, Arbeitsspeicher oder Speicherplatz knapp, Rechner nicht erreichbar                                             |
| Spieler   | Zum ersten Mal da, gekommen, gegangen, gestorben, einen Fortschritt geschafft                                                                                 |
| Betrieb   | Backup fertig oder gescheitert, [Aufgabe](server.md#aufgaben) gescheitert, Updates verfügbar, Anmeldung von einem neuen Gerät, Termin steht an, Wochenbericht |

Den Wochenbericht gibt es montags um neun: wer wie lange gespielt hat und ob der Server abgestürzt ist.

### Die Glocke

Sie steht oben neben dem Namen und zeigt, wie viel neu ist. Jede Person hat ihre eigene Auswahl und sieht nur, was sie sehen darf. Was die Whitelist betrifft, bekommt nur, wer bei dem Server das Recht **Spieler** hat.

- **Wartet auf dich** steht ganz oben: Anfragen nimmst du dort gleich an, und wer vor der Tür steht, kommt mit einem Klick rein. Einen abgestürzten Server startest du dort wieder.
- **Benachrichtigungen einstellen** öffnet die Auswahl nach Ereignis und nach Server. Mit **Gleich zeigen** erscheint jede Neuigkeit auch sofort am Rand.
- **Auch wenn diese Leute kommen:** Such dir einzelne Spieler aus. Du findest das unter **Spieler** bei jeder Person.

### In euren Kanälen

Unter **Verwaltung › Benachrichtigungen** verbindest du Discord, Telegram, Slack, ntfy oder eine eigene Adresse, auf Wunsch für jeden Server einen anderen Kanal. Dorthin geht auf Wunsch auch der Chat aus dem Spiel.

Bei Discord hält eine Statusnachricht außerdem laufend fest, welche Server an sind und wer spielt. Soll der Chat auch in die andere Richtung gehen, verbinde einen [eigenen Bot](verwaltung.md#discord). Eine eigene Adresse bekommt jedes Ereignis als JSON per `POST`. Der Kopf `x-headland-signature` enthält die Unterschrift mit HMAC-SHA256, damit dein Programm prüfen kann, ob die Nachricht echt ist.

### Auf dem Handy und am Rechner

Unter **Konto › Benachrichtigungen auf deinen Geräten** meldet sich Headland auch direkt auf deinem Gerät, sogar wenn der Browser zu ist. Jede Person entscheidet selbst, was sie bekommt, und erfährt nur von Servern, die sie sehen darf.

- Headland braucht dafür eine Domain mit [HTTPS](https.md).
- Auf iPhone und iPad geht es ab iOS 16.4. Leg Headland dort zuerst über **Teilen** auf den Home-Bildschirm und öffne es von dort.
- **Nachts Ruhe:** Du bestimmst, von wann bis wann. Abstürze, knapper Speicher und ausgefallene Rechner kommen trotzdem.
- Zugestellt wird über den Dienst des Browsers, also Google, Mozilla, Apple oder Microsoft. Den Inhalt verschlüsselt Headland vorher, lesen kann ihn nur dein Gerät.

## Statusseite und Abzeichen

Unter `/status` sehen auch Leute ohne Konto, welche Server laufen. Ein Server erscheint dort erst, wenn du es bei ihm unter **Einstellungen › Server** einschaltest, auf Wunsch mit Spielerzahl oder Namen. Überschrift, Text und [Hinweise](verwaltung.md#hinweise) legst du in der Verwaltung fest.

Für deine Website oder ein Forum gibt es zu jedem dieser Server ein Abzeichen. Die acht Zeichen stehen in der Adresse des Servers in Headland:

```html
<img src="https://panel.example.com/api/status/k3v9x2ab.svg" alt="Survival" />
```

## Prometheus und API

Alles, was die Oberfläche kann, geht auch über die Schnittstelle unter `/api`. Leg unter **Konto › API-Schlüssel** einen an, für alle Server oder nur für einen, zum Zuschauen, Moderieren oder Verwalten:

```sh
curl -H 'Authorization: Bearer hl_dein-schlüssel' https://panel.example.com/api/servers
```

Einen Server neu starten:

```sh
curl -X POST -H 'Authorization: Bearer hl_dein-schlüssel' -H 'Content-Type: application/json' \
  -d '{"action":"restart"}' https://panel.example.com/api/servers/k3v9x2ab/power
```

Messwerte für Prometheus liegen unter `/api/metrics`. Der Schlüssel dafür muss einem Administrator gehören und für alle Server zum Verwalten gelten:

```yaml
scrape_configs:
  - job_name: headland
    scheme: https
    metrics_path: /api/metrics
    authorization:
      credentials: hl_dein-schlüssel
    static_configs:
      - targets: [panel.example.com]
```

| Messwert                                                             | Was er zeigt                                      |
| -------------------------------------------------------------------- | ------------------------------------------------- |
| `headland_server_up`                                                 | Ob der Server läuft                               |
| `headland_server_players`, `headland_server_slots`                   | Spieler online und erlaubte Spieler               |
| `headland_server_tick_milliseconds`                                  | Dauer eines Ticks im Schnitt, ab 50 ms ruckelt es |
| `headland_server_cpu_percent`                                        | CPU, 100 ist ein Kern                             |
| `headland_server_memory_bytes`, `headland_server_memory_limit_bytes` | Belegter und erlaubter Arbeitsspeicher            |
| `headland_host_memory_bytes`, `headland_host_memory_used_bytes`      | Arbeitsspeicher jedes Rechners                    |
| `headland_host_disk_bytes`, `headland_host_disk_used_bytes`          | Speicherplatz jedes Rechners                      |

## Was Headland speichert und wie lange

Alles liegt im Ordner `data` neben der `compose.yaml`:

| Ordner oder Datei | Darin                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `headland.db`     | Personen, Rechte, Einstellungen, Schlüssel für andere Dienste, Verlauf und Messwerte         |
| `servers`         | Ein Ordner je Minecraft-Server mit Welten, Plugins und Einstellungen                         |
| `backups`         | Die Backups, in Blöcke zerlegt. Ansehen und herunterladen kannst du sie in der Oberfläche    |
| `database`        | Die Datenbanken deiner Plugins                                                               |
| `brand`           | Dein Logo, das Symbol und das Bild der Anmeldung                                             |
| `cache`           | Heruntergeladene Software, Modpacks und Bilder. Du darfst ihn löschen, wenn Headland aus ist |

| Was                                         | Wie lange                               |
| ------------------------------------------- | --------------------------------------- |
| Ereignisse wie Chat, Beitritte und Befehle  | 30 Tage                                 |
| Messwerte                                   | 30 Tage, davon zwei in voller Auflösung |
| Auslastung und Erreichbarkeit der Rechner   | 30 Tage                                 |
| Besuche der Spieler                         | ein Jahr                                |
| Spielzeit und letzte IP-Adresse der Spieler | bis du den Server löschst               |
| Anmeldungen mit Gerät und IP-Adresse        | 30 Tage nach dem letzten Besuch         |
| Passkeys und verbundene Konten              | bis du sie löschst                      |
| Orte auf der Karte                          | bis du sie löschst                      |
| Notizen, Verwarnungen und Sperren           | bis du sie löschst                      |
| Einträge der Whitelist und wer kam wie      | bis die Person nicht mehr drauf steht   |
| Verlauf der Whitelist                       | 180 Tage                                |
| Wer vergeblich beitreten wollte             | 14 Tage danach, ausgeblendet 180 Tage   |
| Schlüssel und wer sie eingelöst hat         | bis du sie löschst                      |
| Neuigkeiten in der Glocke                   | 30 Tage                                 |
| Nachrichten für später                      | bis sie gelesen sind, höchstens 90 Tage |
| Termine und entschiedene Anfragen           | 60 Tage danach                          |
| Geräte für Benachrichtigungen               | bis du sie ausschaltest                 |
| Umfragen                                    | die letzten 20 je Server                |
| Wettbewerbe                                 | die letzten 40 je Server                |
| Bot-Token und verbundene Kanäle bei Discord | bis du sie trennst                      |
| Protokoll der Änderungen                    | ein Jahr                                |
| Gespräche mit der KI                        | 12 Stunden, nur im Arbeitsspeicher      |
| Wie oft die KI gefragt wurde, je Person     | 90 Tage                                 |

## Mit wem Headland spricht

Headland schickt keine Nutzungsdaten an uns oder andere. Verbindungen nach draußen baut es nur auf, wenn es etwas braucht:

| Ziel                                                          | Wofür                                                                       |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Docker Hub                                                    | Java und MariaDB                                                            |
| Mojang, Paper, Purpur, Fabric, Quilt, Forge, NeoForge         | Versionen und Downloads der Software                                        |
| Mojang                                                        | Namen und Köpfe der Spieler                                                 |
| Mojang                                                        | Das Spiel selbst, für die Bilder der Gegenstände, abschaltbar               |
| Modrinth, CurseForge                                          | Mods, Plugins, Modpacks und Datenpakete                                     |
| GeyserMC                                                      | Geyser und Floodgate, wenn du Bedrock einrichtest, und Namen von dort       |
| GitHub, Modrinth, CurseForge                                  | Zweimal am Tag, ob es neue Versionen gibt, abschaltbar                      |
| GitHub, Projekt `misode/mcmeta`                               | Namen von Gegenständen, Biomen und Fortschritten, Befehle zum Ergänzen      |
| Discord, GitHub, Google oder dein Anmeldedienst               | Nur, wenn du ihn unter **Verwaltung › Anmeldung** einrichtest               |
| mclo.gs                                                       | Nur, wenn du ein Protokoll teilst                                           |
| Discord, für den Bot                                          | Nur, wenn du ihn unter **Verwaltung › Discord** verbindest                  |
| Der Anbieter deiner KI                                        | Nur, wenn du unter **Verwaltung › KI** einen verbindest und jemand fragt    |
| Discord, Telegram, Slack, ntfy, dein S3-Speicher oder Rechner | Nur, wenn du es einrichtest                                                 |
| Google, Mozilla, Apple, Microsoft                             | Nur, wenn du Benachrichtigungen auf einem Gerät einschaltest, verschlüsselt |

Der Browser lädt alles von Headland selbst, auch Schriften und Bilder. Die Köpfe der Spieler, die im Discord-Kanal neben ihren Nachrichten stehen, holt sich Discord bei mc-heads.net.

## Entfernen

```sh
sudo headland uninstall
```

Das beendet Headland und alle seine Minecraft-Server auf diesem Rechner und entfernt die Container. Die Server speichern vorher ihre Welten. Welten, Backups und Einstellungen bleiben, bis du sie selbst löschst. Den Befehl dafür zeigt es am Ende an.
