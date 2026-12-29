import { t } from './i18n.ts'

const KINDS = ['video/mp4;codecs=avc1.42E01F', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
const RATE = 30
const SHARP = 8_000_000
const FADE = 450
const HOLD = 900

export const canFilm = () =>
  typeof MediaRecorder !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
  KINDS.some((kind) => MediaRecorder.isTypeSupported(kind))

const nextFrame = () => new Promise<number>((done) => requestAnimationFrame(done))

export async function film(
  name: string,
  { width, height, scenes }: { width: number; height: number; scenes: number },
  paint: (pen: CanvasRenderingContext2D, scene: number) => Promise<void>,
): Promise<void> {
  const kind = KINDS.find((entry) => MediaRecorder.isTypeSupported(entry))
  if (!kind) throw new Error(t`Dein Browser kann hier kein Video aufnehmen`)
  const sheet = () => Object.assign(document.createElement('canvas'), { width, height })
  const [screen, front, back] = [sheet(), sheet(), sheet()]
  const pen = screen.getContext('2d')!
  const parts: Blob[] = []
  const stream = screen.captureStream(RATE)
  const recorder = new MediaRecorder(stream, { mimeType: kind, videoBitsPerSecond: SHARP })
  recorder.ondataavailable = ({ data }) => data.size > 0 && parts.push(data)
  const over = new Promise<void>((done, fail) => {
    recorder.onstop = () => done()
    recorder.onerror = () => fail(new Error(t`Die Aufnahme ist abgebrochen`))
  })
  await paint(front.getContext('2d')!, 0)
  pen.drawImage(front, 0, 0)
  recorder.start()
  const show = async (length: number, draw: (share: number) => void) => {
    const begin = await nextFrame()
    for (let now = begin; now - begin < length; now = await nextFrame()) draw((now - begin) / length)
    draw(1)
  }
  try {
    await show(HOLD, () => pen.drawImage(front, 0, 0))
    for (let scene = 1; scene < scenes; scene++) {
      await paint(back.getContext('2d')!, scene)
      await show(FADE, (share) => {
        pen.globalAlpha = 1
        pen.drawImage(front, 0, 0)
        pen.globalAlpha = share
        pen.drawImage(back, 0, 0)
        pen.globalAlpha = 1
      })
      front.getContext('2d')!.drawImage(back, 0, 0)
      await show(scene === scenes - 1 ? HOLD * 2 : HOLD - FADE, () => pen.drawImage(front, 0, 0))
    }
  } finally {
    recorder.stop()
    await over
    for (const track of stream.getTracks()) track.stop()
  }
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob(parts, { type: kind.split(';')[0]! })),
    download: `${name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'headland'}.${kind.startsWith('video/mp4') ? 'mp4' : 'webm'}`,
  })
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 20_000)
}

export function caption(pen: CanvasRenderingContext2D, height: number, title: string, text: string) {
  const style = getComputedStyle(document.documentElement)
  const face = style.getPropertyValue('--font-sans')
  const color = (name: string) => style.getPropertyValue(`--color-${name}`).trim()
  pen.font = `600 26px ${face}`
  const wide = Math.max(pen.measureText(title).width, 120)
  pen.font = `400 19px ${face}`
  const box = Math.max(wide, pen.measureText(text).width) + 44
  pen.fillStyle = color('ground')
  pen.beginPath()
  pen.roundRect(28, height - 118, box, 90, 10)
  pen.fill()
  pen.fillStyle = color('ink')
  pen.font = `600 26px ${face}`
  pen.fillText(title, 50, height - 78)
  pen.fillStyle = color('soft')
  pen.font = `400 19px ${face}`
  pen.fillText(text, 50, height - 48)
}
