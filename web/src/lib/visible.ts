const SIGNS =
  /\p{Extended_Pictographic}\p{Emoji_Modifier}?\ufe0f?(?:\u200d(?=\p{Extended_Pictographic}))?|[\d#*]\ufe0f\u20e3|([\p{DI}\p{Bidi_C}\p{Zl}\p{Zp}\p{Cc}])/gu

const named = (sign: string) => `⟨U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`

export const visibleLine = (text: string) => text.replace(SIGNS, (sign, hidden?: string) => (hidden === undefined ? sign : named(sign)))

export const visible = (text: string) =>
  text.replace(SIGNS, (sign, hidden?: string) => (hidden === undefined || sign === '\n' || sign === '\t' ? sign : named(sign)))
