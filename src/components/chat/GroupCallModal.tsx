import { useEffect } from 'react'
import { ChevronDownIcon, CloseIcon, MicIcon } from '@/components/icons'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import type { CallParticipant, CallStatus } from '@/hooks/useGroupCall'
import { useT, type TKey } from '@/lib/i18n'
import type { ChatGroup } from '@/services/groups'

interface GroupCallModalProps {
  selfId: string
  members: ChatGroup['members']
  participants: CallParticipant[]
  activeSpeakerId: string | null
  joined: boolean
  status: CallStatus
  localMuted: boolean
  error: TKey | null
  onToggleMute: () => void
  onLeave: () => void
  onJoin: () => void
  onClearError: () => void
  onMinimize: () => void
}

/**
 * Full group call view. Shows participants and who is speaking, the mute toggle, leave call and
 * a minimize action that closes the modal while the call keeps running in the background.
 */
export function GroupCallModal({
  selfId,
  members,
  participants,
  activeSpeakerId,
  joined,
  status,
  localMuted,
  error,
  onToggleMute,
  onLeave,
  onJoin,
  onClearError,
  onMinimize,
}: GroupCallModalProps) {
  const t = useT()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onMinimize()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onMinimize])

  const activeSpeaker = activeSpeakerId
    ? participants.find((participant) => participant.userId === activeSpeakerId)
    : null

  const statusText = joined
    ? activeSpeaker
      ? `${t('chat.groups.callSpeaking')}: ${
          activeSpeaker.userId === selfId ? t('chat.groups.you') : activeSpeaker.name
        }`
      : t('chat.groups.callJoined', { n: participants.length })
    : status === 'connecting'
      ? t('chat.groups.callConnecting')
      : participants.length > 0
        ? t('chat.groups.callJoined', { n: participants.length })
        : t('chat.groups.callEmpty')

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm"
      onClick={onMinimize}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('chat.groups.callTitle')}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[calc(100dvh-1.5rem)] w-[min(24rem,calc(100vw-1.5rem))] min-w-0 flex-col overflow-hidden rounded-3xl border border-line bg-raised text-fg shadow-[0_28px_70px_-24px_rgba(0,0,0,0.8)]"
      >
        <div className="flex min-w-0 items-center gap-2 border-b border-line px-4 py-3">
          <span
            aria-hidden="true"
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-2xl border ${
              joined ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-400' : 'border-line/70 bg-fg/[0.03] text-dim'
            }`}
          >
            <MicIcon size={15} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-fg">{t('chat.groups.callTitle')}</span>
            <span className="mt-0.5 block truncate text-[11px] text-dim" role="status" aria-live="polite">
              {statusText}
            </span>
          </span>
          <button
            type="button"
            onClick={onMinimize}
            aria-label={t('chat.groups.callMinimize')}
            title={t('chat.groups.callMinimize')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          {participants.length === 0 ? (
            <p className="py-6 text-center text-xs text-dim">{t('chat.groups.callEmpty')}</p>
          ) : (
            <ul className="flex min-w-0 flex-col gap-1.5">
              {participants.map((participant) => {
                const member = members.find((item) => item.userId === participant.userId)
                const speaking = activeSpeakerId === participant.userId
                const name =
                  participant.userId === selfId ? t('chat.groups.you') : participant.name
                return (
                  <li
                    key={participant.userId}
                    className={`flex min-w-0 items-center gap-2.5 rounded-2xl border px-2.5 py-2 ${
                      speaking ? 'border-accent/50 bg-accent/[0.08]' : 'border-line/60 bg-fg/[0.02]'
                    }`}
                  >
                    <span
                      className={`relative shrink-0 rounded-full ring-2 ${
                        speaking ? 'ring-accent' : 'ring-transparent'
                      }`}
                    >
                      <ProfileAvatar
                        name={participant.name}
                        avatarUrl={member?.avatarUrl ?? null}
                        className="h-9 w-9 rounded-full text-xs"
                        iconSize={14}
                      />
                      {participant.muted && (
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-raised bg-red-400"
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-fg">{name}</span>
                      <span
                        className={`mt-0.5 block truncate text-[10px] ${
                          speaking ? 'text-accent' : 'text-dim'
                        }`}
                      >
                        {speaking
                          ? t('chat.groups.callSpeaking')
                          : participant.muted
                            ? t('chat.groups.callMute')
                            : ''}
                      </span>
                    </span>
                    {speaking && (
                      <span aria-hidden="true" className="flex shrink-0 items-end gap-0.5 pb-0.5">
                        {[0, 1, 2].map((dot) => (
                          <span
                            key={dot}
                            className="h-1 w-1 rounded-full bg-accent animate-dot motion-reduce:animate-none"
                            style={{ animationDelay: `${dot * 160}ms` }}
                          />
                        ))}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mx-4 mb-2 flex min-w-0 items-start gap-2 rounded-xl border border-red-400/35 bg-red-500/[0.08] px-2.5 py-1.5 text-[10px] leading-relaxed text-red-400"
          >
            <span className="min-w-0 flex-1 break-words">{t(error)}</span>
            <button
              type="button"
              onClick={onClearError}
              aria-label={t('action.close')}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full hover:bg-fg/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              <CloseIcon size={12} />
            </button>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-2 border-t border-line px-4 py-3">
          {joined ? (
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                aria-pressed={localMuted}
                className={`inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                  localMuted
                    ? 'border-red-400/40 bg-red-500/[0.1] text-red-400'
                    : 'border-line/70 bg-fg/[0.03] text-fg hover:bg-fg/[0.07]'
                }`}
              >
                <MicIcon size={15} />
                <span className="truncate">
                  {localMuted ? t('chat.groups.callUnmute') : t('chat.groups.callMute')}
                </span>
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-full border border-red-400/40 bg-red-500/[0.08] px-3 text-[11px] font-semibold text-red-400 transition-colors hover:bg-red-500/[0.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <span className="truncate">{t('chat.groups.callLeave')}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={status === 'connecting'}
              onClick={onJoin}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              <MicIcon size={14} />
              {status === 'connecting' ? t('chat.groups.callConnecting') : t('chat.groups.callJoin')}
            </button>
          )}
          <button
            type="button"
            onClick={onMinimize}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <ChevronDownIcon size={14} />
            {t('chat.groups.callMinimize')}
          </button>
          <p className="text-center text-[10px] leading-relaxed text-dim">
            {t('chat.groups.callMinimizedHint')}
          </p>
        </div>
      </div>
    </div>
  )
}
