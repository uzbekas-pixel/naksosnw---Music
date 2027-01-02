import { Fragment, memo, type ReactNode } from 'react'
import { AppleEmoji, EmojiText } from '@/components/chat/AppleEmoji'
import { splitEmojiParts } from '@/components/chat/emojiText'
import { SharedLinkCard } from '@/components/chat/SharedLinkCard'
import { parseSharedLink } from '@/components/chat/sharedLink'

/** Inline tokens: `code spans` and http(s) links. */
const INLINE_PATTERN = /(`[^`\n]+`|https?:\/\/[^\s<>"']+)/g

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?)\]}]+$/, '')
}

function safeHttpUrl(raw: string): string | null {
  try {
    const url = new URL(cleanUrl(raw))
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Wrap every case-insensitive match of `query` in a highlight mark. */
function highlightPlain(text: string, query: string, keyPrefix: string): ReactNode[] {
  const term = query.trim()
  if (!term) return [text]
  const lower = text.toLowerCase()
  const needle = term.toLowerCase()
  const out: ReactNode[] = []
  let from = 0
  let index = lower.indexOf(needle, from)
  let n = 0
  while (index !== -1) {
    if (index > from) out.push(text.slice(from, index))
    out.push(
      <mark
        key={`${keyPrefix}-h-${n++}`}
        className="rounded bg-accent/40 px-0.5 text-fg"
      >
        {text.slice(index, index + term.length)}
      </mark>,
    )
    from = index + term.length
    index = lower.indexOf(needle, from)
  }
  if (from < text.length) out.push(text.slice(from))
  return out
}

/** Render plain text with both search highlights and Apple-style emoji images. */
function withHighlight(text: string, query: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  let n = 0
  for (const part of splitEmojiParts(text)) {
    if (part.emoji) out.push(<AppleEmoji key={`${keyPrefix}-e-${n++}`} emoji={part.text} />)
    else out.push(...highlightPlain(part.text, query, `${keyPrefix}-t-${n++}`))
  }
  return out
}

function renderInline(line: string, query: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  let n = 0
  const pattern = new RegExp(INLINE_PATTERN.source, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > last) {
      nodes.push(...withHighlight(line.slice(last, match.index), query, `${keyPrefix}-t-${n++}`))
    }
    const token = match[0]
    if (token.startsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${n++}`}
          className="rounded bg-fg/[0.08] px-1 py-0.5 font-mono text-[0.85em] break-all text-fg"
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else {
      const href = safeHttpUrl(token)
      const trailing = token.length - cleanUrl(token).length
      const visible = trailing > 0 ? token.slice(0, token.length - trailing) : token
      const tail = trailing > 0 ? token.slice(token.length - trailing) : ''
      if (href) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${n++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="break-all text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent"
          >
            {visible}
          </a>,
        )
      } else {
        nodes.push(...withHighlight(token, query, `${keyPrefix}-u-${n++}`))
      }
      if (tail) nodes.push(...withHighlight(tail, query, `${keyPrefix}-p-${n++}`))
    }
    last = match.index + token.length
  }
  if (last < line.length) nodes.push(...withHighlight(line.slice(last), query, `${keyPrefix}-e-${n++}`))
  return nodes
}

/**
 * Formats chat message text: clickable links, inline `code`, multi-line text and simple
 * bullet / numbered list lines. Every line wraps with `overflow-wrap: anywhere`, so long words
 * and URLs never overflow narrow phones. `highlight` marks search matches inside plain text.
 */
export const MessageText = memo(function MessageText({
  text,
  highlight = '',
}: {
  text: string
  highlight?: string
}) {
  if (!highlight && parseSharedLink(text)) {
    return <SharedLinkCard url={text.trim()} />
  }
  const lines = text.split('\n')
  return (
    <span className="block min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
      {lines.map((line, index) => {
        const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)
        const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
        const key = `l-${index}`
        if (!line) return <Fragment key={key}>{'\n'}</Fragment>
        if (bullet || numbered) {
          return (
            <span key={key} className="flex min-w-0 items-start gap-1.5">
              <span aria-hidden="true" className="shrink-0 select-none text-dim">
                {bullet ? '•' : `${numbered?.[1]}.`}
              </span>
              <span className="min-w-0 flex-1">
                {renderInline((bullet ? bullet[1] : numbered?.[2]) ?? '', highlight, key)}
                {index < lines.length - 1 ? '\n' : ''}
              </span>
            </span>
          )
        }
        return (
          <Fragment key={key}>
            {renderInline(line, highlight, key)}
            {index < lines.length - 1 ? '\n' : ''}
          </Fragment>
        )
      })}
    </span>
  )
})

/** Formatting for short previews (reply quotes, pinned bar) with Apple emoji only. */
export const PreviewText = memo(function PreviewText({ text }: { text: string }) {
  return <EmojiText text={text} />
})
