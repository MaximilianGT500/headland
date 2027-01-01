# Sicherheit

Headland steuert Docker, und wer Docker steuert, kann auf dem Rechner alles. Findest du eine Lücke, hilft eine vertrauliche Meldung allen, die Headland betreiben.

## Eine Lücke melden

Melde Sicherheitslücken bitte nicht öffentlich als Issue, sondern vertraulich:

- über **Security › Report a vulnerability** in diesem Repository oder
- über das [Kontaktformular](https://m-s.gg).

Hilfreich sind:

- die Version von Headland, sie steht in `sudo headland status`
- welcher Zugang für den Angriff nötig ist: keiner, ein Recht an einem Server oder ein Administrator
- die Schritte zum Nachstellen und was jemand damit erreicht

Schick keine echten Passwörter oder Daten anderer Personen mit und teste nur auf deiner eigenen Installation.

## Unterstützte Versionen

Sicherheitsupdates gibt es für die neueste Version. Wie du aktualisierst, steht unter [Betrieb](docs/betrieb.md#aktualisieren).

## So ist Headland gesichert

- Jeder Minecraft-Server läuft in einem eigenen Container ohne Root, ohne zusätzliche Rechte, mit schreibgeschütztem Dateisystem und fester Speichergrenze. Er sieht nur seinen eigenen Ordner. Ein bösartiges Plugin kommt damit nicht an die Dateien anderer Server, an Headland oder an den Rechner. Auch Headland selbst folgt beim Lesen und Schreiben keiner Verknüpfung, die aus dem Ordner eines Servers hinausführt.
- Headland selbst gibt seine Root-Rechte beim Start ab. Den Socket von Docker behält es, sonst könnte es keine Server starten. Deshalb gilt: Wer Headland übernimmt, übernimmt den Rechner.
- Passwörter liegen als scrypt-Hash in der Datenbank, Sitzungen und API-Schlüssel als SHA-256. Nach fünf falschen Versuchen verlängert sich die Wartezeit mit jedem weiteren, auch wenn viele zugleich kommen.
- [Passkeys](docs/verwaltung.md#passkeys) gelten nur für die Domain, unter der sie angelegt wurden. Bei der Anmeldung über andere Dienste nutzt Headland OAuth 2.0 mit PKCE und prüft bei OpenID Connect Aussteller, Empfänger, Ablauf und Nonce des Tokens.
- Rechte gibt es je Server und je Bereich, [Rollen](docs/verwaltung.md#rollen) öffnen Teile der Verwaltung. Niemand vergibt mehr, als er selbst darf. Jede Änderung steht mit Name und Adresse im Protokoll.
- Logo und Bild der Anmeldung liefert Headland so aus, dass Skripte in einer SVG-Datei nicht laufen. Eigenes CSS kann nichts von fremden Servern laden.
- Die Verbindung zu [Nodes](docs/nodes.md) ist mit TLS und einem gemeinsamen Schlüssel gesichert.
- Läuft auf dem Hauptrechner [nur das Panel](docs/nodes.md#nur-das-panel), bekommt es mit dem Installationsskript gar keinen Zugriff auf Docker.
- Die [KI](docs/verwaltung.md#ki-für-die-konsole) ändert nichts ohne Zustimmung und darf nur, was die fragende Person auch von Hand dürfte. Chat, Spielernamen, Adressen und Schlüssel nimmt Headland aus allem heraus, was an den Anbieter geht.
- Backups in der [Fernsicherung](docs/betrieb.md#fernsicherung) verschlüsselt Headland mit AES-256-GCM, wenn du eine Passphrase angibst.
- Mit Docker lauscht die Oberfläche ohne weitere Einstellung nur auf `127.0.0.1`.

## Sicher betreiben

- Mach Headland im Internet nur über [HTTPS](docs/https.md) erreichbar.
- Schalte unter **Konto** den zweiten Faktor ein, vor allem als Administrator.
- Gib nur Leuten das Recht **Verwalten**, denen du vertraust. Sie können Plugins installieren und damit im Container des Servers alles tun.
- Lass den Port eines Nodes in der Firewall nur für die Adresse des Hauptrechners offen. Docker öffnet Ports an `ufw` vorbei, nimm die Firewall deines Anbieters.
- Schalte bei Servern, die nicht für alle sind, die Whitelist ein.
- Bewahr [Sicherungen von Headland](docs/betrieb.md#headland-selbst-sichern) gut auf. Darin stecken deine Schlüssel für andere Dienste.

## Bewusste Grenzen

- Schlüssel für CurseForge, die Fernsicherung, Anmeldedienste, Nodes und Benachrichtigungen stehen lesbar in der Datenbank. Lesen können den Ordner `data` nur root und der Benutzer, unter dem Headland läuft.
- Alle Minecraft-Server eines Rechners laufen unter demselben Benutzer und in einem gemeinsamen Netz, damit Proxy und Datenbanken funktionieren. Sie erreichen einander über das Netz, aber nicht über Dateien.
- Wer Moderator ist, sieht die Konsole und damit auch IP-Adressen und den Chat.

## In English

Please report vulnerabilities privately through **Security › Report a vulnerability** in this repository, not as a public issue. Include the version, the kind of account the attack needs and the steps to reproduce it.
