import { Fragment, useState, type ReactNode } from 'react'

/**
 * Apple / iPhone style emoji renderer.
 *
 * Emoji are drawn with the Apple emoji image set from the emoji-datasource-apple package (served
 * from jsDelivr). The image is sized in `em`, so it scales with the surrounding text. If the image
 * fails to load (offline, blocked CDN), the component falls back to the native text emoji.
 */

const APPLE_EMOJI_CDN = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/'

/** Matches one emoji sequence: base pictograph plus optional variation selector / ZWJ / skin tone. */
const EMOJI_PATTERN =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*|\p{Regional_Indicator}{2})/gu

/** File name for an emoji: lowercase code points joined by hyphens (e.g. `1f525.png`). */
function appleEmojiFile(emoji: string): string {
  const parts: string[] = []
  for (const char of emoji) {
    const code = char.codePointAt(0)
    if (code === undefined) continue
    parts.push(code.toString(16))
  }
  return parts.join('-')
}

export function AppleEmoji({
  emoji,
  className = '',
}: {
  emoji: string
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className={`inline-block leading-none ${className}`} aria-label={emoji}>
        {emoji}
      </span>
    )
  }
  return (
    <img
      src={`${APPLE_EMOJI_CDN}${appleEmojiFile(emoji)}.png`}
      alt={emoji}
      draggable={false}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`inline-block h-[1.25em] w-[1.25em] max-w-none shrink-0 select-none object-contain align-[-0.22em] ${className}`}
    />
  )
}

/**
 * Renders plain text with any emoji replaced by AppleEmoji images. Non-emoji text stays native
 * text, so wrapping, copy and selection still work as expected.
 */
export function EmojiText({ text }: { text: string }) {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let key = 0
  const pattern = new RegExp(EMOJI_PATTERN.source, 'gu')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    nodes.push(<AppleEmoji key={`e-${key++}`} emoji={match[0]} />)
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  if (nodes.length === 0) return null
  return <Fragment>{nodes}</Fragment>
}
