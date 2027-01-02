import { useEffect, useMemo, useRef, useState } from 'react'
import { CloseIcon, MicIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { ArrowUpRightIcon, ImageIcon, LinkIcon } from '@/components/icons-extra'
import { VoiceWaveform } from '@/components/chat/VoiceWaveform'
import { ActiveBadgeMark } from '@/components/premium/PremiumBadge'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import type { ChatPartner } from '@/lib/chatPartners'
import { formatTime } from '@/lib/format'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useT } from '@/lib/i18n'
import type { ChatMessage } from '@/store/chat'

type InfoTab = 'images' | 'links' | 'voice'

const TABS: readonly InfoTab[] = ['images', 'links', 'voice']

const URL_PATTERN = /https?:\/\/[^\s<>"']+/g

/** Removes trailing sentence punctuation so links stay clickable as written. */
function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?)\]}]+$/, '')
}

/** Accepts only http(s) links, so a shared message can never inject another scheme. */
function safeHttpUrl(raw: string): string | null {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Short readable domain for a link row, with the full URL as fallback. */
function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * Partner info drawer: a bottom sheet on phones and a centered modal on desktop. A compact header
 * shows identity, then a light tab strip splits the history into Photos, Links and Voice messages.
 * Images open in an in-modal preview, links open in a new tab with `noopener`, and voice notes
 * reuse the chat's single audio playback.
 */
export function PartnerInfoModal({
  partner,
  messages,
  voiceId,
  voiceTime,
  voiceDur,
  onToggleVoice,
  onSeekVoice,
  onClose,
}: {
  partner: ChatPartner
  messages: ChatMessage[]
  voiceId: string | null
  voiceTime: number
  voiceDur: number
  onToggleVoice: (msg: ChatMessage) => void
  onSeekVoice?: (msg: ChatMessage, ratio: number) => void
  onClose: () => void
}) {
  const t = useT()
  const [tab, setTab] = useState<InfoTab>('images')
  const [preview, setPreview] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const images = useMemo(
    () => messages.filter((m) => m.kind === 'image' && typeof m.image === 'string'),
    [messages],
  )

  const links = useMemo(() => {
    const out: { key: string; url: string }[] = []
    for (const msg of messages) {
      const raw = msg.text ?? ''
      for (const match of raw.match(URL_PATTERN) ?? []) {
        const url = safeHttpUrl(cleanUrl(match))
        if (url && !out.some((item) => item.url === url)) out.push({ key: `${msg.id}-${out.length}`, url })
      }
    }
    return out
  }, [messages])

  const voices = useMemo(
    () => messages.filter((m) => m.kind === 'voice' && Boolean(m.voice)),
    [messages],
  )

  const counts: Record<InfoTab, number> = {
    images: images.length,
    links: links.length,
    voice: voices.length,
  }

  const emptyKey =
    tab === 'images' ? 'chat.info.emptyImages' : tab === 'links' ? 'chat.info.emptyLinks' : 'chat.info.emptyVoice'

  return (
    <div
      ref={dialogRef}
      className={`chat-info-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4 ${
        closing ? 'pointer-events-none' : ''
      }`}
      data-closing={closing ? 'true' : undefined}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('chat.info.close')}
        onClick={requestClose}
        className="absolute inset-0 bg-black/65 backdrop-blur-sm focus-visible:outline-none"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('chat.partnerInfo', { name: partner.name })}
        className="chat-info-panel relative flex max-h-[85dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-3xl border border-line bg-raised shadow-2xl sm:max-w-md sm:rounded-3xl"
      >
        {/* Compact header: avatar, name with borderless badge, handle and plan tag, close. */}
        <div className="flex min-w-0 shrink-0 items-center gap-2.5 px-4 py-3.5">
          <ProfileAvatar
            name={partner.name}
            avatarUrl={partner.avatarUrl}
            className="h-10 w-10 shrink-0 rounded-full text-sm ring-1 ring-line"
            iconSize={16}
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-sm font-semibold text-fg">{partner.name}</span>
              {partner.premium && partner.badge && <ActiveBadgeMark badge={partner.badge} />}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-dim">
              <span className="min-w-0 truncate font-mono">
                <span className="sr-only">{t('chat.info.handle')}: </span>@{partner.handle}
              </span>
              {partner.premium && (
                <>
                  <span aria-hidden="true" className="text-dim/50">
                    ·
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-accent">
                    <span aria-hidden="true" className="h-1 w-1 rounded-full bg-accent" />
                    <span className="sr-only">{t('chat.info.status')}: </span>
                    {t('chat.premiumTag')}
                  </span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={closing}
            aria-label={t('chat.info.close')}
            title={t('chat.info.close')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Light tab strip with counts and a thin accent underline for the active tab. */}
        <div
          role="tablist"
          aria-label={t('chat.partnerInfo', { name: partner.name })}
          className="flex min-w-0 shrink-0 items-stretch gap-1 border-b border-line px-3"
        >
          {TABS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              onClick={() => setTab(item)}
              className={`relative flex h-10 min-w-0 flex-1 items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors motion-reduce:transition-none focus-visible:rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                tab === item ? 'text-fg' : 'text-dim hover:text-fg'
              }`}
            >
              <span className="min-w-0 truncate">{t(`chat.info.tab.${item}` as const)}</span>
              <span className={`tnum shrink-0 text-[10px] ${tab === item ? 'text-accent' : 'opacity-60'}`}>
                {counts[item]}
              </span>
              {tab === item && (
                <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />
              )}
            </button>
          ))}
        </div>

        <div role="tabpanel" className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3">
          {counts[tab] === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-12 text-center">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-fg/[0.04] text-dim/70">
                {tab === 'images' ? (
                  <ImageIcon size={18} />
                ) : tab === 'links' ? (
                  <LinkIcon size={18} />
                ) : (
                  <MicIcon size={18} />
                )}
              </span>
              <p className="max-w-[16rem] text-sm text-dim">{t(emptyKey)}</p>
            </div>
          ) : tab === 'images' ? (
            <div className="grid grid-cols-3 gap-2">
              {images.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => msg.image && setPreview(msg.image)}
                  aria-label={t('chat.info.previewImage')}
                  className="min-w-0 overflow-hidden rounded-lg bg-fg/[0.04] transition-transform duration-100 active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  <img
                    src={msg.image}
                    alt={t('chat.imageMessage')}
                    loading="lazy"
                    decoding="async"
                    className="aspect-square w-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : tab === 'links' ? (
            <ul className="min-w-0 divide-y divide-line">
              {links.map((item) => (
                <li key={item.key} className="min-w-0">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${t('chat.info.openLink')}: ${item.url}`}
                    title={item.url}
                    className="group flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2.5 transition-colors hover:bg-fg/[0.05] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg/[0.05] text-dim transition-colors group-hover:text-accent">
                      <LinkIcon size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{domainOf(item.url)}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-dim">{item.url}</span>
                    </span>
                    <ArrowUpRightIcon size={14} className="shrink-0 text-dim/60 transition-colors group-hover:text-accent" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="min-w-0 space-y-1">
              {voices.map((msg) => {
                const playing = voiceId === msg.id
                const elapsed = playing ? voiceTime : 0
                const total = playing && voiceDur > 0 ? voiceDur : (msg.voice?.duration ?? 0)
                const pct = total > 0 ? Math.min(100, Math.max(0, (elapsed / total) * 100)) : 0
                return (
                  <li key={msg.id} className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2">
                      <button
                        type="button"
                        onClick={() => onToggleVoice(msg)}
                        aria-label={playing ? t('chat.pauseVoice') : t('chat.playVoice')}
                        title={playing ? t('chat.pauseVoice') : t('chat.playVoice')}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                      >
                        {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <VoiceWaveform
                          pct={pct}
                          peaks={msg.voice?.peaks}
                          seed={msg.id}
                          onScrub={onSeekVoice ? (ratio) => onSeekVoice(msg, ratio) : undefined}
                          label={t('chat.voiceMessage')}
                          className="h-5"
                        />
                      </div>
                      <span className="tnum shrink-0 text-[11px] text-dim">
                        {playing ? `${formatTime(elapsed)} / ${formatTime(total)}` : formatTime(msg.voice?.duration ?? 0)}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {preview && (
          <button
            type="button"
            onClick={() => setPreview(null)}
            aria-label={t('chat.info.close')}
            className="absolute inset-0 z-10 grid place-items-center bg-black/85 p-4 focus-visible:outline-none"
          >
            <img
              src={preview}
              alt={t('chat.info.previewImage')}
              decoding="async"
              className="max-h-full max-w-full rounded-xl object-contain"
            />
          </button>
        )}
      </div>
    </div>
  )
}
