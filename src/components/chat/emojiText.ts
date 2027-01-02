/** Shared emoji text parsing: matches keycaps, flags, ZWJ sequences and skin tone modifiers. */
export const EMOJI_SOURCE =
  /(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?)*)/gu

/** True when the text contains at least one emoji sequence. */
export function hasEmoji(text: string): boolean {
  if (!text) return false
  return new RegExp(EMOJI_SOURCE.source, 'u').test(text)
}

export interface EmojiPart {
  text: string
  emoji: boolean
}

/** Split text into plain runs and emoji runs, keeping the original order. */
export function splitEmojiParts(text: string): EmojiPart[] {
  const parts: EmojiPart[] = []
  if (!text) return parts
  const pattern = new RegExp(EMOJI_SOURCE.source, 'gu')
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index), emoji: false })
    parts.push({ text: match[0], emoji: true })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last), emoji: false })
  return parts
}
