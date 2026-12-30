# Server, Modpacks und Welten

Hier steht, wie du einen Minecraft-Server anlegst und was du danach mit ihm machen kannst.

- [Einen Server anlegen](#einen-server-anlegen)
- [Vorlagen](#vorlagen)
- [Modpacks](#modpacks)
- [Umziehen von Pterodactyl und anderen](#umziehen-von-pterodactyl-und-anderen)
- [Mods und Plugins](#mods-und-plugins)
- [Welten und Karte](#welten-und-karte)
- [Spieler](#spieler)
- [Whitelist](#whitelist)
- [Spielleitung](#spielleitung)
- [Treffpunkt und öffentliche Seite](#treffpunkt-und-öffentliche-seite)
- [Chat, Ansagen und Umfragen](#chat-ansagen-und-umfragen)
- [Rückblick](#rückblick)
- [Konsole und Protokoll](#konsole-und-protokoll)
- [Dateien und SFTP](#dateien-und-sftp)
- [Datenbanken](#datenbanken)
- [Aufgaben](#aufgaben)
- [Text in der Serverliste und Notiz](#text-in-der-serverliste-und-notiz)
- [Leistung](#leistung)
- [Schlafen und Wartung](#schlafen-und-wartung)
- [Mehrere Server verbinden](#mehrere-server-verbinden)
- [Freunde mithelfen lassen](#freunde-mithelfen-lassen)

## Einen Server anlegen

1. Öffne **Server › Server anlegen**.
2. Wähl die Software und die Version von Minecraft.
3. Gib dem Server einen Namen, Arbeitsspeicher und einen Port.
4. Bestätige die EULA von Minecraft und klick auf **Server anlegen**.

Headland lädt die Software, nimmt die passende Java-Version und startet den Server in seinem eigenen Container.

| Software     | Nimm sie, wenn                                                        |
| ------------ | --------------------------------------------------------------------- |
| Paper        | du Plugins willst und es schnell sein soll. Passt für die meisten     |
| Purpur       | dir Paper zu wenig Einstellungen hat                                  |
| Folia        | sehr viele Spieler weit verteilt spielen. Wenige Plugins laufen damit |
| Vanilla      | es genau das Spiel von Mojang sein soll                               |
| Fabric       | du Mods willst und eine neue Version von Minecraft                    |
| Quilt        | du Mods für Quilt hast, die für Fabric laufen auch                    |
| NeoForge     | du große Mods willst, ab Minecraft 1.20.1                             |
| Forge        | du große Mods für ältere Versionen willst                             |
| Velocity     | du [mehrere Server verbinden](#mehrere-server-verbinden) willst       |
| Eigene Datei | du deine eigene `.jar` hast                                           |

Der Arbeitsspeicher ist eine feste Grenze für den Container. Java bekommt davon den größten Teil, der Rest bleibt für alles daneben. So beendet Linux den Server nicht mitten im Spiel.

Die Software und die Version änderst du später unter **Einstellungen › Version**. Vorher legt Headland ein Backup an. Zurück auf eine ältere Version von Minecraft geht es nur mit einer neuen Welt oder einem alten Backup.

## Vorlagen

Hat sich ein Server bewährt, machst du daraus ein Muster für weitere. Öffne ihn und wähl im Menü oben rechts **Als Vorlage speichern**. Beim nächsten Server suchst du sie unter **Server anlegen › Vorlage** aus.

| Kommt mit                                                    | Bleibt weg                                       |
| ------------------------------------------------------------ | ------------------------------------------------ |
| Software, auf Wunsch immer in der neuesten Version           | Welten und Spieler                               |
| Java, CPU, Backups, Schlafen und was nach einem Absturz gilt | Port, Name und Passwörter                        |
| `server.properties` ohne Seed und Text in der Serverliste    | Einstellungsdateien der Mods und Plugins         |
| Aufgaben                                                     | Mods und Plugins, die du selbst hochgeladen hast |
| Mods und Plugins von Modrinth und CurseForge                 | Datenbanken                                      |

Mods und Plugins lädt Headland in der Fassung, die zur gewählten Version passt. Gibt es keine, nennt es dir die fehlenden. Soll alles mitkommen, samt Welt und Dateien, nimm stattdessen **Kopieren**.

Unter **Verwaltung › Vorlagen** benennst du sie um oder löschst sie. Anlegen darf Vorlagen, wer das Recht **Server anlegen** hat. Benutzen dürfen sie auch Personen mit [Kontingent](verwaltung.md#eigene-server-mit-kontingent).

## Modpacks

Unter **Modpacks** suchst du in den Katalogen von Modrinth und CurseForge. Für CurseForge trägst du vorher unter **Verwaltung › Einstellungen** einen API-Schlüssel ein, du bekommst ihn kostenlos in der [Konsole von CurseForge for Studios](https://console.curseforge.com).

Headland richtet Loader, Java und Mods ein und lässt weg, was nur der Client braucht. Eine Datei nimmst du unter **Server anlegen › Modpack**, als `.mrpack` von Modrinth oder als ZIP von CurseForge.

- **Aktualisieren:** Gibt es eine neue Version, zeigt Headland sie unter **Mods**. Beim Update bleibt, was du selbst dazugetan, geändert, ausgeschaltet oder gelöscht hast. Vorher entsteht ein Backup.
- **Weitergeben:** Aus einem Server mit Mods machst du eine `.mrpack`, die deine Spieler in ihren Launcher laden.

Manche Autoren erlauben den Download nur auf CurseForge selbst. Headland sagt dir, welche Mods das sind. Lad sie dort und zieh sie unter **Mods** hinein.

## Umziehen von Pterodactyl und anderen

1. Leg in Pterodactyl ein Backup an und lade es herunter. Oder pack den ganzen Ordner des Servers als ZIP oder TAR.
2. Öffne in Headland **Server › Server anlegen › Importieren** und zieh das Archiv hinein.
3. Gib Name, Arbeitsspeicher und Port an.

Software, Version, Loader und Java erkennt Headland an den Dateien. Welten, Plugins und Einstellungen bleiben, wie sie sind. Datenbanken sind in so einem Backup nicht enthalten. Lade sie als SQL-Datei herunter und spiel sie unter [Datenbanken](#datenbanken) ein.

Läuft auf demselben Rechner noch Pterodactyl, belegt es seine Ports weiter. Stopp dort den Server, bevor du ihn in Headland startest.

## Mods und Plugins

Unter **Mods** oder **Plugins** siehst du jede Datei mit Version, Quelle und ob sie auf den Server gehört.

- **Suchen** findet, was zu deiner Software und Version passt. Fehlende Abhängigkeiten nimmt Headland mit.
- **Aktualisieren** geht einzeln oder für alle auf einmal, vorher entsteht ein Backup. Nach Updates sucht Headland erst, wenn du es willst.
- **Vorher in einer Kopie testen** startet zuerst eine Kopie des Servers mit den neuen Dateien, ohne deine Welten. Startet sie nicht, sucht Headland das Update, an dem es liegt, lässt es weg und installiert die übrigen. Die Kopie braucht so viel Arbeitsspeicher wie der Server selbst. In [Aufgaben](#aufgaben) geht das auch, zum Beispiel jeden Sonntag um vier.
- **Ausschalten** lässt die Datei liegen, der Server lädt sie nur nicht mehr.
- **Hochladen** geht mit der Maus, auch mehrere Dateien auf einmal.
- **Bedrock** richtet Geyser und Floodgate ein. Danach kommen auch Spieler von Handy und Konsole auf den Server, über Port `19132` für UDP. Das geht mit allem außer Forge und Quilt.

Headland warnt, wenn etwas fehlt, doppelt im Ordner liegt oder nur auf den Client gehört.

### Welche Datei ist schuld?

Startet ein Server nicht und die Meldung verrät nicht, warum, drück in der Konsole oder unter **Mods** auf **Ursache suchen**. Headland startet dann Kopien des Servers mit immer weniger Dateien, bis feststeht, welche den Start verhindert oder welche sich nicht miteinander vertragen. Was ein Mod zum Laufen braucht, nimmt es mit. Bei hundert Mods sind das meist zehn bis fünfzehn Starts.

Dein Server und deine Welten bleiben unberührt: Die Kopie hat eine neue Welt, keinen offenen Port und zunächst keine Verbindung nach draußen. Startet sie mit allen Dateien, liegt es an der Welt, auch das sagt Headland dann.

### Vor einem Wechsel der Version

Unter **Einstellungen › Version** fragt **Für … prüfen** bei Modrinth und CurseForge nach, ob es zu jedem deiner Mods oder Plugins schon eine Datei für die neue Version gibt. So weißt du vor dem Wechsel, was danach fehlt. Bei Dateien, die aus keinem der beiden Kataloge stammen, steht das dabei.

### Einstellungen als Formular

Viele Plugins und Mods haben eine Datei mit Einstellungen. Headland macht daraus ein Formular mit Schaltern, Zahlen und Listen und zeigt daneben, was der Autor in der Datei dazu erklärt. Du öffnest es beim Plugin oder Mod unter **Einstellungen**, oder unter **Dateien** mit **Formular**.

- Geändert wird nur die Zeile, um die es geht. Kommentare und Reihenfolge bleiben, wie sie sind.
- Es geht mit YAML, TOML, JSON, HOCON, `.properties` und `.cfg`. Was sich nur im Text ändern lässt, steht unter dem Formular.
- Das meiste gilt erst ab dem nächsten Start.

### Sprachchat

Mit [Simple Voice Chat](https://modrepo.de/minecraft/voicechat/wiki) hören sich Spieler, die im Spiel nah beieinander stehen.

1. Öffne unter **Plugins** oder **Mods** den Reiter **Sprachchat** und klick auf **Sprachchat einrichten**. Headland installiert ihn und gibt ihm einen eigenen Port, bei mehreren Servern jedem einen anderen.
2. Starte den Server neu.
3. Leite den angezeigten Port im Router weiter, meistens `24454`, und zwar als **UDP**. Der Port von Minecraft reicht dafür nicht.
4. Wer mitreden will, installiert denselben Mod im eigenen Minecraft. Alle anderen spielen normal mit.

Ob jemand erreichbar ist, prüfst du im Spiel mit `/voicechat test Emi`. Hinter einem Proxy richtest du den Sprachchat auf jedem Server dahinter ein, nicht auf dem Proxy. Läuft so ein Server auf einem anderen Rechner als der Proxy, trag in den Einstellungen des Mods bei `voice_host` die Adresse seines Rechners ein.

## Welten und Karte

**Karte** zeigt deine Welt, ab Minecraft 1.13, mit den Spielern darauf. Oben schaltest du um:

- **Flach** ist die Karte von oben. Markierst du einen Ausschnitt, holst du ihn aus einem Backup zurück oder lässt ihn neu erzeugen. Der Rest der Welt bleibt, wie er ist.
- **3D** baut die Welt mit ihren Bergen und Tälern auf. Ziehen bewegt, mit der rechten Maustaste drehst und kippst du, auf dem Handy mit zwei Fingern. **Rundflug** fliegt von allein um die Stelle herum. Dein Browser braucht dafür WebGL 2.

Beide Ansichten speicherst du als Bild, die flache auch als ganze Karte. Außerdem gibt es:

- **Zeitreise:** Jedes Backup ist ein Moment auf dem Schieber. Du siehst, wie die Welt gewachsen ist, ziehst einen Vergleich zwischen damals und heute auf, hebst geänderte Blöcke hervor oder speicherst alles als Video.
- **Tag und Nacht:** In 3D stellst du die Tageszeit ein. Abends werden die Schatten lang, nachts leuchten Fackeln und Fenster.
- **Ebenen:** Biome, belebte Gegenden, Schleim-Chunks, das Raster mit Chunks und Regionen und die Weltgrenze, die du dort auch setzt.
- **In der Welt suchen:** Das nächste Dorf, die nächste Netherfestung oder ein Biom. Das übernimmt der laufende Server, bei weiten Wegen stockt er dabei kurz. Koordinaten springst du direkt an.
- **Messen:** Wie weit es von einem Punkt zum nächsten ist.

**Orte** merkst du dir mit Namen und Farbe, zum Beispiel den Hafen oder das Dorf. Alle, die den Server sehen dürfen, finden sie auf der Karte. Auf Wunsch zeigt sie auch Betten und die Stelle, an der jemand zuletzt gestorben ist. Wer gerade spielt, lässt sich von dort an jede Stelle teleportieren.

Gezeichnet wird, was auf der Festplatte steht. Minecraft speichert alle paar Minuten von selbst, mit **Jetzt speichern und neu zeichnen** geht es sofort. Wo jemand steht, fragt Headland den laufenden Server etwa alle zehn Sekunden, solange die Karte offen ist. Im Protokoll des Servers siehst du dann den Befehl `data get entity`.

Unter **Welten** kannst du

- eine neue anlegen, mit Seed und Art der Welt, und zwischen Welten wechseln,
- eine importieren oder als ZIP herunterladen,
- Nether oder Ende zurücksetzen,
- eine Welt **verkleinern**. Das löscht Chunks, in denen kaum jemand war. Vor dem Löschen siehst du, wie viel frei wird,
- Spielregeln mit deutschen Erklärungen ändern, während der Server läuft,
- Datenpakete aus dem Katalog installieren und ein Ressourcenpaket für deine Spieler bereitstellen.

## Spieler

Hier stehen alle, die je da waren. Ein Klick zeigt Inventar und Endertruhe [mit den Bildern aus dem Spiel](#bilder-aus-minecraft), dazu Statistik und Besuche. Du kannst rauswerfen, sperren und Operatoren ernennen, auf Wunsch auf allen Servern zugleich. Wer überhaupt mitspielen darf, bestimmst du unter [Whitelist](#whitelist).

- **Gegenstände ansehen und wegnehmen:** Fahr über ein Fach, und du siehst Verzauberungen, Haltbarkeit und bei Shulkerkisten, was darin liegt. Ein Klick darauf bietet **Wegnehmen** an, solange die Person spielt. Das geht ab Minecraft 1.17.
- **Früherer Stand** holt Inventar, Erfahrung und Ort aus einem Backup zurück, wenn jemand alles verloren hat.
- **Abbau** zeigt, wie viel Erz jemand je 1.000 Blöcke findet. Hohe Werte sind ein Hinweis auf Röntgenblick, kein Beweis.
- **Eigene Knöpfe** legst du unter **Einstellungen › Server** an. Sie führen einen Befehl für den Spieler aus.
- **Zeiten** zeigt, an welchen Tagen und zu welcher Uhrzeit am meisten los ist, und wann ein Neustart am wenigsten stört.
- **Belohnungen** führen einen Befehl aus, sobald jemand lange genug gespielt hat, einmal oder immer wieder. Headland prüft das jede Minute.
- **Fortschritte** zeigt, wer welche in Minecraft geschafft hat und was noch fehlt, mit den Namen aus dem Spiel.
- **Sperren auf Zeit:** Eine Stunde, eine Woche oder für immer. Danach entsperrt Headland die Person von selbst.
- **Akte:** Notizen und Verwarnungen zu einer Person. Rauswürfe und Sperren aus dem Panel stehen dort von allein.
- **Nachrichten für später** liest jemand beim nächsten Besuch im Chat. Unter **Chat** erlaubst du, dass sich auch die Spieler welche hinterlassen, mit `!post Emi Bis morgen`.
- **Bescheid geben, wenn jemand kommt:** Das steht unter **Aktionen** bei jedem Spieler. Dann meldet sich die [Glocke](betrieb.md#die-glocke), sobald die Person beitritt.

### Wo liegt was?

Unter **Spieler › Gegenstände** zählt Headland, was in Kisten, Fässern, Loren, Shulkerkisten, Inventaren und Endertruhen liegt, auch in Behältern aus Mods. Such zum Beispiel nach Diamanten, und du siehst jede Stelle mit Koordinaten und Inhalt. Von dort springst du auf die Karte.

Beim ersten Mal dauert das in großen Welten ein paar Minuten. Danach liest Headland nur noch, was sich seitdem geändert hat.

### Bilder aus Minecraft

Die Bilder der Gegenstände gehören Mojang, deshalb liefert Headland sie nicht mit. Es lädt einmal die neueste Version des Spiels von Mojang und zeichnet die Bilder daraus auf deinem Rechner. Das passiert von selbst, auch wenn eine neue Version erscheint. Für Gegenstände aus Mods nimmt Headland die Dateien der Mods auf deinem Server.

- Wo ein Bild fehlt, steht der Name.
- Ohne Anmeldung zeigt Headland keine dieser Bilder. Auf der öffentlichen Seite stehen nur Namen.
- Unter **Verwaltung › Einstellungen** schaltest du die Bilder ab. Dann löscht Headland auch das geladene Spiel.
- Hat dein Rechner kein Internet, kopiere aus dem Ordner deines Minecraft-Launchers die Datei `versions/26.4.1/26.4.1.jar` nach `data/cache/bilder/` und starte Headland neu. Nimm dort die neueste Version, die du hast.

## Whitelist

Wer darf mitspielen? Unter **Whitelist** steht jede Person mit dem, was du wissen willst: wie sie auf die Liste kam, wann sie zuletzt da war und wann sie von selbst wieder runterfällt. Der Schalter oben macht die Whitelist an und aus. Was jemand im Spiel oder in der Konsole einträgt, übernimmt Headland von allein.

- **Vor der Tür** warten alle, die rein möchten: Anfragen von der [öffentlichen Seite](#treffpunkt-und-öffentliche-seite), Leute, die beitreten wollten und nicht auf der Liste stehen, und die Warteliste. Ein Klick lässt sie rein.
- **Eintragen** nimmt einen Namen oder viele auf einmal, für immer oder bis zu einem Tag. Du kannst auch alle von einem anderen Server übernehmen.
- **Offene Tür** lässt für ein paar Stunden jeden rein. Danach gilt die Liste von selbst wieder, und auf Wunsch bleibt drauf, wer in der Zeit da war.
- **Verlauf** zeigt, wer wann und wie dazukam oder rausflog.

Dafür brauchst du bei dem Server das Recht **Spieler**. Hinter einem Proxy hat jeder Server seine eigene Whitelist.

### Schlüssel

Ein Schlüssel ist ein Link wie `panel.example.com/k/SOMMER-2026`. Wer ihn öffnet und seinen Namen aus Minecraft eintippt, steht sofort auf der Whitelist, ohne Konto und ohne dass du etwas tun musst. Du verschickst ihn, zeigst den QR-Code oder nennst nur den Code. Den lösen Leute auch auf der öffentlichen Seite ein oder auf Discord mit `/schlüssel`.

Für jeden Schlüssel bestimmst du:

- wie oft und bis wann man ihn einlösen kann,
- für welche deiner Server er gilt,
- wie lange der Zugang danach dauert, zum Beispiel ein Wochenende,
- ob er nur für einen bestimmten Namen ist,
- welches [Kit](#spielleitung) und welche Befehle es beim ersten Besuch gibt, zum Beispiel für einen Rang. Befehle darf nur hinterlegen, wer auch die Konsole darf.

Steht unter **Regeln** ein Text, stimmt jede Person beim Einlösen zu, auf Discord steht er in der Antwort. Wer es zehnmal mit falschen Codes versucht, muss eine Stunde warten. Löschst du einen Schlüssel, bleibt drauf, wer ihn schon eingelöst hat.

### Wer zu lange nicht da ist

Unter **Whitelist › Regeln** legst du fest, nach wie vielen Stunden, Tagen oder Wochen ohne Besuch jemand von der Liste fliegt. Für Leute, die noch nie da waren, gilt auf Wunsch eine kürzere Frist. Bevor du speicherst, siehst du, wen es gleich treffen würde.

- **Zeiten, in denen der Server aus war, zählen nicht mit.**
- **Ausgenommen** sind Operatoren, alle mit **Immer behalten** und auf Wunsch Stammspieler ab einer bestimmten Spielzeit.
- **Urlaub:** Mit `!weg 14` im Chat hält sich jemand den Platz 14 Tage frei, höchstens 90. Auch `!away 14` geht.
- **Rückkehr ohne Fragen:** Wer deshalb rausflog, tritt einfach wieder bei. Beim ersten Versuch setzt Headland die Person zurück auf die Liste, beim zweiten ist sie drin.
- **Vorher Bescheid geben** meldet dir ein paar Stunden oder Tage früher, wer bald rausfliegt.

### Plätze, Spielzeit und Einladungen

Auch das steht unter **Whitelist › Regeln**:

- **Plätze:** So viele Leute passen auf die Liste. Ist sie voll, kommt auf die **Warteliste**, wer einen Schlüssel einlöst, und rückt nach, sobald ein Platz frei wird. Von Hand trägst du auch darüber hinaus jemanden ein.
- **Spielzeit am Tag:** Ist sie um, fliegt die Person bis Mitternacht raus. Zehn Minuten und eine Minute vorher steht es im Chat. In der Liste stellst du für einzelne Leute etwas anderes ein, Operatoren sind ausgenommen.
- **Freunde einladen:** Spieler holen mit `!einladen Emi` oder `!invite Emi` selbst jemanden dazu. Du bestimmst, wie viele und ab welcher Spielzeit, und siehst in der Liste, wer wen eingeladen hat.

### Mit Handy, Tablet oder Konsole

Wer über [Geyser](#mods-und-plugins) mit Bedrock spielt, steht mit einem Punkt vor dem Namen auf der Liste, zum Beispiel `.Emi`. Die Kennung dazu holt Headland bei GeyserMC. Kennt GeyserMC den Namen noch nicht, genügt es, einmal auf irgendeinem Server mit Geyser beizutreten.

## Spielleitung

Hier greifst du ein, ohne Befehle zu tippen:

- **Welt:** Tageszeit, Wetter und Schwierigkeit mit einem Klick.
- **Geben:** Gegenstände mit eigenem Namen und Verzauberungen, an alle oder an eine Person. Dazu Effekte, auf Zeit oder ohne Ende.
- **Kits:** Bündel aus Gegenständen. Du gibst sie selbst, schenkst sie zum ersten Besuch oder lässt sie im Chat mit `!kit Name` abholen, auf Wunsch nur alle paar Stunden.
- **Anzeigetafel:** Bestenlisten rechts im Bild, in der Liste mit Tab oder über dem Kopf, zum Beispiel Spielzeit, abgebaute Blöcke oder gelaufene Kilometer.

Gegenstände, Effekte und Verzauberungen kennt Headland aus den Daten der Minecraft-Version, die der Server hat. Die Zahlen der Anzeigetafel stammen aus der Statistik von Minecraft und ändern sich, wenn der Server die Welt speichert.

### Wettbewerbe

Wer fängt in 30 Minuten die meisten Fische? Unter **Spielleitung › Wettbewerbe** suchst du eine von 14 Disziplinen aus, zum Beispiel Monster jagen, einen bestimmten Block abbauen, um die Wette schwimmen oder mit Elytren fliegen. Headland zählt mit, zeigt den Stand rechts im Bild und die Zeit im Balken oben und ruft am Ende die Besten aus.

- **Preise** sind [Kits](#spielleitung), für die ersten drei Plätze und auf Wunsch für alle mit Punkten. Bei Gleichstand bekommen beide denselben Preis. Wer am Ende nicht da ist, bekommt ihn beim nächsten Besuch.
- **Gleich anfangen** oder an einem Termin, auch jede Woche. Dann steht der Wettbewerb auch beim [Treffpunkt](#treffpunkt-und-öffentliche-seite), und Headland erinnert vorher daran.
- **Startet der Server zwischendurch neu**, geht es mit demselben Stand weiter. Die Uhr läuft dabei weiter.
- Die öffentliche Seite zeigt den laufenden Wettbewerb, mit Namen nur, wenn du Namen dort erlaubst.

Es zählt, was ab dem Anfang passiert. Wettbewerbe brauchen Minecraft ab 1.13.

## Treffpunkt und öffentliche Seite

- **Termine:** Bauabend, Drachenkampf oder Umzug, einmal oder jede Woche. Headland erinnert eine Stunde und 15 Minuten vorher im Chat, zeigt den Beginn groß im Bild und startet den Server auf Wunsch zehn Minuten vorher.
- **Öffentliche Seite:** Eine Seite für deine Spieler unter einer Adresse wie `panel.example.com/s/survival`, ohne Anmeldung. Darauf stehen die Adresse zum Beitreten, wer online ist, die nächsten Termine mit Link für den Kalender und dein eigener Text. Die Karte kommt dazu, wenn du es willst, flach und in 3D. Spieler, Seed und Betten zeigt sie dort nicht.
- **Anfragen:** Wer mitspielen möchte, trägt auf der Seite den Spielernamen ein und beantwortet deine Frage. Nimmst du an, steht die Person sofort auf der [Whitelist](#whitelist). Wer schon einen [Schlüssel](#schlüssel) hat, löst ihn auch dort ein.
- **Vorschau:** Schickst du den Link in Discord oder WhatsApp, steht darunter, wie viele gerade spielen, und die Adresse zum Beitreten.
- **Modpack für Mitspieler:** Bei einem Server mit Mods bietet die Seite an, was deine Mitspieler brauchen. Läuft dort ein Modpack aus dem Katalog, führt sie genau zu dieser Version. Sonst packt Headland die Mods zusammen, die auf den Client gehören, für den Modrinth-Launcher, Prism und ATLauncher. Ändert sich etwas, steht unter demselben Link die neue Fassung.

Ob dort Namen, nur eine Zahl oder nichts zu den Spielern steht, richtet sich nach **Einstellungen › Server**, wie bei der [Statusseite](betrieb.md#statusseite-und-abzeichen).

## Chat, Ansagen und Umfragen

Unter **Chat** liest du mit, was die Spieler schreiben, und antwortest aus dem Panel. Im Spiel steht dein Name mit dem Zusatz `[Panel]` davor. Mitlesen dürfen alle, die den Server sehen, schreiben alle mit dem Recht **Spieler**.

- **Ansage:** Im Chat, groß in der Mitte, über der Leiste oder als Balken oben, der sichtbar abläuft. Mit eigenen Farben und Verläufen, an alle oder an eine Person. Die Vorschau zeigt, wie es im Spiel aussieht. Dieselbe Ansage gibt es als Schritt in den [Aufgaben](#aufgaben).
- **Umfragen:** Eine Frage und bis zu sechs Antworten. Abgestimmt wird im Chat mit der Zahl vor der Antwort. Das Ergebnis steht danach im Spiel und im Panel.
- **Chatbefehle:** Schreibt jemand zum Beispiel `!discord`, antwortet der Server oder führt einen Befehl aus. `{player}`, `{players}` und `{server}` füllt Headland aus.

Ansagen brauchen Minecraft ab 1.13. Freie Farben gibt es ab 1.16, davor nimmt Headland die nächste der 16 festen Farben.

## Rückblick

**Rückblick** erzählt, was in einem Jahr auf dem Server los war: gespielte Stunden, wer da war und wer neu kam, der vollste Tag, der längste Besuch und die längste Serie. Dazu die Zahlen aus den Statistiken von Minecraft. Mit **Als Bild speichern** bekommst du eine Karte zum Teilen.

Gezählt sind nur Besuche, die Headland selbst gesehen hat.

## Konsole und Protokoll

Die Konsole läuft in Echtzeit mit. Tab ergänzt Befehle, die Pfeiltasten holen alte zurück, und oben filterst du nach Warnungen, Fehlern und Chat.

**Schnellbefehle** stehen als Knöpfe über der Eingabe. Jeder führt mehrere Befehle nacheinander aus, zum Beispiel Tag machen und den Regen beenden. Du legst sie dort selbst an.

Startet ein Server nicht oder stürzt er ab, liest Headland das Protokoll und sagt, woran es liegt: zu wenig Arbeitsspeicher, die falsche Java-Version, ein fehlender Mod, ein belegter Port. Oft steht ein Knopf daneben, der es behebt.

### Fragen an die KI

Ist unter [Verwaltung](verwaltung.md#ki-für-die-konsole) eine KI verbunden, steht neben der Suche **KI fragen**. Du stellst ihr eine Frage zum Server, oder du zeigst auf eine rote Zeile und fragst genau danach. Stürzt ein Server ab, steht der Knopf auch bei der Meldung darüber.

Sie sieht selbst nach: in der Konsole, im Absturzbericht, in Einstellungen, Dateien, Mods und Plugins und bei Modrinth. Im Gespräch steht, was sie sich angesehen hat. Weiß sie, woran es liegt, schlägt sie Schritte vor, zum Beispiel ein Plugin aktualisieren oder eine Zeile in einer Datei ändern. Bei Dateien siehst du den Unterschied vorher.

- Ohne dein **Übernehmen** ändert sie nichts.
- Vor Schritten an Dateien, Mods, Plugins oder der Version legt Headland ein Backup an.
- Danach startet der Server, und die KI prüft im Protokoll, ob es geholfen hat.
- Sie darf nur, was du auch von Hand darfst. Operatoren, Sperren und die Whitelist soll sie nur anfassen, wenn du genau das verlangst.

Antworten können falsch sein. Lies einen Vorschlag, bevor du ihn übernimmst. Gespräche bleiben zwölf Stunden, danach sind sie weg.

### Alte Protokolle

Über das Menü suchst du in allen alten Protokollen des Servers oder stellst das aktuelle auf [mclo.gs](https://mclo.gs), um jemandem den Link zu schicken. Adressen deiner Spieler nimmt Headland vorher heraus.

## Dateien und SFTP

Unter **Dateien** öffnest, änderst, verschiebst und entpackst du alles im Ordner des Servers. Einstellungen von Plugins und Mods zeigt Headland auf Wunsch [als Formular](#einstellungen-als-formular). **Verlauf** zeigt frühere Fassungen einer Datei aus deinen Backups und was sich geändert hat.

Für viele Dateien nimmst du SFTP. Ein Administrator schaltet es unter **Verwaltung › Einstellungen** ein. Den Zugang zeigt dir der Server unter **Dateien**, es gelten dein Name und dein Passwort von Headland oder ein SSH-Schlüssel, den du unter **Konto** hinterlegst. Du siehst nur die Server, die du verwalten darfst, auch die auf anderen Nodes.

## Datenbanken

Manche Plugins legen ihre Daten in MariaDB ab. Unter **Datenbanken** legst du eine an und kopierst Adresse, Namen und Passwort in die Einstellungen des Plugins. MariaDB startet erst mit der ersten Datenbank und ist von außen nicht erreichbar.

Eine SQL-Datei von einem anderen Server spielst du dort ein, und jede Datenbank lässt sich auch herunterladen. Jedes Backup des Servers enthält seine Datenbanken.

## Aufgaben

Eine Aufgabe besteht aus einem Zeitpunkt oder Ereignis und beliebig vielen Schritten, zum Beispiel jede Nacht um vier: Backup anlegen, fünf Minuten vorher warnen, neu starten.

- **Wann:** täglich, wöchentlich, alle paar Stunden, in festem Abstand, mit eigenem Cron-Ausdruck, oder wenn etwas passiert: Der Server startet, stoppt, stürzt ab oder ruckelt, jemand kommt oder geht, niemand ist mehr da.
- **Schritte:** Befehl ausführen, Spielern schreiben, eine [Ansage](#chat-ansagen-und-umfragen) machen, warten, Backup anlegen, neu starten, stoppen, starten, benachrichtigen, Mods und Plugins aktualisieren, auf Wunsch erst nach einem [Test in einer Kopie](#mods-und-plugins).

## Text in der Serverliste und Notiz

Unter **Einstellungen › Spiel** gestaltest du die zwei Zeilen, die Spieler in ihrer Serverliste sehen, mit Farben, Verlauf und mittig gesetzt. Die Vorschau zeigt sie so wie im Spiel. Unter **Einstellungen › Server** hinterlässt du eine **Notiz** für alle, die mithelfen. Sie steht auf der Seite des Servers.

## Leistung

Headland misst alle zehn Sekunden Ticks, CPU und Arbeitsspeicher und hebt die Werte 30 Tage auf.

- **Was bremst?** schaut dem Server eine halbe Minute zu und zeigt, welches Plugin, welcher Mod oder welcher Teil des Spiels die meiste Zeit braucht.
- **Vorschläge** nennen Einstellungen und Mods, die bei diesem Server etwas bringen, und übernehmen sie auf Klick.
- **Welt vorab erzeugen** legt neue Chunks im Voraus an, mit dem Plugin oder Mod Chunky. Danach ruckelt es nicht mehr, wenn jemand losläuft. Chunky installiert Headland selbst und startet den Server dafür neu. Den Fortschritt siehst du oben auf den Seiten des Servers, dort hältst du ihn auch an. Nach einem Neustart macht Headland von allein weiter.
- **Speicherplatz** zeigt, was Welten, Backups, Plugins und Protokolle belegen, und räumt alte Protokolle und Absturzberichte weg.

## Schlafen und Wartung

Unter **Einstellungen › Server** lässt du einen Server schlafen, wenn niemand da ist. Er geht dann aus und braucht keinen Arbeitsspeicher mehr. Will jemand beitreten, wacht er auf. Schalte dazu die Whitelist ein, sonst wecken ihn auch Fremde, die das Internet nach Servern absuchen.

**Wartung** im Menü des Servers hält ihn an und zeigt in der Serverliste deine Nachricht, bis du ihn wieder startest.

## Mehrere Server verbinden

Mit Velocity springen Spieler zwischen deinen Servern hin und her, ohne die Adresse zu wechseln.

1. Leg einen Server mit Velocity an.
2. Stopp die Server, die dahinter sollen.
3. Öffne beim Proxy **Netzwerk**, füg sie hinzu und speichere.

Headland schließt die Ports der Server dahinter und stellt Anmeldung und Weiterleitung ein. Spieler wechseln mit `/server`. Server mit Fabric, Quilt, Forge oder NeoForge brauchen dafür zusätzlich einen Mod, **Netzwerk** zeigt das Kennwort dafür. Die Server dürfen auch auf [anderen Nodes](nodes.md) laufen.

## Freunde mithelfen lassen

Unter **Verwaltung › Personen** legst du jemanden an oder schickst einen Link, der einmal gilt. Für jeden Server vergibst du eine Stufe: **Zuschauen**, **Moderieren** oder **Verwalten**, dazu auf Wunsch einzelne Rechte wie Backups oder Dateien. Wer selbst Server anlegen soll, bekommt ein Kontingent.

Was jede Stufe darf und wie Rollen funktionieren, steht unter [Verwaltung](verwaltung.md#rechte-je-server). Was jemand geändert hat, steht unter **Verwaltung › Protokoll**.
