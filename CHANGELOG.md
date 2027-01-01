# Changelog

Alle wichtigen Änderungen an Headland stehen in dieser Datei. Die Versionsnummern folgen [Semantic Versioning](https://semver.org/lang/de/).

## 0.6.1 (2027-01-01)

Ein Sicherheitsupdate. Die schwerste Lücke betrifft alle bisherigen Fassungen: Wer an einem einzigen Server Plugins installieren oder einen Server aus einem Modpack anlegen durfte, kam darüber an die Daten von Headland. Spiel das Update deshalb bald ein, auch auf deinen Nodes.

Haben bei dir Personen Rechte an Servern, denen du nicht ganz vertraust, erneuere nach dem Update zur Vorsicht die Schlüssel der Nodes, der API und der angebundenen Dienste.

### Sicherheit

- **Plugins bleiben in ihrem Ordner**: Ein bösartiges Plugin konnte mit einer Verknüpfung erreichen, dass Headland beim Hochladen, Starten, Sichern oder Installieren fremde Dateien las oder überschrieb, auch die eigene Datenbank. Jeder Zugriff auf den Ordner eines Servers ist jetzt dagegen gesichert
- **Modpacks** mit gefälschten Prüfsummen lesen keine Dateien von Headland mehr aus. Archive, Welten und Regionen mit erfundenen Größen werden abgelehnt, statt Speicher oder Platte zu füllen
- **Anmeldung**: Die Bremse gegen das Erraten von Passwörtern und Codes greift jetzt auch bei vielen gleichzeitigen Versuchen und wechselnden Adressen. Eine Einladung gilt wirklich nur einmal, und zu große Anfragen ohne Anmeldung weist Headland überall ab
- **Rollen**: Mit den Rechten **Personen** und **Einstellungen** kam man an Server und Konten, für die man kein Recht hatte. Das geht nicht mehr
- **Befehle** in Aufgaben, Knöpfen, Makros, Antworten und Belohnungen ändert nur noch, wer auch die Konsole bedienen darf. Dasselbe gilt für die Fernsteuerung des Spiels (RCON)
- **Nur zuschauen** zeigt keine eingegebenen Befehle und keine gesperrten IP-Adressen mehr. Wer den Zugang zu einem Server verliert, sieht die Konsole auch in einem offenen Fenster nicht weiter
- **Nodes**: Ein übernommener Node kann sich nicht mehr für Server auf anderen Rechnern ausgeben
- **KI**: Mehr Passwörter, Schlüssel, Namen und Chatformate bleiben verdeckt, bevor etwas an den Anbieter geht. Ein Vorschlag zeigt jetzt alles, was er ändert, auch unsichtbare Zeichen, und gilt nur, solange sich nichts anderes daran geändert hat
- **SFTP** begrenzt Anfragen, Dateien und Verbindungen, damit niemand Headland damit anhält
- Mit `!einladen` verlängert niemand mehr den eigenen Zugang oder umgeht die Höchstzahl

### Behoben

- **Whitelist**: Ein Tippfehler in der Whitelist oder in den Sperren löscht beim nächsten Eintrag nicht mehr die ganze Liste
- **Whitelist**: Wer seinen Namen geändert hat, fliegt nicht mehr wegen Abwesenheit raus, obwohl er spielt. Nach einem Urlaub mit `!weg` zählen Zeiten nicht mit, in denen der Server aus war
- **Whitelist**: Einträge und Sperren greifen auch dann, wenn der Server dabei aus ist und hinter einem Proxy steht
- Die **offene Tür** schließt sich zuverlässig, auch wenn der Server oder Headland gerade neu startet. Wer auf der Warteliste steht, behält seinen Platz
- **Backups**: Ein beschädigtes Backup hält weder neue Backups noch das Aufräumen auf. Beim Wiederherstellen kommt alles zurück, was noch lesbar ist, und Headland nennt dir, was fehlt
- Bricht Headland mitten in einem Backup ab, speichert der Server danach wieder von selbst
- Scheitert ein **Umzug** auf einen anderen Rechner, läuft der Server am alten Ort weiter
- Zwei gleichzeitige Uploads derselben Datei vermischen sich nicht mehr
- Ein **Zeitplan** läuft in der Nacht der Zeitumstellung nur einmal, und eine Aufgabe beim Beitreten gilt für alle, die zugleich kommen
- Was du in einem Formular oder im Editor tippst, geht beim Speichern oder bei einer Änderung von außen nicht mehr verloren
- Beim Wechsel zwischen Servern stehen keine Entwürfe des vorigen Servers mehr im Formular
- **Kopieren** geht auch ohne HTTPS, und das Abzeichen eines Servers erscheint auf deiner eigenen Website
- `sudo headland restore` hebt den alten Stand vollständig auf

### Geändert

- Alle Bibliotheken sind auf dem neuesten Stand

## 0.6.0 (2026-12-30)

Freunde kommen mit einem Link auf die Whitelist, und wer zu lange nicht da war, fliegt von selbst wieder raus. Headland sagt dir Bescheid, wenn etwas passiert, und im Inventar siehst du Bilder statt Namen.

### Neu

- **Schlüssel für die Whitelist**: Wer deinen Link oder QR-Code öffnet und seinen Namen aus Minecraft eintippt, darf sofort mitspielen. Einmal oder für viele, für immer oder für ein Wochenende, auf Wunsch mit Kit und Rang zum ersten Besuch. [So geht es](docs/server.md#schlüssel)
- **Rauswurf bei Inaktivität**: Nach Stunden, Tagen oder Wochen ohne Besuch fliegt jemand von der Liste. Zeiten, in denen der Server aus war, zählen nicht mit, Stammspieler bleiben auf Wunsch, und wer wiederkommt, ist ohne Nachfragen zurück. [Mehr dazu](docs/server.md#wer-zu-lange-nicht-da-ist)
- **Vor der Tür**: Headland zeigt, wer beitreten wollte und nicht auf der Liste steht. Ein Klick lässt die Person rein
- **Plätze, Spielzeit und Einladungen**: Eine Grenze mit Warteliste, eine Spielzeit am Tag, und Spieler holen mit `!einladen Emi` selbst Freunde dazu. Mit `!weg 14` hält sich jemand im Urlaub den Platz frei. [Mehr dazu](docs/server.md#plätze-spielzeit-und-einladungen)
- **Offene Tür**: Für ein paar Stunden darf jeder rein, danach gilt die Liste von selbst wieder
- **Glocke**: Neuigkeiten von allen Servern an einem Ort. Anfragen beantwortest du gleich dort, und einen abgestürzten Server startest du mit einem Klick wieder. [Mehr dazu](docs/betrieb.md#die-glocke)
- **Mehr Meldungen**, auch für Handy, Discord und die anderen Kanäle: der erste Besuch, Leute vor der Tür, Ruckeln, gescheiterte Aufgaben, Updates, ausgefallene Rechner und Anmeldungen von einem neuen Gerät. Auf dem Handy gibt es **Nachts Ruhe**, und bei einzelnen Spielern sagt Headland Bescheid, wenn sie kommen
- **Echte Bilder der Gegenstände** im Inventar, in Kits und überall sonst. Headland lädt das Spiel dafür einmal von Mojang und zeichnet sie auf deinem Rechner. Dazu Verzauberungen, Haltbarkeit und der Inhalt von Shulkerkisten. [Mehr dazu](docs/server.md#bilder-aus-minecraft)
- **Wo liegt was?** Headland zählt alle Kisten, Fässer, Loren und Inventare und führt dich auf der Karte dorthin. [Mehr dazu](docs/server.md#wo-liegt-was)
- **Gegenstände wegnehmen**, direkt aus dem Inventar von jemandem, der gerade spielt
- **Selbst auf die Whitelist über Discord**: Wer die passende Rolle hat, tippt `/mitspielen`. Schlüssel gehen dort mit `/schlüssel`, und Leute vor der Tür lässt du mit einem Knopf rein. [So geht es](docs/verwaltung.md#discord)
- **Vorschau für Links**: Verschickst du die öffentliche Seite oder einen Schlüssel, steht in Discord und WhatsApp dabei, welcher Server das ist und wie viele gerade spielen

### Geändert

- Die Whitelist hat bei jedem Server eine eigene Seite und steht nicht mehr unter **Spieler**
- **Nach neuen Versionen sehen** gilt jetzt auch für Mods und Plugins. Headland fragt zweimal am Tag nach und meldet sich in der Glocke

### Behoben

- Spieler mit Bedrock lassen sich jetzt auf die Whitelist setzen, mit dem Punkt vor dem Namen

## 0.5.0 (2026-12-29)

Deine Server kommen nach Discord, im Spiel gibt es Wettbewerbe mit Preisen, und Plugins stellst du in einem Formular ein statt in einer Textdatei.

### Neu

- **Discord-Bot**: Der Chat läuft in beide Richtungen, eine Nachricht im Kanal zeigt immer, wer spielt, und mit `/status`, `/start` oder `/befehl` bedient ihr den Server von dort. Wer das darf, bestimmen die Rollen, die du aussuchst. Anfragen zum Mitspielen nimmst du mit einem Knopf an. [So geht es](docs/verwaltung.md#discord)
- **Wettbewerbe**: Wettfischen, Monsterjagd, Bootsrennen und elf weitere Disziplinen. Der Stand steht rechts im Spiel, am Ende verteilt Headland die Preise. Sofort oder an einem Termin, auch jede Woche. [Mehr dazu](docs/server.md#wettbewerbe)
- **Einstellungen als Formular**: Schalter, Zahlen und Listen für Plugins und Mods, mit den Erklärungen aus der Datei. Das geht mit YAML, TOML, JSON, HOCON, `.properties` und `.cfg`, und Kommentare bleiben stehen. [Mehr dazu](docs/server.md#einstellungen-als-formular)
- **Modpack für Mitspieler**: Die öffentliche Seite bietet die Mods an, die man zum Mitspielen braucht, immer in der Fassung, mit der der Server gerade läuft
- **Sprachchat**: Simple Voice Chat mit einem Klick, samt eigenem Port. [So geht es](docs/server.md#sprachchat)
- **Meldungen**, wenn jemand stirbt oder einen Fortschritt schafft, für jeden Kanal unter **Benachrichtigungen**

### Geändert

- Anzeigetafel und Balken stellt Headland jetzt so, dass Operatoren im Chat nichts davon mitlesen. Das geht ab Minecraft 1.15

### Behoben

- Wöchentliche Termine bleiben im Kalender auch nach der Zeitumstellung bei ihrer Uhrzeit
- Blöcke, die es nicht als Gegenstand gibt, heißen jetzt auch wie im Spiel

## 0.4.0 (2026-12-29)

Die Karte wird zur Zeitmaschine, du leitest das Spiel aus dem Browser, und deine Spieler bekommen eine eigene Seite. Startet ein Server nicht, findet Headland den Mod, der schuld ist.

### Neu

- **Zeitreise auf der Karte**: Jedes Backup ist ein Moment. Du siehst, wie die Welt gewachsen ist, vergleichst damals mit heute und speicherst es als Video. [Mehr dazu](docs/server.md#welten-und-karte)
- **Tag und Nacht in 3D**: Die Sonne wandert, Schatten werden länger, nachts leuchten Fackeln und Fenster
- **Ebenen**: Biome, belebte Gegenden, Schleim-Chunks, Raster und die Weltgrenze, die du dort auch setzt
- **In der Welt suchen**: Das nächste Dorf, die nächste Netherfestung oder ein Biom. Dazu **Messen** und Sprünge zu Koordinaten
- **Spielleitung**: Gegenstände mit Verzauberungen, Effekte, Wetter und Tageszeit ohne Befehle. **Kits** holen sich Spieler im Chat ab oder bekommen sie zum ersten Besuch, **Bestenlisten** stehen direkt im Spiel. [Mehr dazu](docs/server.md#spielleitung)
- **Treffpunkt**: Termine mit Erinnerung im Spiel, einmal oder jede Woche. Den Server startet Headland auf Wunsch rechtzeitig. [Mehr dazu](docs/server.md#treffpunkt-und-öffentliche-seite)
- **Öffentliche Seite je Server**: Adresse, wer online ist, Termine für den Kalender, dein Text und die Karte, ohne Anmeldung. Wer mitspielen möchte, fragt dort nach einem Platz auf der Whitelist
- **Ursache suchen**: Startet ein Server nicht, probiert Headland in Kopien aus, welcher Mod oder welches Plugin den Start verhindert oder welche sich nicht vertragen. Dein Server und deine Welten bleiben unberührt. [Mehr dazu](docs/server.md#welche-datei-ist-schuld)
- **Updates vorher testen**: In einer Kopie des Servers, auch nachts als Aufgabe. Installiert wird nur, womit er startet
- **Meldungen auf dem Handy**: Bei Abstürzen, Terminen und Anfragen, auch wenn der Browser zu ist. Jede Person wählt selbst. [So geht es](docs/betrieb.md#auf-dem-handy-und-am-rechner)
- **Wochenbericht**: Montags steht in deinem Kanal, wer wie lange gespielt hat
- **Fortschritte** aus Minecraft: Wer sie schon hat und was noch fehlt
- **Akte** je Person mit Notizen, Verwarnungen, Rauswürfen und Sperren. **Sperren auf Zeit** enden von selbst
- **Nachrichten für später**: Aus dem Panel oder im Chat mit `!post`, gelesen beim nächsten Besuch
- **Speicherplatz**: Was Welten, Backups, Plugins und Protokolle belegen, mit einem Knopf zum Aufräumen

### Behoben

- **Stangen in der 3D-Karte**: Manche Browser verändern Bilder minimal, damit Websites dich nicht wiedererkennen. Die Höhen der Welt steckten in so einem Bild, deshalb ragten einzelne Blöcke bis in den Himmel. Headland liest die Höhen jetzt, ohne dass der Browser sie anfasst

### Geändert

- Gegenstände im Inventar, Biome und Fortschritte heißen wie im Spiel, in der Sprache der Oberfläche
- Der Reiter **Karte** lädt neue Kacheln. Beim ersten Öffnen zeichnet Headland jede Welt einmal neu

## 0.3.0 (2026-12-29)

Headland bekommt fünfzehn neue Themes, die nicht nur die Farben ändern, sondern alles: Form, Schrift und Hintergrund. Dazu ein Chat mit Ansagen und Umfragen, eine Karte in 3D und ein Rückblick auf das Jahr.

### Neu

- **Themes mit eigener Form**: Im **Nether** brodelt unten ein Lavasee, in der **Neonnacht** leuchten die Knöpfe, das **Skizzenbuch** ist mit der Hand gezogen. Dazu Blockwelt, Das Ende, Tiefes Dunkel, Polarlicht, Glühwürmchen, Röhre, Blaupause, Goldader, Wolkenhimmel, Kirschgarten, Comic und Altes Büro. Mit den bisherigen sind es 26
- **Eigene Themes**: Farben, Form, Schrift und Hintergrund frei mischen, mit Vorschau. Text und Linien berechnet Headland so, dass alles lesbar bleibt. [So geht es](docs/verwaltung.md#marke-themes-und-anmeldung)
- **Chat**: Mitlesen und aus dem Panel antworten. **Ansagen** erscheinen im Chat, groß in der Mitte, über der Leiste oder als Balken, der abläuft, auf Wunsch mit Farbverlauf und auch als Schritt in einer Aufgabe. [Mehr dazu](docs/server.md#chat-ansagen-und-umfragen)
- **Umfragen**: Die Spieler stimmen im Chat mit einer Zahl ab, das Ergebnis steht im Spiel und im Panel
- **Chatbefehle**: Schreibt jemand `!discord`, antwortet der Server oder führt einen Befehl aus
- **Karte in 3D**: Mit Bergen und Tälern, drehen, kippen und Rundflug. Beide Ansichten lassen sich als Bild speichern. [Mehr dazu](docs/server.md#welten-und-karte)
- **Orte** auf der Karte, dazu Betten und die Stelle, an der jemand zuletzt gestorben ist. Wer spielt, lässt sich von dort teleportieren
- **Rückblick**: Gespielte Stunden, der vollste Tag, der längste Besuch und die längste Serie eines Jahres, mit einem Bild zum Teilen
- **Zeiten**: Wann am meisten los ist und wann ein Neustart am wenigsten stört
- **Belohnungen** für Spielzeit, einmal oder immer wieder
- **Schnellbefehle** in der Konsole: Ein Knopf, mehrere Befehle
- **Machen deine Mods mit?** Vor dem Wechsel der Version sagt Headland, welche Mods und Plugins schon eine passende Datei haben
- **Text in der Serverliste** gestalten, mit Farben, Verlauf und Vorschau
- **Notiz** je Server für alle, die mithelfen

### Geändert

- Die Vorschau der Themes zeigt jetzt die echte Oberfläche in klein
- Bewegte Hintergründe stehen still, wenn dein Gerät weniger Bewegung wünscht, und lassen sich unter **Konto** abschalten

## 0.2.0 (2026-12-27)

Headland erklärt jetzt Fehler in der Konsole und behebt sie, wenn du zustimmst. Und du bestimmst, was auf welchem Rechner läuft: alles zusammen, nur das Panel oder nur Minecraft-Server.

### Neu

- **KI in der Konsole**: Frag nach einem Fehler, nach einer bestimmten Zeile oder warum der Server langsam ist. Die KI sieht in Konsole, Einstellungen, Dateien, Mods und Plugins nach und schlägt Schritte vor. Erst mit **Übernehmen** geschieht etwas, vorher entsteht ein Backup, und danach prüft sie, ob es geholfen hat. [So geht es](docs/server.md#fragen-an-die-ki)
- **Anbieter nach Wahl**: Unter **Verwaltung › KI** trägst du Schlüssel für Claude, GPT, Gemini, Mistral, DeepSeek, Groq oder OpenRouter ein, verbindest Ollama auf deinem eigenen Rechner oder nennst eine eigene Adresse. Fällt die erste KI aus, springt die nächste ein. Du legst fest, wer fragen darf und wie oft am Tag
- **Privates bleibt hier**: Den Chat bekommt der Anbieter nicht, Spielernamen, Adressen, Passwörter und Schlüssel ersetzt Headland vorher
- **Nur das Panel**: Auf dem Hauptrechner müssen keine Minecraft-Server mehr laufen, dann braucht Headland dort auch keinen Zugriff auf Docker. [Mehr dazu](docs/nodes.md#nur-das-panel)
- **Geführte Installation**: Das Skript fragt mit Pfeiltasten nach Rolle, Zugang, Ports und Zeitzone, zeigt alles noch einmal und verändert erst danach etwas. [Alle Optionen](docs/installation.md#optionen)
- **Menü**: `sudo headland` öffnet ein Menü zum Aktualisieren, Ändern, Sichern, Reparieren und Entfernen
- **Nodes vom eigenen Panel**: Der Befehl für einen weiteren Rechner lädt Skript und Programm von deinem Panel. Er bekommt damit dieselbe Version und wartet, bis die Verbindung steht
- **Windows**: `install.cmd` richtet Headland mit Docker Desktop ein und stellt dieselben Fragen. [So geht es](docs/installation.md#unter-windows)
- **Fertiges Image**: Headland liegt in der GitHub Container Registry, für `amd64` und `arm64`. Das Installationsskript lädt es von dort und baut nur noch selbst, wenn das nicht geht
- **Erste Schritte im Browser**: Nach dem ersten Konto fragt Headland, wo die Server laufen, verbindet weitere Rechner und trägt die Adresse für die Spieler ein

### Geändert

- Das Installationsskript kennt neue Optionen, zum Beispiel `--role`, `--access`, `--ports`, `--zone` und `--from`. Die alten gelten weiter
- Die Übersicht unter **Verwaltung › Lage** meldet auch, wenn eine KI nicht antwortet oder noch kein Rechner für Minecraft-Server verbunden ist

## 0.1.1 (2026-12-27)

Seit Minecraft 26.3 schreibt der Server sein Protokoll und seine Welten anders. Headland kannte beides noch nicht, deshalb blieben Karte und Spieleranzeige leer. Nach dem Update stimmt beides wieder, auch für Server, die gerade laufen.

### Behoben

- **Spieler**: Wer beitritt und geht, erscheint wieder in der Anzeige, im Verlauf und in den Meldungen, dazu Tode und Fortschritte. Nach einem Neustart von Headland fragt es den Server selbst, wer da ist
- **Karte**: Welten ab 26.3 werden wieder gezeichnet, mit eigenen Farben für die neuen Blöcke
- **Welt vorab erzeugen** endete mit `Unknown or incomplete command`, solange der Server Chunky noch nicht geladen hatte. Headland installiert Chunky jetzt selbst, startet den Server dafür neu und legt danach los
- **Backups** bei laufendem Server warteten bis zu 90 Sekunden, weil Headland die Antwort des Servers nicht erkannte
- **Spielregeln und Seed** erscheinen auch bei Paper ab 26.1, das sie in einem anderen Ordner ablegt
- Beitritte über Velocity stehen auch beim Proxy selbst

### Neu

- Der Fortschritt beim Erzeugen steht oben auf den Seiten des Servers, mit **Anhalten**, **Fortsetzen** und **Abbrechen**. Nach einem Neustart geht es von allein weiter
- Nether und Ende lassen sich ebenso vorab erzeugen
- Die Karte zeigt, wo jemand gerade steht, und zeichnet mit **Jetzt speichern und neu zeichnen** den aktuellen Stand

## 0.1.0 (2026-12-26)

Die erste Fassung von Headland: Minecraft-Server im Browser anlegen und verwalten, jeder in seinem eigenen Docker-Container, auf einem Rechner oder auf vielen.

### Neu

- **Server** mit Paper, Purpur, Folia, Vanilla, Fabric, Quilt, NeoForge, Forge, Velocity oder deiner eigenen `.jar`. Headland lädt die Software und nimmt die passende Java-Version. [So legst du einen an](docs/server.md#einen-server-anlegen)
- **Modpacks** aus den Katalogen von Modrinth und CurseForge oder aus einer Datei, mit Updates, die deine eigenen Änderungen behalten
- **Mods und Plugins** suchen, mit Abhängigkeiten installieren, aktualisieren und ausschalten, dazu Datenpakete, Ressourcenpakete und Geyser für Bedrock-Spieler
- **Welten** mit Karte im Browser. Unbenutzte Chunks löschen, einen Ausschnitt aus einem Backup zurückholen oder neu erzeugen, Nether und Ende zurücksetzen, Spielregeln ändern
- **Spieler** mit Inventar, Statistik, Besuchen und Bestenlisten. Sperren und Whitelist gelten auf Wunsch auf allen Servern
- **Konsole** in Echtzeit, Suche in alten Protokollen und klare Worte nach einem Absturz, oft mit einem Knopf zum Beheben
- **Backups** bei laufendem Server, die nur speichern, was sich geändert hat, auf Wunsch verschlüsselt in einem [S3-Speicher oder auf einem anderen Rechner](docs/betrieb.md#fernsicherung)
- **Leistung** mit Messwerten über 30 Tage, der Messung **Was bremst?** und Vorschlägen zum Übernehmen
- **Aufgaben** nach Uhrzeit oder Ereignis. Leere Server schlafen auf Wunsch und wachen auf, sobald jemand beitritt
- **Netzwerke** mit Velocity, eingerichtet mit wenigen Klicks
- **Nodes**: weitere Rechner in derselben Oberfläche, Server ziehen samt Welten und Backups um. [So verbindest du sie](docs/nodes.md)
- **Dateien** im Browser mit Verlauf und über SFTP, **Datenbanken** mit MariaDB
- **Verwaltung** mit der Lage auf einen Blick: was dich braucht, alle Rechner mit Auslastung und Erreichbarkeit über 30 Tage, Wartung, Sperren für Server. [Was dort alles geht](docs/verwaltung.md)
- **Personen** mit drei Stufen je Server und zehn einzelnen Rechten, Rollen für Bereiche der Verwaltung, Kontingenten für eigene Server, Einladungen und neuen Passwörtern per Link, Liste der Geräte, Protokoll und API-Schlüsseln
- **Anmeldung** mit Passwort und zweitem Faktor, auf Wunsch als Pflicht, mit [Passkey](docs/verwaltung.md#passkeys) oder über [Discord, GitHub, Google und OpenID Connect](docs/verwaltung.md#anmelden-mit-discord-github-google-oder-eigenem-dienst)
- **Vorlagen**: ein bewährter Server als Muster für weitere, mit Einstellungen, Mods oder Plugins und Aufgaben. [Was mitkommt](docs/server.md#vorlagen)
- **Aussehen** mit eigenem Namen, Logo, Symbol, Farbe und Links, elf Themes, drei Schriftgrößen, fünf Designs für die Anmeldung, Hinweisen zu Wartung oder Störung und eigenem CSS
- **Meldungen** über Discord, Telegram, Slack, ntfy oder deine eigene Adresse, eine öffentliche Statusseite und Messwerte für Prometheus
- **Umzug** von Pterodactyl und anderen: Archiv hineinziehen, Headland erkennt den Rest
- **Acht Sprachen**: Deutsch, Englisch, Französisch, Spanisch, Italienisch, Niederländisch, Polnisch und Portugiesisch
- **Als App**: Über das Menü des Browsers landet Headland mit deinem Namen und Symbol auf dem Startbildschirm
- **Installationsskript** für Linux, das auch Docker und HTTPS einrichtet, und der Befehl `headland` für Updates, Sicherungen und vergessene Passwörter
