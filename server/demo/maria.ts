const wrong = (text: string) => ({ code: 1, out: '', err: `--------------\n${text}\n` })

export type FakeMaria = ReturnType<typeof createMaria>

export function createMaria() {
  const databases = new Map<string, string>()
  const users = new Map<string, string>()
  const grants = new Map<string, string>()

  const obey = (statement: string): string | null => {
    const name = /[`'](\w+)[`']/.exec(statement)?.[1] ?? ''
    if (/^CREATE DATABASE IF NOT EXISTS `\w+`/.test(statement)) databases.set(name, databases.get(name) ?? '')
    else if (/^(?:CREATE OR REPLACE|ALTER) USER '\w+'@'%' IDENTIFIED BY '\w+'$/.test(statement)) {
      if (statement.startsWith('ALTER') && !users.has(name)) return null
      users.set(name, /BY '(\w+)'$/.exec(statement)![1]!)
    } else if (statement.startsWith('GRANT ALL PRIVILEGES ON ')) {
      const [, pattern, user] = /^GRANT ALL PRIVILEGES ON `([^`]+)`\.\* TO '(\w+)'@'%'$/.exec(statement) ?? []
      if (!pattern || !user || /[^\\]_/.test(pattern)) return null
      grants.set(user, pattern.replaceAll('\\_', '_'))
    } else if (/^DROP DATABASE IF EXISTS `\w+`$/.test(statement)) databases.delete(name)
    else if (/^DROP USER IF EXISTS '\w+'@'%'$/.test(statement)) users.delete(name)
    else if (statement.startsWith('SELECT table_schema'))
      return [...databases]
        .filter(([, content]) => content)
        .map(([full, content]) => `${full}\t${content.length}\t${content.match(/CREATE TABLE/g)?.length ?? 0}\n`)
        .join('')
    else return null
    return ''
  }

  const run = (command: string[], env: string[], input: string): { code: number; out: string; err: string } => {
    const [program, first = ''] = command
    if (program === 'healthcheck.sh') return { code: 0, out: '', err: '' }
    const root = first === '--defaults-extra-file=/headland/client.cnf'
    if (program === 'mariadb-dump') {
      const content = databases.get(command.at(-1)!)
      if (!root || content === undefined) return wrong(`ERROR 1049 (42000): Unknown database '${command.at(-1)}'`)
      return { code: 0, out: `/*M!999999\\- enable the sandbox mode */ \n${content}`, err: '' }
    }
    if (program !== 'mariadb') return { code: 127, out: '', err: 'exec: not found' }
    if (root) {
      let out = ''
      for (const statement of input
        .split(';')
        .map((entry) => entry.trim())
        .filter(Boolean)) {
        const answer = obey(statement)
        if (answer === null) return wrong(`ERROR 1064 (42000) at line 1: You have an error in your SQL syntax near '${statement}'`)
        out += answer
      }
      return { code: 0, out, err: '' }
    }
    const user = command.find((part) => part.startsWith('--user='))?.slice(7) ?? ''
    const database = command.find((part) => part.startsWith('--database='))?.slice(11) ?? ''
    if (!users.has(user) || env.find((entry) => entry.startsWith('MYSQL_PWD='))?.slice(10) !== users.get(user))
      return wrong(`ERROR 1045 (28000): Access denied for user '${user}'@'localhost' (using password: YES)`)
    if (grants.get(user) !== database || !databases.has(database))
      return wrong(`ERROR 1044 (42000): Access denied for user '${user}'@'%' to database '${database}'`)
    if (!command.includes('--sandbox')) return wrong('ohne Schutz eingespielt')
    if (/^\\!/m.test(input)) return wrong('ERROR at line 2: Not allowed in the sandbox mode')
    if (/^USE `|DEFINER=`root`/m.test(input)) return wrong('ERROR 1227 (42000) at line 3: Access denied')
    databases.set(database, databases.get(database)! + input)
    return { code: 0, out: '', err: '' }
  }

  return { databases, users, run }
}
