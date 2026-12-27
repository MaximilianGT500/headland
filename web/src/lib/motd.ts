export interface MotdPart {
  text: string
  color: string
  bold: boolean
  italic: boolean
  underlined: boolean
  struck: boolean
}

const PLAIN = { color: '7', bold: false, italic: false, underlined: false, struck: false }

export function motdLines(text: string): MotdPart[][] {
  let style = { ...PLAIN }
  return text
    .split('\n')
    .slice(0, 2)
    .map((line) => {
      const parts: MotdPart[] = []
      for (const [index, piece] of line.split('§').entries()) {
        let rest = piece
        if (index > 0) {
          const code = piece[0]?.toLowerCase() ?? ''
          rest = piece.slice(1)
          if (/[\da-f]/.test(code)) style = { ...PLAIN, color: code }
          else if (code === 'l') style = { ...style, bold: true }
          else if (code === 'o') style = { ...style, italic: true }
          else if (code === 'n') style = { ...style, underlined: true }
          else if (code === 'm') style = { ...style, struck: true }
          else if (code === 'r') style = { ...PLAIN }
        }
        if (rest) parts.push({ text: rest, ...style })
      }
      return parts
    })
}
