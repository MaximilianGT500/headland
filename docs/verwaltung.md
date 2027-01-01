# Verwaltung

Unter **Verwaltung** kümmerst du dich um Rechner, Personen und das Aussehen. Zu sehen ist der Bereich für Administratoren und für alle, deren Rolle etwas davon öffnet.

- [Die Lage auf einen Blick](#die-lage-auf-einen-blick)
- [Rechner und Server](#rechner-und-server)
- [Personen](#personen)
- [Rechte je Server](#rechte-je-server)
- [Rollen](#rollen)
- [Eigene Server mit Kontingent](#eigene-server-mit-kontingent)
- [Passkeys](#passkeys)
- [Anmelden mit Discord, GitHub, Google oder eigenem Dienst](#anmelden-mit-discord-github-google-oder-eigenem-dienst)
- [Zweiten Faktor verlangen](#zweiten-faktor-verlangen)
- [Discord](#discord)
- [KI für die Konsole](#ki-für-die-konsole)
- [Marke, Themes und Anmeldung](#marke-themes-und-anmeldung)
- [Hinweise](#hinweise)

## Die Lage auf einen Blick

**Verwaltung › Lage** nennt zuerst, was dich braucht, das Schlimmste oben:

- Docker oder ein Node antwortet nicht, oder die Versionen passen nicht zusammen
- Speicherplatz oder Arbeitsspeicher werden knapp
- Ein Server ist abgestürzt
- Auf einem Server wird gespielt, aber seit einer Woche nicht gesichert. Das prüft Headland für Server auf dem Hauptrechner
- Backups liegen nur auf demselben Rechner, ein Kanal nimmt keine Nachrichten an, oder die KI antwortet nicht
- Jemand aus der Verwaltung hat keinen zweiten Faktor, oder die Seite läuft ohne HTTPS
- Es gibt eine neue Version

Darunter stehen alle Rechner mit CPU, Arbeitsspeicher, Speicherplatz und der Erreichbarkeit der letzten 30 Tage. Mit **Node hinzufügen** kommt ein weiterer dazu. [So geht es](nodes.md#einen-node-hinzufügen)

## Rechner und Server

Ein Klick auf einen Rechner zeigt den Verlauf der Auslastung, seine Server und seine Angaben. Unter **Bearbeiten** legst du fest:

| Angabe               | Wirkung                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------- |
| Name und Standort    | So heißt der Rechner überall, auch der Hauptrechner                                           |
| RAM für Server       | Mehr verteilt Headland dort nicht von selbst. Von Hand geht es weiterhin                      |
| Nimmt neue Server an | Aus heißt, dass die automatische Auswahl und Personen mit Kontingent diesen Rechner auslassen |
| Wartung              | Alle ohne das Recht für Nodes sehen ihre Server dort nur noch an. Die Server laufen weiter    |

Beim Hauptrechner steht dort außerdem **Minecraft-Server auf diesem Rechner**. Ausgeschaltet läuft auf ihm [nur das Panel](nodes.md#nur-das-panel).

**Verwaltung › Server** listet alle Server auf allen Rechnern. Dort startest, stoppst und sperrst du mehrere auf einmal und bestimmst, wem ein Server gehört. Ein **gesperrter** Server stoppt und lässt sich erst wieder starten, wenn du ihn freigibst, auch nicht durch eine Aufgabe oder einen Spieler, der beitritt.

## Personen

Unter **Verwaltung › Personen** legst du jemanden an oder schickst einen Link, der einmal gilt. Ein Klick auf eine Person öffnet ihre Rechte, ihre Geräte und:

- **Neues Passwort:** Headland erzeugt einen Link. Er gilt einen Tag und einmal, die Person wählt ihr Passwort selbst.
- **Zweiter Faktor zurücksetzen**, wenn das Handy weg ist und auch die Notfallcodes fehlen
- **Überall abmelden**
- **Konto sperren:** Anmeldung, API-Schlüssel und SFTP gehen nicht mehr. Server und Rechte bleiben erhalten.

Die eigenen Geräte sieht jede Person unter **Konto** und meldet sie dort auch ab.

## Rechte je Server

Für jeden Server vergibst du eine Stufe:

| Stufe      | Darf                                                                   |
| ---------- | ---------------------------------------------------------------------- |
| Zuschauen  | Zustand, Spieler, Karte und Messwerte sehen                            |
| Moderieren | dazu starten und stoppen, Konsole mitlesen und sich um Spieler kümmern |
| Verwalten  | alles bei diesem Server, außer ihn zu löschen                          |

Reicht eine Stufe nicht ganz, gib **einzelne Rechte** dazu: Starten und stoppen, Konsole, Spieler, Mods und Plugins, Welten, Dateien, Datenbanken, Backups, Aufgaben oder Einstellungen. So darf jemand zum Beispiel nur zuschauen und trotzdem Backups anlegen.

Wer Dateien ändern oder Befehle eingeben darf, kann sich im Spiel selbst mehr Rechte geben. Vergib beides nur an Leute, denen du vertraust.

Befehle in Aufgaben, Knöpfen, Makros, Antworten und Belohnungen ändert nur, wer auch die Konsole bedienen darf. Mit **Aufgaben** oder **Einstellungen** allein geht alles andere.

## Rollen

Eine Rolle öffnet Bereiche der Verwaltung oder alle Server auf einmal. Anlegen und ändern können sie nur Administratoren.

| Recht          | Öffnet                                                                        |
| -------------- | ----------------------------------------------------------------------------- |
| Server anlegen | Neue Server ohne Grenze, auf jedem Rechner. Auch kopieren und löschen         |
| Nodes          | Rechner hinzufügen, ändern und in Wartung nehmen, Server sperren und umziehen |
| Personen       | Einladen, ändern und sperren                                                  |
| Aussehen       | Marke, Themes, Anmeldung, Statusseite und Hinweise                            |
| Einstellungen  | Adresse, Schlüssel, Benachrichtigungen, Fernsicherung und SFTP                |
| Protokoll      | Wer hat wann was geändert                                                     |

Niemand vergibt mehr Rechte, als er selbst hat, und niemand ändert ein Konto, das mehr darf als das eigene. Den Besitzer eines Servers bestimmt nur, wer ihn selbst besitzt oder ihn verwaltet und neue Server anlegen darf. Das prüft der Server bei jeder Anfrage.

## Eigene Server mit Kontingent

Mit **Eigene Server anlegen** darf jemand Server erstellen, ohne Administrator zu sein. Du bestimmst, wie viele es sein dürfen und wie viel Arbeitsspeicher sie zusammen bekommen. Headland nimmt dafür den Rechner, auf dem am meisten frei ist, und vergibt den Port.

Wem ein Server gehört, der darf dort alles und kann ihn löschen. Wird die Person gelöscht, bleibt der Server stehen und gehört niemandem mehr.

## Passkeys

Mit einem Passkey meldest du dich mit Fingerabdruck, Gesicht oder PIN deines Geräts an, ohne Passwort und ohne Code. Du legst ihn unter **Konto › Passkeys** an, auch mehrere. Er zählt als zweiter Faktor.

Browser erlauben Passkeys nur bei einer Domain mit [HTTPS](https.md) oder unter `localhost`, nicht über eine IP-Adresse. Er gilt für die Domain, unter der du ihn angelegt hast. Ziehst du auf eine andere um, brauchst du einen neuen.

## Anmelden mit Discord, GitHub, Google oder eigenem Dienst

Unter **Verwaltung › Anmeldung** lässt du Personen mit einem Konto herein, das sie schon haben:

1. Klick auf **Dienst hinzufügen** und wähl Discord, GitHub, Google oder OpenID Connect, zum Beispiel für Authentik, Keycloak oder Pocket ID.
2. Leg bei dem Dienst eine Anwendung an. Der Dialog verlinkt die Stelle und zeigt die Adresse, die dort hineingehört. Sie sieht so aus: `https://panel.example.com/api/session/back/discord`.
3. Trag Client-ID und Client-Secret ein. Bei OpenID Connect kommt die Adresse des Ausstellers dazu.

Danach steht auf der Anmeldeseite ein weiterer Knopf. Wer hinein darf, bestimmst du:

| Neue Konten zulassen | Wirkung                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Aus                  | Nur wer hier schon ein Konto hat und es unter **Konto › Verbundene Konten** verbindet                            |
| An                   | Jede Person mit einem Konto dort. Sie bekommt die Rolle und das Kontingent, die du festlegst, sonst keine Rechte |

Bei Discord, GitHub und Google heißt „jede Person“ wirklich jede. Mit einem [Kontingent](#eigene-server-mit-kontingent) legen neue Personen gleich eigene Server an.

Headland fragt nur nach dem, was es zum Wiedererkennen braucht: die Kennung und den Namen. Hat ein Konto einen zweiten Faktor, fragt Headland auch auf diesem Weg danach. Die Adresse für den Dienst entsteht aus der Adresse im Browser. Läuft Headland hinter einem Webserver, muss er `X-Forwarded-Proto` mitschicken, [so wie hier](https.md).

## Zweiten Faktor verlangen

Unter **Verwaltung › Einstellungen** machst du den zweiten Faktor zur Pflicht, für die Verwaltung oder für alle. Wer noch keinen hat, richtet ihn bei der nächsten Anmeldung ein und kommt vorher nicht weiter. Mit einem [Passkey](#passkeys) angemeldet ist er schon erfüllt. API-Schlüssel gelten weiter, SFTP geht erst danach wieder.

Vorher musst du ihn für dich selbst eingerichtet haben.

## Discord

Ein eigener Bot verbindet deine Server mit eurem Discord. Der Chat läuft in beide Richtungen, und wer wissen will, wer gerade spielt, tippt `/status`.

1. Leg im [Developer Portal von Discord](https://discord.com/developers/applications) mit **New Application** eine Anwendung an. Ihr Name ist später der Name des Bots.
2. Öffne dort **Bot** und klick auf **Reset Token**. Discord zeigt den Token nur einmal.
3. Trag ihn in Headland unter **Verwaltung › Discord** ein. Dass der Bot Nachrichten lesen darf, stellt Headland dabei selbst ein.
4. Klick auf **Bot einladen** und such euren Discord-Server aus.
5. Mit **Server verbinden** legst du fest, welcher Minecraft-Server in welchen Kanal gehört.

Für jeden verbundenen Server bestimmst du:

- **Chat in beide Richtungen.** Im Kanal schreibt der Bot mit Namen und Kopf des Spielers, im Spiel stehen `[Discord]` und der Name von dort davor.
- **Meldungen**, zum Beispiel Beitritte, Tode, Fortschritte, Abstürze, Termine und Anfragen zum Mitspielen. Unter Anfragen und bei Leuten, die [vor der Tür](server.md#whitelist) stehen, sind Knöpfe zum Annehmen.
- **Statusnachricht:** Eine Nachricht, die Headland immer aktuell hält: ob der Server läuft, wer spielt, die Adresse und der nächste Termin.
- **Rollen**, die starten, stoppen und Anfragen annehmen dürfen, und Rollen für die Konsole. Ohne Auswahl darf es niemand.
- **Rollen, die sich selbst auf die Whitelist setzen.** Wer eine davon hat, tippt `/mitspielen` und den Namen aus Minecraft. Verliert jemand die Rolle oder verlässt den Discord-Server, nimmt Headland den Eintrag nach spätestens einer Stunde zurück. Jede Person hat so einen Platz. Trägt sie später einen anderen Namen ein, fällt der alte weg.

| Befehl                                        | Für wen                            |
| --------------------------------------------- | ---------------------------------- |
| `/status`, `/termine`, `/schlüssel`           | Alle im Kanal                      |
| `/mitspielen`                                 | Rollen, die sich eintragen dürfen  |
| `/start`, `/stopp`, `/neustart`, `/whitelist` | Rollen, die steuern dürfen         |
| `/befehl`                                     | Rollen mit Zugriff auf die Konsole |

Discord zeigt die Befehle in der Sprache, die jede Person dort eingestellt hat. Was jemand von Discord aus tut, steht mit dem Namen und dem Zusatz „(Discord)“ unter **Verwaltung › Protokoll**.

- Der Bot meldet sich selbst bei Discord. Headland braucht dafür keine Adresse, die von außen erreichbar ist.
- Eine Rolle auf Discord reicht zum Steuern. Achte darauf, wer sie dort vergeben darf.
- Mit dem Chat und den Meldungen gehen Spielernamen und Texte an Discord. Sag deinen Spielern, dass der Kanal mitliest.

## KI für die Konsole

Verbindest du eine KI, hilft sie in der Konsole: Sie liest das Protokoll, erklärt Fehler in einfachen Worten und schlägt vor, wie du sie behebst. Was sie dort kann, steht unter [Fragen an die KI](server.md#fragen-an-die-ki).

1. Öffne **Verwaltung › KI** und klick auf **KI verbinden**.
2. Wähl den Anbieter und trag deinen Schlüssel ein. Der Link darunter führt dorthin, wo du ihn anlegst.
3. Headland prüft den Schlüssel und lädt die Modelle, die damit gehen. Eines ist schon ausgewählt, du kannst ein anderes nehmen.

| Anbieter                                     | Was du brauchst                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Claude, GPT, Gemini, Mistral, DeepSeek, Groq | Einen API-Schlüssel des Anbieters. Ein Abo für dessen Chat reicht meist nicht, abgerechnet wird nach Verbrauch.                       |
| OpenRouter                                   | Einen Schlüssel für viele Modelle verschiedener Anbieter                                                                              |
| Ollama                                       | Nichts als einen Rechner mit genug Arbeitsspeicher. Alles bleibt bei dir                                                              |
| Eigene Adresse                               | Einen Dienst, der wie OpenAI unter `/chat/completions` antwortet, zum Beispiel LM Studio oder vLLM. Das Modell muss Werkzeuge können. |

Sind mehrere verbunden, antwortet die erste. Fällt sie aus, springt die nächste ein, und unter **Lage** steht, woran es liegt. Darunter legst du fest, wer fragen darf und wie oft am Tag, und siehst, wie viel gefragt wurde.

Bei Ollama unter Linux kommt eine Einstellung dazu, damit es dem Container antwortet. Führ `sudo systemctl edit ollama` aus, trag das ein und starte den Dienst neu:

```ini
[Service]
Environment="OLLAMA_HOST=172.17.0.1"
```

Das ist die Adresse des Rechners im Netz von Docker, von außen ist Ollama so nicht zu erreichen. Mit Docker Desktop ist nichts nötig. Nimm ein Modell, das Werkzeuge kennt, sonst kann es nicht selbst nachsehen.

### Was der Anbieter zu sehen bekommt

Die Frage, das Protokoll seit dem letzten Start, die Liste der Mods und Plugins und die Dateien, die die KI zum Nachsehen öffnet. Vorher nimmt Headland den Chat heraus und ersetzt Spielernamen, IP-Adressen, E-Mail-Adressen, Passwörter und Schlüssel durch Platzhalter. Dateien, in denen nur Schlüssel stehen, etwa `.env` oder `forwarding.secret`, bekommt sie gar nicht. In freiem Text kann trotzdem etwas stehen bleiben, das nur ein Mensch als privat erkennt. Soll nichts aus dem Haus, nimm Ollama.

## Marke, Themes und Anmeldung

Unter **Verwaltung › Aussehen** machst du aus Headland deine Seite:

- **Marke:** Name, Logo, Symbol im Browser, Akzentfarbe, Ecken und Links wie Impressum oder Discord. Ist deine Farbe in einem Theme zu schwach zu sehen, passt Headland die Helligkeit an.
- **Themes:** 26 stehen bereit. Manche ändern nur die Farben, andere auch Form, Schrift und Hintergrund, zum Beispiel **Nether** mit einem Lavasee oder **Skizzenbuch** auf kariertem Papier. Du bestimmst den Anfang für alle und ob jede Person unter **Konto** selbst wählen darf. Die Schriftgröße bleibt immer frei.
- **Eigene Themes:** Mit **Theme bauen** mischst du Farben, Form, Schrift und Hintergrund selbst. Text und Linien berechnet Headland so, dass alles lesbar bleibt. Danach stehen sie bei allen zur Wahl, bis zu 24 Stück.
- **Anmeldung:** Fünf Designs, dazu eigene Texte. Der Hintergrund ist eine Landschaft, die der Browser aus einem Seed zeichnet, oder dein eigenes Bild.
- **Statusseite:** Überschrift und Text für `/status`
- **Eigenes CSS** für alles andere. Machst du damit etwas kaputt, öffne `https://panel.example.com/?schlicht`, dann bleibt es weg.

Bewegte Hintergründe stehen still, wenn dein Gerät weniger Bewegung wünscht. Unter **Konto** schaltest du sie mit **Bewegter Hintergrund** ganz ab, sie brauchen dann keine Leistung.

Logo, Symbol und Bild sind ohne Anmeldung abrufbar, denn die Anmeldeseite zeigt sie.

## Hinweise

Unter **Verwaltung › Hinweise** kündigst du eine Wartung an oder meldest eine Störung: nach der Anmeldung, auf der Anmeldeseite oder auf der Statusseite, sofort oder zu einer bestimmten Zeit.
