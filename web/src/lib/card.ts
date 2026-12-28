import type { Scene } from '@shared/look.ts'
import { paintScene } from '../ui/scenes.ts'
import { pictureOf } from './api.ts'
import { t } from './i18n.ts'

export interface Fact {
  label: string
  value: string
  note: string
}

export interface Card {
  brand: string
  server: string
  year: number
  hours: string
  people: string
  days: string
  facts: Fact[]
  top: { name: string; uuid: string; value: string; share: number }[]
  months: number[]
  names: string[]
  file: string
}

const WIDE = 1200
const HIGH = 1500
const EDGE = 84
const BLOCK = 6

const face = async (uuid: string): Promise<HTMLImageElement | null> => {
  const picture = new Image()
  picture.src = pictureOf(`skins/${uuid}`)
  return picture.decode().then(
    () => (picture.naturalWidth > 0 ? picture : null),
    () => null,
  )
}

export function saveCanvas(canvas: HTMLCanvasElement, name: string): Promise<void> {
  return new Promise((done, fail) =>
    canvas.toBlob((blob) => {
      if (!blob) return fail(new Error(t`Das Bild lässt sich nicht speichern`))
      const link = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(blob),
        download: `${name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'headland'}.png`,
      })
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
      done()
    }, 'image/png'),
  )
}

export async function drawCard(card: Card): Promise<void> {
  const root = document.documentElement
  const style = getComputedStyle(root)
  const color = (name: string) => style.getPropertyValue(`--color-${name}`).trim()
  const title = `${style.getPropertyValue('--face') || style.getPropertyValue('--font-sans')}`
  const body = `${style.getPropertyValue('--face-body') || style.getPropertyValue('--font-sans')}`
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDE, height: HIGH })
  const pen = canvas.getContext('2d')!
  await Promise.all([document.fonts.load(`600 80px ${title}`, card.server), document.fonts.load(`500 30px ${body}`, card.server)]).catch(
    () => [],
  )
  const faces = await Promise.all(card.top.map(({ uuid }) => face(uuid)))

  pen.fillStyle = color('ground')
  pen.fillRect(0, 0, WIDE, HIGH)
  const back = document.createElement('canvas')
  const step = paintScene(back, (root.dataset.scene ?? 'none') as Scene, WIDE / BLOCK, HIGH / BLOCK, style)
  if (step) {
    step(47)
    pen.imageSmoothingEnabled = false
    pen.drawImage(back, 0, 0, WIDE, HIGH)
  } else {
    const glow = pen.createRadialGradient(WIDE * 0.8, 0, 0, WIDE * 0.8, 0, HIGH)
    glow.addColorStop(0, color('raise'))
    glow.addColorStop(1, color('ground'))
    pen.fillStyle = glow
    pen.fillRect(0, 0, WIDE, HIGH)
  }
  pen.globalAlpha = 0.9
  pen.fillStyle = color('ground')
  pen.beginPath()
  pen.roundRect(EDGE / 2, 210, WIDE - EDGE, HIGH - 210 - EDGE / 2, (parseFloat(style.getPropertyValue('--radius-lg')) || 0) * 1.6)
  pen.fill()
  pen.globalAlpha = 1

  const write = (
    text: string,
    x: number,
    y: number,
    size: number,
    tone = 'ink',
    weight = 500,
    family = body,
    align: CanvasTextAlign = 'left',
    most = WIDE,
  ) => {
    let now = size
    pen.textAlign = align
    pen.fillStyle = color(tone)
    do pen.font = `${weight} ${now}px ${family}`
    while (pen.measureText(text).width > most && --now > 12)
    pen.fillText(text, x, y)
  }
  const shaded = (work: () => void) => {
    pen.shadowColor = color('ground')
    pen.shadowBlur = 22
    work()
    work()
    pen.shadowBlur = 0
  }
  const right = WIDE - EDGE
  shaded(() => {
    write(card.server, EDGE, 150, 74, 'ink', 700, title, 'left', WIDE - EDGE * 2 - 200)
    write(String(card.year), right, 150, 74, 'bright', 700, title, 'right')
  })
  write(card.hours, EDGE, 400, 170, 'ink', 700, title, 'left', 700)
  write(t`Stunden gespielt`, EDGE, 456, 36, 'soft')
  write(card.people, right, 356, 40, 'ink', 600, body, 'right')
  write(card.days, right, 412, 40, 'ink', 600, body, 'right')

  const line = (y: number) => {
    pen.fillStyle = color('edge')
    pen.fillRect(EDGE, y, WIDE - EDGE * 2, 2)
  }
  line(504)
  const column = (WIDE - EDGE * 2 + 40) / 2
  card.facts.slice(0, 4).forEach(({ label, value, note }, index) => {
    const [x, y] = [EDGE + (index % 2) * column, 562 + Math.floor(index / 2) * 158]
    write(label, x, y, 26, 'soft')
    write(value, x, y + 56, 50, 'ink', 700, title, 'left', column - 50)
    write(note, x, y + 92, 24, 'soft', 500, body, 'left', column - 50)
  })
  line(866)
  const most = Math.max(1, ...card.months)
  const each = (WIDE - EDGE * 2) / 12
  card.months.forEach((value, index) => {
    const tall = Math.max(value > 0 ? 4 : 0, (value / most) * 130)
    pen.fillStyle = color('bright')
    pen.fillRect(EDGE + index * each + 8, 1036 - tall, each - 16, tall)
    write(card.names[index]!, EDGE + (index + 0.5) * each, 1068, 20, 'soft', 500, body, 'center', each)
  })
  line(1096)
  card.top.slice(0, 5).forEach(({ name, value, share }, index) => {
    const y = 1130 + index * 56
    const picture = faces[index]
    pen.imageSmoothingEnabled = false
    if (picture) {
      pen.drawImage(picture, 8, 8, 8, 8, EDGE, y, 40, 40)
      pen.drawImage(picture, 40, 8, 8, 8, EDGE, y, 40, 40)
    } else {
      pen.fillStyle = color('raise')
      pen.fillRect(EDGE, y, 40, 40)
      write(name.slice(0, 1).toUpperCase(), EDGE + 20, y + 29, 24, 'ink', 600, body, 'center')
    }
    write(name, EDGE + 60, y + 29, 28, 'ink', 600, body, 'left', 260)
    pen.fillStyle = color('line')
    pen.fillRect(EDGE + 340, y + 15, 470, 10)
    pen.fillStyle = color('bright')
    pen.fillRect(EDGE + 340, y + 15, 470 * share, 10)
    write(value, right, y + 29, 26, 'soft', 500, body, 'right')
  })
  write(card.brand, EDGE, HIGH - 58, 24, 'faint', 500)
  await saveCanvas(canvas, card.file)
}
