import { createServer, type Socket } from 'node:net'

export interface DoorPlan {
  port: number
  motd: string
  slots: number
  icon: string | null
  names: string[] | null
  label: string
  waking: string
  refused: string
}

const LONGEST = 2048
const MOST_GUESTS = 512
export const KNOCK = 'knock '

export function writeVarInt(value: number): Buffer {
  const bytes: number[] = []
  let rest = value >>> 0
  do {
    const part = rest & 0x7f
    rest >>>= 7
    bytes.push(rest > 0 ? part | 0x80 : part)
  } while (rest > 0)
  return Buffer.from(bytes)
}

export function readVarInt(data: Buffer, start: number): [value: number, end: number] | null {
  let value = 0
  for (let index = 0; index < 5; index++) {
    const byte = data[start + index]
    if (byte === undefined) return null
    value |= (byte & 0x7f) << (7 * index)
    if ((byte & 0x80) === 0) return [value, start + index + 1]
  }
  throw new Error('VarInt ist zu lang')
}

export const packet = (id: number, ...parts: Buffer[]) => {
  const body = Buffer.concat([writeVarInt(id), ...parts])
  return Buffer.concat([writeVarInt(body.length), body])
}

export const textPart = (text: string) => {
  const bytes = Buffer.from(text, 'utf8')
  return Buffer.concat([writeVarInt(bytes.length), bytes])
}

const readText = (data: Buffer, start: number): [text: string, end: number] => {
  const size = readVarInt(data, start)
  if (!size) throw new Error('Text fehlt')
  return [data.toString('utf8', size[1], size[1] + size[0]), size[1] + size[0]]
}

export function openDoor(
  plan: DoorPlan,
  onWake: (name: string) => void,
  onRefuse: (name: string) => void = () => undefined,
): Promise<{ close: () => Promise<void> }> {
  const sockets = new Set<Socket>()
  const names = plan.names ? new Set(plan.names.map((name) => name.toLowerCase())) : null
  const status = (protocol: number) =>
    JSON.stringify({
      version: { name: plan.label, protocol },
      players: { max: plan.slots, online: 0 },
      description: { text: plan.motd },
      ...(plan.icon ? { favicon: plan.icon } : {}),
    })

  const talk = (socket: Socket) => {
    let data: Buffer = Buffer.alloc(0)
    let phase: 'hello' | 'status' | 'login' = 'hello'
    let protocol = 0
    let told = false
    sockets.add(socket)
    socket.setTimeout(10_000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('close', () => sockets.delete(socket))

    const handle = (body: Buffer) => {
      const [id, start] = readVarInt(body, 0)!
      if (phase === 'hello') {
        if (id !== 0) return socket.destroy()
        const version = readVarInt(body, start)!
        const [, afterAddress] = readText(body, version[1])
        const next = readVarInt(body, afterAddress + 2)!
        protocol = version[0]
        phase = next[0] === 1 ? 'status' : 'login'
        return
      }
      if (phase === 'status') {
        if (id === 0) {
          if (told) return socket.destroy()
          told = true
          socket.write(packet(0, textPart(status(protocol))))
        } else if (id === 1) socket.end(packet(1, body.subarray(start, start + 8)))
        return
      }
      if (id !== 0) return socket.destroy()
      const [name] = readText(body, start)
      const welcome = !names || names.has(name.toLowerCase())
      socket.end(packet(0, textPart(JSON.stringify({ text: welcome ? plan.waking : plan.refused }))))
      if (welcome) onWake(name)
      else onRefuse(name)
    }

    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk as Buffer])
      if (data[0] === 0xfe || data.length > LONGEST * 2) return socket.destroy()
      try {
        for (;;) {
          const size = readVarInt(data, 0)
          if (!size) return
          if (size[0] > LONGEST) return socket.destroy()
          if (data.length < size[1] + size[0]) return
          const body = data.subarray(size[1], size[1] + size[0])
          data = data.subarray(size[1] + size[0])
          handle(body)
          if (socket.destroyed || socket.writableEnded) return
        }
      } catch {
        socket.destroy()
      }
    })
  }

  return new Promise((done, fail) => {
    const server = createServer(talk)
    server.maxConnections = MOST_GUESTS
    server.once('error', fail)
    server.listen(plan.port, () => {
      server.off('error', fail)
      server.on('error', () => undefined)
      done({
        close: () =>
          new Promise((closed) => {
            server.close(() => closed())
            for (const socket of sockets) socket.destroySoon()
          }),
      })
    })
  })
}

if (import.meta.main) {
  const plan = JSON.parse(process.env.DOOR ?? '{}') as DoorPlan
  const door = await openDoor(
    plan,
    () => void setTimeout(() => void door.close().then(() => process.exit(0)), 300),
    (name) => console.log(`${KNOCK}${name}`),
  )
  process.on('SIGTERM', () => process.exit(3))
}
