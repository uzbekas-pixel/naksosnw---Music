import { useMemo } from 'react'
import { NoteIcon } from '@/components/icons'
import { ChatIcon, HeadphonesIcon, SparkleIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'

type StickerIcon = typeof ChatIcon

const VARIANTS: readonly { className: string; Icon: StickerIcon }[] = [
  { className: 'chat-sticker--wave', Icon: ChatIcon },
  { className: 'chat-sticker--bob', Icon: NoteIcon },
  { className: 'chat-sticker--sway', Icon: HeadphonesIcon },
  { className: 'chat-sticker--pop', Icon: SparkleIcon },
]

function hashSeed(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Empty-conversation greeting sticker. The variant and motion are derived from the account and
 * partner ids, so different chats show different poses without changing on every render.
 */
export function ChatWelcomeSticker({ seed }: { seed: string }) {
  const t = useT()
  const variant = useMemo(() => VARIANTS[hashSeed(seed || 'chat') % VARIANTS.length] ?? VARIANTS[0], [seed])
  const Icon = variant.Icon
  return (
    <div className="chat-welcome flex h-full min-h-0 w-full min-w-0 flex-col items-center justify-center gap-2.5 px-4 py-6 text-center">
      <div
        role="img"
        aria-label={t('chat.stickerLabel')}
        className={`chat-sticker ${variant.className}`}
      >
        <span aria-hidden="true" className="chat-sticker-halo" />
        <span className="chat-sticker-body">
          <Icon size={30} />
        </span>
        <span aria-hidden="true" className="chat-sticker-spark chat-sticker-spark-a" />
        <span aria-hidden="true" className="chat-sticker-spark chat-sticker-spark-b" />
      </div>
      <p className="max-w-[16rem] min-w-0 break-words text-sm font-medium leading-relaxed text-fg">
        {t('chat.emptyThread')}
      </p>
    </div>
  )
}
