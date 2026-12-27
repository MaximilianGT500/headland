# Nodes

Ein Node ist ein weiterer Rechner mit Docker. Seine Server verwaltest du in derselben Oberfläche, sie laufen aber dort. Fällt der Hauptrechner aus, laufen sie weiter.

- [Einen Node hinzufügen](#einen-node-hinzufügen)
- [Nur das Panel](#nur-das-panel)
- [Einen Server umziehen](#einen-server-umziehen)
- [So reden die Rechner miteinander](#so-reden-die-rechner-miteinander)
- [Aktualisieren](#aktualisieren)
- [Entfernen](#entfernen)
- [Wenn etwas nicht klappt](#wenn-etwas-nicht-klappt)

## Einen Node hinzufügen

1. Öffne **Verwaltung › Nodes** und klick auf **Node hinzufügen**.
2. Gib dem Rechner einen Namen und trag seine Adresse ein. Erreichen deine Spieler ihn anders, trag diese Adresse dazu ein.
3. Klick auf **Weiter**. Headland zeigt einen Befehl für Linux und einen für Windows, in dem der Schlüssel schon steht. Du siehst ihn nur dieses eine Mal.
4. Führ den Befehl auf dem anderen Rechner aus, unter Linux im Terminal, unter Windows in PowerShell. Er sieht so aus:

   ```sh
   curl -fsSL https://panel.example.com/install.sh | sudo bash -s -- --node SCHLÜSSEL --port 8081 --from https://panel.example.com
   ```

5. Lass den Port `8081` in der Firewall des Nodes für die Adresse deines Panels offen, und nur für die.

Skript und Programm kommen von deinem eigenen Panel, der Node hat also immer dieselbe Version. Das Skript wartet, bis das Panel sich gemeldet hat, und nach ein paar Sekunden steht der Node dort auf **Verbunden**. Beim Anlegen eines Servers wählst du jetzt aus, wo er laufen soll, oder du überlässt es Headland. Standort, Wartung und eine Grenze für den Arbeitsspeicher stellst du unter [Verwaltung](verwaltung.md#rechner-und-server) ein.

Der andere Rechner muss das Panel dafür erreichen. Hast du es unter `localhost` geöffnet, trag im Fenster die Adresse ein, die es im Netz hat. Geht das nicht, kopierst du den Ordner von Headland auf den Rechner und startest das Skript dort:

```sh
sudo bash install.sh --node SCHLÜSSEL --port 8081
```

Mit Docker Compose von Hand reichen auf dem Node diese Zeilen in der [`.env`](env.md#node):

```ini
NODE_KEY=hier-steht-der-schlüssel-aus-headland
APP_BIND=0.0.0.0
APP_PORT=8081
SFTP_BIND=127.0.0.1
```

## Nur das Panel

Sollen auf dem Hauptrechner gar keine Minecraft-Server laufen, wählst du bei der Einrichtung **Nur das Panel**. Später geht es unter **Verwaltung › Nodes**: Öffne den Hauptrechner, klick auf **Bearbeiten** und schalte **Minecraft-Server auf diesem Rechner** aus. Liegen dort noch welche, zieh sie zuerst um.

Der Rechner braucht dann nur die etwa 140 MB für Headland selbst, und neue Server entstehen nur noch auf Nodes. Mit [`PANEL_ONLY`](env.md#nur-das-panel) in der `.env` nimmst du ihm dazu den Zugriff auf Docker ganz weg, das Installationsskript macht das von selbst.

## Einen Server umziehen

Öffne den Server und wähl im Menü **Umziehen**. Welten, Einstellungen, Backups, Aufgaben und Rechte kommen mit. Läuft der Server, stoppt Headland ihn und startet ihn am neuen Ort wieder. Ist der Port dort schon vergeben, bekommt er einen neuen.

Erst wenn drüben alles angekommen ist, verschwindet der Server am alten Ort. Bricht der Umzug ab, bleibt er, wo er war.

## So reden die Rechner miteinander

- Der Hauptrechner verbindet sich zum Node, nie umgekehrt. Nur der Node braucht dafür einen offenen Port.
- Die Verbindung ist mit TLS verschlüsselt, der Schlüssel ersetzt das Zertifikat. Ohne ihn kommt niemand an die Oberfläche des Nodes oder an seine Daten.
- Konten und Rechte liegen nur auf dem Hauptrechner. Welten und Backups liegen dort, wo der Server läuft.
- [Datenbanken](server.md#datenbanken) laufen je Rechner. Ein Server erreicht die auf seinem eigenen Node.
- Ist der Hauptrechner weg, laufen Server und Aufgaben auf dem Node weiter. Verwalten kannst du sie erst wieder, wenn er zurück ist.

## Aktualisieren

Haupt- und Nebenrechner sollten dieselbe Version haben. Weicht eine ab, steht es unter **Verwaltung › Lage**. Aktualisier zuerst das Panel und danach die Nodes, auf jedem Rechner mit einem Befehl:

```sh
sudo headland update
```

Hat ein Node sein Programm vom Panel, holt er sich von dort auch die neue Version. Unter Windows startest du `install.cmd` in seinem Ordner und wählst **Neu bauen und starten**.

## Entfernen

Öffne den Rechner unter **Verwaltung › Nodes**. Mit **Entfernen** vergisst Headland den Node. Seine Server bleiben auf dem Rechner und laufen weiter, nur die Rechte daran gehen verloren. Willst du dort alles beenden, nimm danach auf dem Node `sudo headland uninstall`.

## Wenn etwas nicht klappt

| Was dort steht                          | Woran es liegt                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Der Rechner antwortet nicht“           | Der Port ist in der Firewall des Nodes oder beim Anbieter zu.                                                                                                     |
| „Unter dieser Adresse antwortet nichts“ | Headland läuft dort nicht, oder der Port stimmt nicht. `sudo headland status` zeigt auf dem Node beides.                                                          |
| „Der Schlüssel passt nicht“             | Öffne den Rechner unter **Verwaltung › Nodes**, erzeug im Menü einen neuen Schlüssel, trag ihn dort als `NODE_KEY` ein und übernimm ihn mit `sudo headland env`.  |
| „Dort läuft kein Node von Headland“     | Unter dem Port antwortet ein anderes Programm, oder in der `.env` dort fehlt der `NODE_KEY`.                                                                      |
| Das Skript erreicht das Panel nicht     | Hinter `--from` steht eine Adresse, die nur auf dem Hauptrechner gilt, oder das Panel lauscht nur auf `127.0.0.1`. Ändere den Zugang im Menü von `sudo headland`. |

Erreichen Spieler einen Server auf dem Node nicht, ist meist sein eigener Port zu. Der muss für alle offen sein, nicht nur für den Hauptrechner.
