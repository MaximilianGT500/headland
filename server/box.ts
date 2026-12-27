import { posix } from 'node:path'
import ssh, { type SFTPWrapper } from 'ssh2'
import { inner, m, type Text } from '../shared/speech.ts'
import { printOf } from './auth.ts'
import type { Shelf } from './depot.ts'
import { Refusal, textOf } from './errors.ts'
import { inParallel } from './web.ts'

export interface BoxPlace {
  kind: 'sftp'
  host: string
  port: number
  folder: string
  user: string
  secret: string
  print: string
}

const WIDTH = 16
const { STATUS_CODE } = ssh.utils.sftp

type Done<T> = (error?: Error | null, value?: T) => void

const isKey = (secret: string) => /-----BEGIN [A-Z ]*PRIVATE KEY-----|PuTTY-User-Key-File/.test(secret)

function explain(error: Error & { level?: string; code?: string | number }, host: string): Text {
  if (error.level === 'client-authentication') return m`${host} nimmt Name und Passwort nicht an`
  if (error.code === 'ENOTFOUND' || error.code === 'EAI_AGAIN') return m`Diese Adresse gibt es nicht`
  if (error.code === 'ECONNREFUSED') return m`Unter dieser Adresse antwortet nichts`
  if (error.level === 'client-timeout' || error.code === 'ETIMEDOUT') return m`${host} antwortet nicht`
  return textOf(error)
}

export function openBox({ host, port, folder, user, secret, print: known }: BoxPlace): Shelf {
  let print: string | null = null
  let link: Promise<{ client: InstanceType<typeof ssh.Client>; sftp: SFTPWrapper }> | null = null
  const made = new Set<string>(['', '.', '/'])
  const at = (path: string) => posix.join(folder || '.', path)

  const connect = () =>
    new Promise<{ client: InstanceType<typeof ssh.Client>; sftp: SFTPWrapper }>((done, fail) => {
      const client = new ssh.Client()
      const lost = () => {
        link = null
        made.clear()
        for (const root of ['', '.', '/']) made.add(root)
      }
      client.on('keyboard-interactive', (_title, _text, _language, prompts, finish) => finish(prompts.map(() => secret)))
      client.on('ready', () => {
        client.setNoDelay(true)
        client.sftp((error, sftp) => {
          if (error) return fail(new Refusal(502, m`${host} bietet kein SFTP an`))
          sftp.setMaxListeners(0)
          done({ client, sftp })
        })
      })
      client.on('error', (error) => {
        lost()
        const stranger = print !== null && known !== '' && print !== known
        fail(new Refusal(502, stranger ? m`${host} hat einen anderen Fingerabdruck als bisher: ${print!}` : explain(error, host)))
      })
      client.on('close', lost)
      client.connect({
        host,
        port,
        username: user,
        ...(isKey(secret) ? { privateKey: secret } : { password: secret, tryKeyboard: true }),
        readyTimeout: 20_000,
        keepaliveInterval: 20_000,
        hostVerifier: (key: Buffer) => {
          print = printOf(key)
          return known === '' || print === known
        },
      })
    })

  const act = async <T>(work: (sftp: SFTPWrapper, done: Done<T>) => void): Promise<T> => {
    const { sftp } = await (link ??= connect().catch((error: unknown) => {
      link = null
      throw error
    }))
    return new Promise<T>((done, fail) => {
      const gone = () => fail(new Refusal(502, m`Die Verbindung zu ${host} ist abgerissen`))
      sftp.once('close', gone)
      work(sftp, (error, value) => {
        sftp.off('close', gone)
        if (error) fail(error)
        else done(value as T)
      })
    })
  }
  const absent = (error: unknown) => (error as { code?: number }).code === STATUS_CODE.NO_SUCH_FILE

  const need = async (path: string): Promise<void> => {
    if (made.has(path)) return
    await need(posix.dirname(path))
    await act<void>((sftp, done) => sftp.mkdir(path, done)).catch(async (error: unknown) => {
      if (error instanceof Refusal) throw error
      const info = await act<{ isDirectory(): boolean }>((sftp, done) => sftp.stat(path, done as never)).catch(() => null)
      if (!info?.isDirectory()) throw new Refusal(502, m`Der Ordner ${path} lässt sich dort nicht anlegen: ${inner(textOf(error))}`)
    })
    made.add(path)
  }

  const read = (path: string) =>
    act<{ filename: string; attrs: { size: number; isDirectory(): boolean } }[]>((sftp, done) => sftp.readdir(path, done as never)).catch(
      (error: unknown) => {
        if (absent(error)) return []
        throw error
      },
    )

  return {
    async list(path) {
      const found = new Map<string, number>()
      const walk = async (inside: string) => {
        const folders: string[] = []
        for (const { filename, attrs } of await read(at(posix.join(path, inside)))) {
          const name = inside ? `${inside}/${filename}` : filename
          if (attrs.isDirectory()) folders.push(name)
          else if (!filename.endsWith('.neu')) found.set(name, attrs.size)
        }
        await inParallel(folders, WIDTH, walk)
      }
      await walk('')
      return found
    },
    folders: async () => (await read(at(''))).filter(({ attrs }) => attrs.isDirectory()).map(({ filename }) => filename),
    async put(path, data) {
      const target = at(path)
      await need(posix.dirname(target))
      await act<void>((sftp, done) => sftp.writeFile(`${target}.neu`, data, done))
      await act<void>((sftp, done) => sftp.rename(`${target}.neu`, target, done)).catch(async () => {
        await act<void>((sftp, done) => sftp.unlink(target, done))
        await act<void>((sftp, done) => sftp.rename(`${target}.neu`, target, done))
      })
    },
    get: (path) =>
      act<Buffer>((sftp, done) => sftp.readFile(at(path), done as never)).catch((error: unknown) => {
        if (absent(error)) return null
        throw error
      }),
    remove: (path) =>
      act<void>((sftp, done) => sftp.unlink(at(path), done)).catch((error: unknown) => {
        if (!absent(error)) throw error
      }),
    print: () => print,
    close() {
      link?.then(({ client }) => client.end()).catch(() => undefined)
      link = null
    },
  }
}
