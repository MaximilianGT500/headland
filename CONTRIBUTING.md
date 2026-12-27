# Mitwirken an Headland

Danke, dass du Headland besser machen willst. Fehler, Ideen und Pull Requests sind willkommen. Für alle, die mitmachen, gilt der [Verhaltenskodex](CODE_OF_CONDUCT.md).

## Fehler melden

Schau zuerst in die [Issues](https://github.com/MaximilianGT500/headland/issues), ob es den Fehler schon gibt. Wenn nicht, eröffne ein neues mit der Vorlage „Fehler melden“. Am meisten helfen die Version, die Art der Installation, die Software des Servers und die passenden Zeilen aus dem Protokoll. Nimm vorher Passwörter, Schlüssel und die Adressen deiner Spieler heraus.

Sicherheitslücken meldest du bitte nicht öffentlich, sondern vertraulich wie in der [SECURITY.md](SECURITY.md) beschrieben.

## Ideen vorschlagen

Für neue Funktionen gibt es die Vorlage „Idee vorschlagen“. Beschreib dort vor allem, was du erreichen möchtest.

### Eine Ursache für einen Absturz ergänzen

Zeigt Headland nach einem Absturz keine Erklärung, fehlt das Muster. Schick die passenden Zeilen als Issue oder ergänze sie selbst in `server/diagnose.ts` mit einem Test in `test/konsole.test.ts`.

### Eine Serversoftware ergänzen

Name, Hinweis und Ordner stehen in `shared/software.ts`, Versionen und Download in `server/software.ts`. Eine nachgebaute Schnittstelle für die Tests gehört nach `server/demo/services.ts`.

### Einen Weg für Meldungen ergänzen

Jeder Weg ist ein Eintrag in `server/channels.ts`. Der Name kommt nach `shared/types.ts` unter `HookKind`, Felder und Hinweise stehen in `web/src/pages/settings.tsx`.

### Eine Übersetzung verbessern

Alle Texte liegen in `shared/languages`, eine Datei je Sprache. Links steht der deutsche Text, rechts die Übersetzung. Platzhalter wie `{0}` müssen erhalten bleiben. Wie eine neue Sprache dazukommt, steht unter [Entwicklung](docs/entwicklung.md#texte-und-sprachen).

## Code beitragen

Wie du startest, steht unter [Entwicklung](docs/entwicklung.md). Docker brauchst du dafür nicht, `npm run dev -- --demo` läuft mit erfundenen Servern. Vor einem Pull Request sollten diese Befehle ohne Fehler durchlaufen:

```sh
npm run format
npm run check
npm test
npm run build
```

## Regeln für den Code

- Keine Kommentare im Code. Namen von Funktionen und Variablen erklären, was passiert.
- Formatiert wird mit Prettier, die Einstellungen stehen in `.prettierrc`.
- Abhängigkeiten immer in der neuesten stabilen Version, und nur, wenn sie viel eigenen Code sparen.
- Farben, Größen und Abstände stehen in `web/src/app.css`, Farben für Diagramme in `web/src/charts/tones.ts`. Feste Werte in Komponenten gibt es nicht.
- Beispielnamen in Code, Tests und Beispieldaten sind Emi, Emily, Mia und Lea, Beispieladressen nutzen `example.com` oder `.example`.
- Schnittstellen anderer Anbieter baust du nach deren aktueller Dokumentation. Die nachgebauten Dienste in den Tests lehnen ab, was der echte Dienst ablehnt.
- Texte sprechen mit „du“, ohne Ausrufezeichen und ohne Übertreibungen. Jeder neue Text braucht seine Übersetzungen, `npm run texte` zeigt, welche fehlen.
- Kommt eine Umgebungsvariable dazu, gehört sie in beide Vorlagen, `.env.example` und `.env.en.example`, und in beide Anleitungen, [`docs/env.md`](docs/env.md) und [`docs/en/env.md`](docs/en/env.md).
- Änderst du eine Anleitung, ändere auch die englische Fassung in `docs/en`.

## Lizenz

Mit deinem Beitrag bestätigst du, dass du ihn selbst erstellt hast und er unter der [MIT-Lizenz](LICENSE) des Projekts stehen darf.
