import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { format } from 'prettier'
import { seededStyle, THEME_IDS, THEMES, type ThemeInfo } from '../shared/look.ts'

const root = join(import.meta.dirname, '..')
const STYLES = /const STYLES = \{[\s\S]*?\n {2}\}/

export const themeSheet = () => format(`@layer base {\n${seededStyle()}\n}\n`, { parser: 'css', singleQuote: true, printWidth: 140 })

export function withStyles(script: string): string {
  const rows = THEME_IDS.flatMap((id) => {
    const { style }: ThemeInfo = THEMES[id]
    return style ? [`    ${id}: '${style.form}:${style.face}:${style.scene}',`] : []
  })
  return script.replace(STYLES, `const STYLES = {\n${rows.join('\n')}\n  }`)
}

export const SHEET = join(root, 'web/src/themes.css')
export const LOADER = join(root, 'web/public/theme.js')

if (import.meta.main) {
  await writeFile(SHEET, await themeSheet())
  await writeFile(LOADER, withStyles(await readFile(LOADER, 'utf8')))
}
