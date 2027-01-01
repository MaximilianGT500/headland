import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Brand, type BrandFile, BRAND_FILES, brandStyle, PLAIN_BRAND, stylesOf, themeOf } from '../shared/look.ts'
import { m } from '../shared/speech.ts'
import type { Config } from './config.ts'
import type { Database } from './db.ts'
import { Refusal } from './errors.ts'

export interface Sign {
  title: string
  text: string
  image: string
  url: string
}
interface StoredFile {
  type: string
  stamp: string
}

const MOST: Record<BrandFile, number> = { logo: 512 * 1024, icon: 256 * 1024, picture: 4 * 1024 * 1024 }

export function pictureType(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(
    data.toString('utf8', 0, 4096),
  )
    ? 'image/svg+xml'
    : null
}

export async function readUpTo(body: ReadableStream<Uint8Array> | null, most: number): Promise<Buffer> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of (body ?? []) as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > most) throw new Refusal(413, m`Das ist zu viel auf einmal`)
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
const stamp = () => randomBytes(5).toString('hex')

export function createBrand({ db, config }: { db: Database; config: Config }) {
  const placeOf = (kind: BrandFile) => join(config.folders.brand, kind)
  const files = () => db.readSetting<Partial<Record<BrandFile, StoredFile>>>('brandFiles') ?? {}
  const css = () => db.readSetting<{ text: string; stamp: string }>('brandCss')

  let known: Brand | null = null
  const read = (): Brand => (known ??= load())
  const load = (): Brand => {
    const stored = db.readSetting<Partial<Brand>>('brand') ?? {}
    const kept = files()
    return {
      ...PLAIN_BRAND,
      ...stored,
      door: { ...PLAIN_BRAND.door, ...stored.door },
      status: { ...PLAIN_BRAND.status, ...stored.status },
      styled: css()?.stamp ?? null,
      files: Object.fromEntries(BRAND_FILES.map((kind) => [kind, kept[kind]?.stamp ?? null])) as Brand['files'],
    }
  }

  return {
    read,
    css: () => css()?.text ?? '',
    write({ styled: _styled, files: _files, ...brand }: Brand, text: string) {
      known = null
      db.writeSetting('brand', brand)
      db.writeSetting('brandCss', text.trim() ? { text, stamp: text === css()?.text ? css()!.stamp : stamp() } : null)
    },
    async keep(kind: BrandFile, data: Buffer) {
      const type = pictureType(data)
      if (!type) throw new Refusal(400, m`Das ist kein Bild. Nimm PNG, SVG, WebP oder JPEG.`)
      if (data.length > MOST[kind]) throw new Refusal(413, m`Das Bild ist zu groß. Höchstens ${{ bytes: MOST[kind] }}.`)
      const target = placeOf(kind)
      await writeFile(`${target}.neu`, data)
      await rename(`${target}.neu`, target)
      db.writeSetting('brandFiles', { ...files(), [kind]: { type, stamp: stamp() } })
      known = null
    },
    async drop(kind: BrandFile) {
      const { [kind]: _gone, ...rest } = files()
      db.writeSetting('brandFiles', rest)
      known = null
      await rm(placeOf(kind), { force: true })
    },
    async file(kind: string) {
      const known = BRAND_FILES.find((entry) => entry === kind)
      const kept = known && files()[known]
      if (!known || !kept || !existsSync(placeOf(known))) return null
      return { type: kept.type, data: await readFile(placeOf(known)) }
    },
    manifest() {
      const brand = read()
      const own = (['icon', 'logo'] as const).find((kind) => brand.files[kind])
      const shade = brand.mode === 'light' ? 'light' : 'dark'
      const { ground } = themeOf(brand[shade], brand.own, shade)
      return {
        name: brand.name,
        short_name: brand.name,
        id: '/',
        start_url: '/',
        display: 'standalone',
        background_color: ground,
        theme_color: ground,
        icons: own
          ? [{ src: `/brand/${own}?v=${brand.files[own]}`, sizes: 'any', type: files()[own]!.type }]
          : ['192', '512'].flatMap((size) =>
              ['any', 'maskable'].map((purpose) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose })),
            ),
      }
    },
    dress(page: string, bare: boolean, sign: Sign | null = null) {
      const brand = read()
      const look = `data-mode="${brand.mode}" data-dark="${brand.dark}" data-light="${brand.light}" data-choice="${brand.choice ? 'yes' : 'no'}" data-own="${stylesOf(brand.own)}"`
      const style = brandStyle(brand)
      const icon = brand.files.icon ? `/brand/icon?v=${brand.files.icon}` : brand.files.logo ? `/brand/logo?v=${brand.files.logo}` : null
      const extra = [
        style && `<style id="marke">${style}</style>`,
        brand.styled && !bare && `<link rel="stylesheet" href="/brand/style.css?v=${brand.styled}" />`,
        ...(sign
          ? Object.entries({
              type: 'website',
              site_name: brand.name,
              title: sign.title,
              description: sign.text,
              image: sign.image,
              url: sign.url,
            })
              .map(([name, value]) => `<meta property="og:${name}" content="${escape(value)}" />`)
              .concat(`<meta name="description" content="${escape(sign.text)}" />`, '<meta name="twitter:card" content="summary" />')
          : []),
      ]
        .filter(Boolean)
        .join('')
      return page
        .replace('<html lang="de">', `<html lang="de" ${look}>`)
        .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(sign?.title ?? brand.name)}</title>`)
        .replace(/<link rel="icon"[^>]*>/, (own) => (icon ? `<link rel="icon" href="${icon}" />` : own))
        .replace('</head>', () => `${extra}</head>`)
    },
  }
}
