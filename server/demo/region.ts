import { deflateSync } from 'node:zlib'

export type Value = { type: number; body: Buffer }
const int = (value: number) => {
  const body = Buffer.alloc(4)
  body.writeInt32BE(value)
  return body
}
const long = (value: number | bigint) => {
  const body = Buffer.alloc(8)
  body.writeBigInt64BE(BigInt(value))
  return body
}
const words = (value: string) => {
  const text = Buffer.from(value, 'utf8')
  const size = Buffer.alloc(2)
  size.writeUInt16BE(text.length)
  return Buffer.concat([size, text])
}

const real = (value: number) => {
  const body = Buffer.alloc(8)
  body.writeDoubleBE(value)
  return body
}
const half = (value: number) => {
  const body = Buffer.alloc(4)
  body.writeFloatBE(value)
  return body
}

export const tag = {
  half: (value: number): Value => ({ type: 5, body: half(value) }),
  real: (value: number): Value => ({ type: 6, body: real(value) }),
  byte: (value: number): Value => ({ type: 1, body: Buffer.from([value & 255]) }),
  bytes: (values: Buffer): Value => ({ type: 7, body: Buffer.concat([int(values.length), values]) }),
  int: (value: number): Value => ({ type: 3, body: int(value) }),
  long: (value: number): Value => ({ type: 4, body: long(value) }),
  text: (value: string): Value => ({ type: 8, body: words(value) }),
  ints: (values: number[]): Value => ({ type: 11, body: Buffer.concat([int(values.length), ...values.map(int)]) }),
  longs: (values: bigint[]): Value => ({ type: 12, body: Buffer.concat([int(values.length), ...values.map(long)]) }),
  list: (values: Value[]): Value => ({
    type: 9,
    body: Buffer.concat([Buffer.from([values[0]?.type ?? 0]), int(values.length), ...values.map(({ body }) => body)]),
  }),
  map: (values: Record<string, Value>): Value => ({
    type: 10,
    body: Buffer.concat([
      ...Object.entries(values).flatMap(([name, value]) => [Buffer.from([value.type]), words(name), value.body]),
      Buffer.from([0]),
    ]),
  }),
}

export const nbtOf = (values: Record<string, Value>) => Buffer.concat([Buffer.from([10, 0, 0]), tag.map(values).body])

export function packRegion(chunks: { x: number; z: number; data: Buffer; at?: number }[], kind = 2): Buffer {
  const head = Buffer.alloc(8192)
  const bodies: Buffer[] = []
  let sector = 2
  for (const { x, z, data, at = 0 } of chunks) {
    const body = Buffer.alloc(Math.ceil((data.length + 5) / 4096) * 4096)
    body.writeUInt32BE(data.length + 1)
    body[4] = kind
    data.copy(body, 5)
    const index = (x & 31) + (z & 31) * 32
    head.writeUInt32BE((sector << 8) | (body.length / 4096), index * 4)
    head.writeUInt32BE(Math.floor(at / 1000), 4096 + index * 4)
    sector += body.length / 4096
    bodies.push(body)
  }
  return Buffer.concat([head, ...bodies])
}

export interface FakeChunk {
  x: number
  z: number
  block: string
  minutes: number
}

export type Form = 'ids' | 'mixed' | 'names'

const palettes: Record<Form, (block: string) => Record<string, Value>> = {
  ids: (block) => ({ palette: tag.list([tag.text(block)]) }),
  mixed: (block) => ({
    palette: tag.list([
      tag.map({ '': tag.text('minecraft:air') }),
      tag.map({ id: tag.text(block), properties: tag.map({ snowy: tag.text('true') }) }),
    ]),
    data: tag.longs(new Array<bigint>(256).fill(0x1111111111111111n)),
  }),
  names: (block) => ({ palette: tag.list([tag.map({ Name: tag.text(block) })]) }),
}

export function regionOf(
  chunks: FakeChunk[],
  pack: { kind: number; work: (data: Buffer) => Buffer } = { kind: 2, work: (data) => deflateSync(data) },
  form: Form = 'ids',
  more: Record<string, Value> = {},
): Buffer {
  return packRegion(
    chunks.map(({ x, z, block, minutes }) => ({
      x,
      z,
      data: pack.work(
        nbtOf({
          DataVersion: tag.int(form === 'names' ? 4671 : 5141),
          xPos: tag.int(x),
          yPos: tag.int(-4),
          zPos: tag.int(z),
          [form === 'names' ? 'Status' : 'status']: tag.text('minecraft:full'),
          InhabitedTime: tag.long(minutes * 1200),
          sections: tag.list([tag.map({ Y: tag.byte(4), block_states: tag.map(palettes[form](block)) })]),
          ...more,
        }),
      ),
    })),
    pack.kind,
  )
}
