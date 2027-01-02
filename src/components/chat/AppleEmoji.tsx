import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { splitEmojiParts } from '@/components/chat/emojiText'

/**
 * Apple / iPhone style emoji renderer.
 *
 * Emoji are drawn with the Apple emoji image set from the emoji-datasource-apple package. Images
 * are loaded from jsDelivr with unpkg as a second CDN, so every platform (Windows, Android, Linux,
 * iOS, macOS) shows the same glossy Apple artwork. Each emoji tries a small set of deterministic
 * file names (exact code points, without VS16, with VS16) before falling back to the native text
 * glyph, so a missing file, an offline device or a blocked CDN never shows a broken image or a
 * blank box. Images are sized in `em`, so they scale with the surrounding text.
 */

const APPLE_EMOJI_BASES = [
  'https://cdn.jsdelivr.net/npm/emoji-datasource-apple/img/apple/64/',
  'https://unpkg.com/emoji-datasource-apple/img/apple/64/',
] as const

function codePoints(emoji: string): string[] {
  const parts: string[] = []
  for (const char of emoji) {
    const code = char.codePointAt(0)
    if (code === undefined) continue
    parts.push(code.toString(16))
  }
  return parts
}

/** Deterministic CDN URLs for an emoji, most likely file name first. */
function candidateUrls(emoji: string): string[] {
  const codes = codePoints(emoji)
  if (codes.length === 0) return []
  const files: string[] = []
  const add = (file: string) => {
    if (file && !files.includes(file)) files.push(file)
  }
  add(codes.join('-'))
  const stripped = codes.filter((code) => code !== 'fe0f')
  if (stripped.length > 0) add(stripped.join('-'))
  if (codes.length === 1 && codes[0] !== 'fe0f') add(`${codes[0]}-fe0f`)
  const urls: string[] = []
  for (const base of APPLE_EMOJI_BASES) {
    for (const file of files) urls.push(`${base}${file}.png`)
  }
  return urls
}

export function AppleEmoji({
  emoji,
  className = '',
}: {
  emoji: string
  className?: string
}) {
  const urls = useMemo(() => candidateUrls(emoji), [emoji])
  // Store the emoji that failed and the next URL index. A new emoji starts at 0 without an effect.
  const [failed, setFailed] = useState<{ emoji: string; attempt: number }>({ emoji, attempt: 0 })
  const attempt = failed.emoji === emoji ? failed.attempt : 0
  const src = urls[attempt]
  if (!src) {
    return (
      <span
        role="img"
        aria-label={emoji}
        data-apple-emoji="native"
        className={`inline-block leading-none ${className}`}
      >
        {emoji}
      </span>
    )
  }
  return (
    <img
      key={src}
      src={src}
      alt={emoji}
      draggable={false}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      data-apple-emoji="image"
      onError={() => setFailed({ emoji, attempt: attempt + 1 })}
      className={`apple-emoji inline-block h-[1.25em] w-[1.25em] max-w-none shrink-0 select-none object-contain align-[-0.22em] ${className}`}
    />
  )
}

/**
 * Renders plain text with any emoji replaced by AppleEmoji images. Non-emoji text stays native
 * text, so wrapping, copy and selection still work as expected.
 */
export function EmojiText({ text }: { text: string }) {
  const parts = splitEmojiParts(text)
  if (parts.length === 0) return null
  const nodes: ReactNode[] = parts.map((part, index) =>
    part.emoji ? <AppleEmoji key={`e-${index}`} emoji={part.text} /> : <Fragment key={`t-${index}`}>{part.text}</Fragment>,
  )
  return <Fragment>{nodes}</Fragment>
}
