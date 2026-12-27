import type { Brain, Said } from './minds.ts'
import { topicOf } from './topics.ts'
import { either } from './words.ts'

export const PLUGIN = either('Rechtebuch', 'Rulebook')
export const OLD_PLUGIN = `${PLUGIN}-5.1.0.jar`
export const TROUBLE = [
  `Error occurred while enabling ${PLUGIN} v5.1.0 (Is it up to date?)`,
  "java.lang.NoSuchFieldError: Class org.bukkit.Particle does not have member field 'org.bukkit.Particle VILLAGER_HAPPY'",
  `\tat example.${PLUGIN.toLowerCase()}.Board.<clinit>(Board.java:41) ~[${OLD_PLUGIN}:?]`,
  `\tat example.${PLUGIN.toLowerCase()}.${PLUGIN}.onEnable(${PLUGIN}.java:63) ~[${OLD_PLUGIN}:?]`,
  '\tat org.bukkit.plugin.java.JavaPlugin.setEnabled(JavaPlugin.java:288) ~[paper-api-26.4.1.jar:?]',
]

const update: Said = {
  call: 'propose_fix',
  input: {
    title: either(`${PLUGIN} aktualisieren`, `Update ${PLUGIN}`),
    reason: either('Version 5.2.1 passt zu Minecraft 26.4.1.', 'Version 5.2.1 fits Minecraft 26.4.1.'),
    restart: true,
    steps: [{ kind: 'update_content', path: `plugins/${OLD_PLUGIN}` }],
  },
}
const only = either(
  'Das ist nur eine Demo, hier antwortet keine echte KI. Frag beim Server Survival nach den Fehlern in der Konsole oder nach den Plugins, dann siehst du, wie es geht.',
  'This is only a demo, there is no real AI answering here. On the server Survival, ask about the errors in the console or about the plugins to see how it works.',
)

export const demoBrain: Brain = ({ asked, results }) => {
  const question = /<question>\n([\s\S]*?)\n<\/question>/.exec(asked.at(-1) ?? '')?.[1] ?? asked.at(-1) ?? ''
  const [last] = results.at(-1) ?? []
  const fresh = results.length === 0 || !last
  if (last?.name === 'propose_fix') {
    if (/declined|not accepted/.test(last.text)) return [{ text: only }]
    return last.failed
      ? [{ text: either('Das hat nicht geklappt. Der Server ist unverändert.', 'That did not work. The server is unchanged.') }]
      : [
          {
            text: either(
              `Das war es: ${PLUGIN} läuft jetzt in Version 5.2.1, und beim Start kam die Meldung nicht mehr. Die Gruppen und Rechte sind dieselben wie vorher.`,
              `That was it: ${PLUGIN} now runs in version 5.2.1, and the message did not come back at startup. Groups and permissions are the same as before.`,
            ),
          },
        ]
  }
  const topic = topicOf(question)
  if (topic === 'slow') {
    if (fresh) return [{ call: 'read_performance', input: {} }]
    const [middle = '?', most = '?'] = [/median ([\d.]+)/, /below ([\d.]+)/].map((find) => find.exec(last!.text)?.[1] ?? '?')
    return [
      {
        text: either(
          `Im Moment nichts. Ein Tick dauert meist ${middle.replace('.', ',')} ms, und selbst in vollen Stunden bleibt er fast immer unter ${most.replace('.', ',')} ms. Erst ab 50 ms merkt ihr etwas.\n\nWenn es trotzdem ruckelt, miss unter **Leistung** genau dann, wenn es passiert. Dort steht danach, welches Plugin wie viel Zeit braucht.`,
          `Nothing at the moment. A tick usually takes ${middle} ms, and even in busy hours it almost always stays below ${most} ms. You only notice something from 50 ms on.\n\nIf it still stutters, take a measurement under **Performance** at the moment it happens. It then shows which plugin needs how much time.`,
        ),
      },
    ]
  }
  const troubled = asked.join('\n').includes(TROUBLE[0]!)
  if (!troubled) return [{ text: only }]
  if (fresh)
    return topic === 'fit'
      ? [{ call: 'list_content', input: {} }]
      : [
          { call: 'read_console', input: { search: PLUGIN } },
          { call: 'list_content', input: {} },
        ]
  return [
    {
      text: either(
        `Es liegt an **${PLUGIN}**. Installiert ist Version 5.1.0, und die sucht beim Start nach einem Partikel, den es in Minecraft 26.4.1 unter diesem Namen nicht mehr gibt (\`VILLAGER_HAPPY\`). Deshalb schaltet Paper das Plugin ab, und eure Gruppen und Rechte gelten gerade nicht.\n\nDie übrigen Plugins laden ohne Fehler. Für ${PLUGIN} gibt es ein Update, das dazu passt.`,
        `The cause is **${PLUGIN}**. Version 5.1.0 is installed, and at startup it looks for a particle that no longer exists under this name in Minecraft 26.4.1 (\`VILLAGER_HAPPY\`). That is why Paper turns the plugin off, and your groups and permissions do not apply right now.\n\nThe other plugins load without errors. There is an update for ${PLUGIN} that fits.`,
      ),
    },
    update,
  ]
}
