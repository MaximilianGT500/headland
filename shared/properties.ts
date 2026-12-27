import { m, type Text } from './speech.ts'

export type PropertyKind =
  | { kind: 'switch' }
  | { kind: 'text'; long?: boolean }
  | { kind: 'secret' }
  | { kind: 'number'; min: number; max: number; unit?: Text }
  | { kind: 'choice'; options: [value: string, label: Text][] }

export type Property = { key: string; title: Text; hint: Text; usual: string } & PropertyKind

export const MANAGED = ['server-port', 'server-ip', 'enable-jmx-monitoring', 'level-name'] as const

const on = 'true'
const off = 'false'

export const PROPERTY_GROUPS: { title: Text; items: Property[] }[] = [
  {
    title: m`Spiel`,
    items: [
      {
        key: 'motd',
        title: m`Text in der Serverliste`,
        hint: m`Farben mit §, zum Beispiel §a für Grün. Zwei Zeilen passen.`,
        usual: 'A Minecraft Server',
        kind: 'text',
        long: true,
      },
      {
        key: 'gamemode',
        title: m`Spielmodus`,
        hint: m`Damit fangen neue Spieler an.`,
        usual: 'survival',
        kind: 'choice',
        options: [
          ['survival', m`Überleben`],
          ['creative', m`Kreativ`],
          ['adventure', m`Abenteuer`],
          ['spectator', m`Zuschauer`],
        ],
      },
      { key: 'force-gamemode', title: m`Spielmodus erzwingen`, hint: m`Setzt ihn bei jedem Beitritt neu.`, usual: off, kind: 'switch' },
      {
        key: 'difficulty',
        title: m`Schwierigkeit`,
        hint: m`Gilt für alle Welten.`,
        usual: 'easy',
        kind: 'choice',
        options: [
          ['peaceful', m`Friedlich`],
          ['easy', m`Einfach`],
          ['normal', m`Normal`],
          ['hard', m`Schwer`],
        ],
      },
      { key: 'hardcore', title: 'Hardcore', hint: m`Wer stirbt, kann nur noch zuschauen.`, usual: off, kind: 'switch' },
      {
        key: 'allow-flight',
        title: m`Fliegen erlauben`,
        hint: m`Nötig für viele Mods. Sonst fliegt raus, wer in der Luft steht.`,
        usual: off,
        kind: 'switch',
      },
      {
        key: 'spawn-protection',
        title: m`Schutz am Spawn`,
        hint: m`In diesem Umkreis bauen nur Operatoren. 0 schaltet ihn ab.`,
        usual: '16',
        kind: 'number',
        min: 0,
        max: 256,
        unit: 'Blöcke',
      },
      { key: 'pvp', title: m`Spieler gegen Spieler`, hint: m`Seit 1.21.9 ist das eine Spielregel.`, usual: on, kind: 'switch' },
    ],
  },
  {
    title: m`Spieler`,
    items: [
      {
        key: 'max-players',
        title: m`Plätze`,
        hint: m`So viele Spieler passen gleichzeitig drauf.`,
        usual: '20',
        kind: 'number',
        min: 1,
        max: 10000,
      },
      { key: 'white-list', title: m`Whitelist`, hint: m`Nur wer auf der Liste steht, kommt rein.`, usual: off, kind: 'switch' },
      {
        key: 'enforce-whitelist',
        title: m`Whitelist sofort anwenden`,
        hint: m`Wirft Spieler raus, die beim Einschalten nicht darauf stehen.`,
        usual: off,
        kind: 'switch',
      },
      {
        key: 'online-mode',
        title: m`Konten bei Mojang prüfen`,
        hint: m`Ohne die Prüfung kann sich jeder als jemand anderes ausgeben. Nur hinter einem Proxy ausschalten.`,
        usual: on,
        kind: 'switch',
      },
      {
        key: 'enforce-secure-profile',
        title: m`Signierte Chats verlangen`,
        hint: m`Aus lassen Mods und Plugins mehr Freiheit im Chat.`,
        usual: on,
        kind: 'switch',
      },
      {
        key: 'player-idle-timeout',
        title: m`Untätige Spieler rauswerfen`,
        hint: m`0 heißt nie.`,
        usual: '0',
        kind: 'number',
        min: 0,
        max: 1440,
        unit: 'Minuten',
      },
      {
        key: 'hide-online-players',
        title: m`Namen in der Serverliste verbergen`,
        hint: m`Zeigt nur die Anzahl.`,
        usual: off,
        kind: 'switch',
      },
      {
        key: 'op-permission-level',
        title: m`Rechte der Operatoren`,
        hint: m`4 darf alles, auch den Server stoppen.`,
        usual: '4',
        kind: 'number',
        min: 0,
        max: 4,
      },
    ],
  },
  {
    title: m`Leistung`,
    items: [
      {
        key: 'view-distance',
        title: m`Sichtweite`,
        hint: m`So viele Chunks schickt der Server in jede Richtung. Weniger entlastet Netz und RAM.`,
        usual: '10',
        kind: 'number',
        min: 2,
        max: 32,
        unit: 'Chunks',
      },
      {
        key: 'simulation-distance',
        title: m`Simulationsweite`,
        hint: m`So weit wachsen Pflanzen und laufen Kreaturen. Kostet am meisten CPU.`,
        usual: '10',
        kind: 'number',
        min: 2,
        max: 32,
        unit: 'Chunks',
      },
      {
        key: 'entity-broadcast-range-percentage',
        title: m`Sichtbare Kreaturen`,
        hint: m`Ab welcher Entfernung Spieler sie sehen. Weniger entlastet das Netz.`,
        usual: '100',
        kind: 'number',
        min: 10,
        max: 1000,
        unit: '%',
      },
      {
        key: 'sync-chunk-writes',
        title: m`Chunks sofort auf die Platte schreiben`,
        hint: m`Aus ist schneller. Bei einem Stromausfall fehlen dann die letzten Sekunden.`,
        usual: on,
        kind: 'switch',
      },
      {
        key: 'network-compression-threshold',
        title: m`Pakete verkleinern ab`,
        hint: '-1 schaltet es ab, sinnvoll hinter einem Proxy.',
        usual: '256',
        kind: 'number',
        min: -1,
        max: 65536,
        unit: 'Byte',
      },
      {
        key: 'max-tick-time',
        title: m`Längster Tick`,
        hint: m`Dauert einer länger, beendet sich der Server. -1 schaltet das ab.`,
        usual: '60000',
        kind: 'number',
        min: -1,
        max: 600000,
        unit: 'ms',
      },
      {
        key: 'region-file-compression',
        title: m`Welt packen mit`,
        hint: m`LZ4 braucht weniger CPU und mehr Platz.`,
        usual: 'deflate',
        kind: 'choice',
        options: [
          ['deflate', 'Deflate'],
          ['lz4', 'LZ4'],
          ['none', m`Ungepackt`],
        ],
      },
      {
        key: 'pause-when-empty-seconds',
        title: m`Pause ohne Spieler`,
        hint: m`Danach hält das Spiel an, bis jemand kommt. 0 oder weniger schaltet sie ab.`,
        usual: '60',
        kind: 'number',
        min: -1,
        max: 86400,
        unit: 'Sekunden',
      },
    ],
  },
  {
    title: m`Neue Welten`,
    items: [
      { key: 'level-seed', title: m`Seed`, hint: m`Gilt nur für Welten, die es noch nicht gibt.`, usual: '', kind: 'text' },
      {
        key: 'level-type',
        title: m`Art der Welt`,
        hint: m`Auch das gilt nur für neue Welten.`,
        usual: 'minecraft:normal',
        kind: 'choice',
        options: [
          ['minecraft:normal', m`Normal`],
          ['minecraft:flat', m`Flach`],
          ['minecraft:large_biomes', m`Große Biome`],
          ['minecraft:amplified', m`Zerklüftet`],
        ],
      },
      { key: 'generate-structures', title: m`Dörfer und Bauwerke`, hint: m`Erzeugt auch Festungen und Tempel.`, usual: on, kind: 'switch' },
      {
        key: 'max-world-size',
        title: m`Größe der Welt`,
        hint: m`Abstand der Grenze von der Mitte.`,
        usual: '29999984',
        kind: 'number',
        min: 1,
        max: 29999984,
        unit: 'Blöcke',
      },
    ],
  },
  {
    title: m`Ressourcenpaket`,
    items: [
      { key: 'resource-pack', title: m`Adresse`, hint: m`Ein Link, der direkt auf die ZIP-Datei zeigt.`, usual: '', kind: 'text' },
      {
        key: 'resource-pack-sha1',
        title: 'SHA-1',
        hint: m`Prüfsumme der ZIP-Datei. So merkt der Client, wenn sich etwas ändert.`,
        usual: '',
        kind: 'text',
      },
      { key: 'require-resource-pack', title: m`Pflicht`, hint: m`Wer ablehnt, fliegt raus.`, usual: off, kind: 'switch' },
      {
        key: 'resource-pack-prompt',
        title: m`Nachricht dazu`,
        hint: m`Als JSON-Text, zum Beispiel "Bitte annehmen".`,
        usual: '',
        kind: 'text',
      },
    ],
  },
  {
    title: m`Netz und Sicherheit`,
    items: [
      {
        key: 'enable-status',
        title: m`In der Serverliste antworten`,
        hint: m`Aus wirkt der Server offline, beitreten geht trotzdem.`,
        usual: on,
        kind: 'switch',
      },
      {
        key: 'accept-transfers',
        title: m`Weiterleitungen annehmen`,
        hint: m`Von anderen Servern mit dem Befehl transfer.`,
        usual: off,
        kind: 'switch',
      },
      {
        key: 'prevent-proxy-connections',
        title: m`VPN erschweren`,
        hint: m`Vergleicht die Adresse mit der, die Mojang sieht.`,
        usual: off,
        kind: 'switch',
      },
      { key: 'log-ips', title: m`IP-Adressen protokollieren`, hint: m`Aus stehen sie nicht mehr in den Logs.`, usual: on, kind: 'switch' },
      {
        key: 'rate-limit',
        title: m`Pakete je Sekunde`,
        hint: m`Wer mehr schickt, fliegt raus. 0 heißt ohne Grenze.`,
        usual: '0',
        kind: 'number',
        min: 0,
        max: 100000,
      },
      { key: 'enable-command-block', title: m`Befehlsblöcke`, hint: m`Seit 1.21.9 ist das eine Spielregel.`, usual: off, kind: 'switch' },
      {
        key: 'enable-rcon',
        title: 'RCON',
        hint: m`Headland braucht es nicht. Nur für andere Programme einschalten.`,
        usual: off,
        kind: 'switch',
      },
      { key: 'rcon.password', title: m`RCON-Passwort`, hint: m`Ohne Passwort bleibt RCON aus.`, usual: '', kind: 'secret' },
      {
        key: 'enable-query',
        title: 'Query',
        hint: m`Antwortet Serverlisten im Netz. Dafür braucht es unter Einstellungen einen weiteren Port mit UDP.`,
        usual: off,
        kind: 'switch',
      },
    ],
  },
]

export const PROPERTIES = new Map(PROPERTY_GROUPS.flatMap(({ items }) => items.map((item) => [item.key, item] as const)))
