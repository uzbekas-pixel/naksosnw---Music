import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CloseIcon, SearchIcon, TrashIcon } from '@/components/icons'
import { CheckIcon, PlusIcon, ResetIcon, UserIcon } from '@/components/icons-extra'
import { ConfirmDialog } from '@/components/chat/ConfirmDialog'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useT, type TKey } from '@/lib/i18n'
import { profileToChatPartner, type ChatPartner } from '@/lib/chatPartners'
import { supabase } from '@/lib/supabase'
import { CHAT_PRESENCE_TTL_MS, fetchPresence } from '@/services/chat'
import {
  acceptFriendRequest,
  fetchFriendsSnapshot,
  removeFriendship,
  searchFriendCandidates,
  sendFriendRequest,
  type FriendshipEntry,
  type FriendsSnapshot,
} from '@/services/friends'
import { addGroupMember, fetchMyGroups, type ChatGroup } from '@/services/groups'
import { useChat } from '@/store/chat'
import type { UserProfile } from '@/services/profiles'

interface FriendsPanelProps {
  selfId: string
  onOpenDirect: (partner: ChatPartner) => void
  onFriendsLoaded?: (count: number) => void
}

function entryPartner(entry: FriendshipEntry): ChatPartner {
  if (entry.profile) return profileToChatPartner(entry.profile)
  return {
    id: entry.userId,
    name: 'Listener',
    handle: '',
    avatarUrl: null,
    premium: false,
    badge: null,
  }
}

function profileName(profile: UserProfile): string {
  return profile.displayName?.trim() || profile.username?.trim() || 'Listener'
}

/** Friends tab: search/add by @username or user ID, requests, confirmed friends and quick actions. */
export function FriendsPanel({ selfId, onOpenDirect, onFriendsLoaded }: FriendsPanelProps) {
  const t = useT()
  const [snapshot, setSnapshot] = useState<FriendsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<TKey | null>(null)
  const [notice, setNotice] = useState<{ key: TKey; params?: Record<string, string> } | null>(null)
  const [error, setError] = useState<TKey | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<UserProfile[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<FriendshipEntry | null>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  const [removeError, setRemoveError] = useState<TKey | null>(null)
  const [manageGroups, setManageGroups] = useState<ChatGroup[]>([])
  const [groupPickerFor, setGroupPickerFor] = useState<string | null>(null)
  const [presence, setPresence] = useState(useChat.getState().presence)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const aliveRef = useRef(true)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    if (!selfId) return
    try {
      const next = await fetchFriendsSnapshot(selfId)
      if (!aliveRef.current) return
      setSnapshot(next)
      onFriendsLoaded?.(next.friends.length)
      setLoadError(null)
      const ids = next.friends.map((entry) => entry.userId)
      if (ids.length > 0) {
        void fetchPresence(ids)
          .then((map) => {
            if (aliveRef.current) setPresence({ ...useChat.getState().presence, ...map })
          })
          .catch(() => undefined)
      }
    } catch {
      if (aliveRef.current) setLoadError('chat.friends.loadFailed')
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [selfId, onFriendsLoaded])

  const loadGroups = useCallback(async () => {
    if (!selfId) return
    try {
      const groups = await fetchMyGroups(selfId)
      if (!aliveRef.current) return
      setManageGroups(groups.filter((group) => group.members.some((m) => m.userId === selfId && (m.role === 'owner' || m.role === 'admin'))))
    } catch {
      // Group picker is optional; errors here must not block the friends list.
    }
  }, [selfId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
      void loadGroups()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load, loadGroups])

  // Live refresh on friendship changes + periodic presence ticks.
  useEffect(() => {
    const client = supabase
    if (!client || !selfId) return
    const channel = client
      .channel(`friends-panel:${selfId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => {
        void load()
      })
      .subscribe()
    const timer = window.setInterval(() => {
      if (aliveRef.current) setNowTick(Date.now())
      const ids = snapshot?.friends.map((entry) => entry.userId) ?? []
      if (ids.length > 0) {
        void fetchPresence(ids)
          .then((map) => {
            if (aliveRef.current) setPresence({ ...useChat.getState().presence, ...map })
          })
          .catch(() => undefined)
      }
    }, 20_000)
    return () => {
      window.clearInterval(timer)
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [load, selfId, snapshot?.friends])

  const relationByUserId = useMemo(() => {
    const map = new Map<string, 'friend' | 'outgoing' | 'incoming'>()
    for (const entry of snapshot?.friends ?? []) map.set(entry.userId, 'friend')
    for (const entry of snapshot?.outgoing ?? []) map.set(entry.userId, 'outgoing')
    for (const entry of snapshot?.incoming ?? []) map.set(entry.userId, 'incoming')
    return map
  }, [snapshot])

  const runSearch = async (event?: FormEvent) => {
    event?.preventDefault()
    const q = query.trim()
    if (!q) {
      setResults(null)
      return
    }
    setSearching(true)
    setError(null)
    try {
      const found = await searchFriendCandidates(q, selfId)
      if (aliveRef.current) setResults(found)
    } catch {
      if (aliveRef.current) setError('chat.friends.searchFailed')
    } finally {
      if (aliveRef.current) setSearching(false)
    }
  }

  const addFriend = async (profile: UserProfile) => {
    if (busyId) return
    setBusyId(profile.id)
    setError(null)
    setNotice(null)
    try {
      await sendFriendRequest(selfId, profile.id)
      setNotice({ key: 'chat.friends.requestSent' })
      setQuery('')
      setResults(null)
      await load()
    } catch (err) {
      setError((err as Error | null)?.message === 'already_requested' ? 'chat.friends.alreadyRequested' : 'chat.friends.requestFailed')
      await load()
    } finally {
      if (aliveRef.current) setBusyId(null)
    }
  }

  const respond = async (entry: FriendshipEntry, accept: boolean) => {
    if (busyId) return
    setBusyId(entry.id)
    setError(null)
    setNotice(null)
    try {
      if (accept) await acceptFriendRequest(selfId, entry.id)
      else await removeFriendship(selfId, entry.id)
      await load()
    } catch {
      setError('chat.friends.requestActionFailed')
      await load()
    } finally {
      if (aliveRef.current) setBusyId(null)
    }
  }

  const cancelOutgoing = async (entry: FriendshipEntry) => {
    if (busyId) return
    setBusyId(entry.id)
    setError(null)
    setNotice(null)
    try {
      await removeFriendship(selfId, entry.id)
      await load()
    } catch {
      setError('chat.friends.requestActionFailed')
      await load()
    } finally {
      if (aliveRef.current) setBusyId(null)
    }
  }

  const confirmRemoveFriend = async () => {
    if (!confirmRemove || removeBusy) return
    setRemoveBusy(true)
    setRemoveError(null)
    try {
      await removeFriendship(selfId, confirmRemove.id)
      if (!aliveRef.current) return
      setConfirmRemove(null)
      await load()
    } catch {
      if (aliveRef.current) setRemoveError('chat.friends.removeFailed')
      await load()
    } finally {
      if (aliveRef.current) setRemoveBusy(false)
    }
  }

  const addFriendToGroup = async (group: ChatGroup, friend: FriendshipEntry) => {
    if (busyId) return
    setBusyId(`${group.id}:${friend.userId}`)
    setError(null)
    setNotice(null)
    const name = entryPartner(friend).name
    try {
      await addGroupMember(group.id, friend.userId)
      if (aliveRef.current) {
        setManageGroups((prev) =>
          prev.map((item) =>
            item.id === group.id && !item.members.some((m) => m.userId === friend.userId)
              ? {
                  ...item,
                  members: [
                    ...item.members,
                    {
                      userId: friend.userId,
                      role: 'member' as const,
                      muted: false,
                      joinedAt: Date.now(),
                      name,
                      handle: friend.profile?.username ?? null,
                      avatarUrl: friend.profile?.avatarUrl ?? null,
                    },
                  ],
                }
              : item,
          ),
        )
        setNotice({ key: 'chat.friends.addedToGroup', params: { name, group: group.name } })
        setGroupPickerFor(null)
      }
    } catch {
      if (aliveRef.current) setError('chat.friends.addToGroupFailed')
      void loadGroups()
    } finally {
      if (aliveRef.current) setBusyId(null)
    }
  }

  const renderRequest = (entry: FriendshipEntry, incoming: boolean) => {
    const partner = entryPartner(entry)
    const busy = busyId === entry.id
    return (
      <li key={entry.id} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line/50 bg-fg/[0.02] p-2.5">
        <ProfileAvatar name={partner.name} avatarUrl={partner.avatarUrl} className="h-10 w-10 shrink-0 rounded-full text-xs ring-1 ring-line" iconSize={15} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{partner.name}</span>
          {partner.handle && <span className="mt-0.5 block truncate font-mono text-[11px] text-dim">@{partner.handle}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {incoming ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void respond(entry, true)}
                aria-label={t('chat.friends.accept')}
                title={t('chat.friends.accept')}
                className="grid min-h-11 min-w-11 place-items-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9 sm:min-w-9"
              >
                <CheckIcon size={15} />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void respond(entry, false)}
                aria-label={t('chat.friends.decline')}
                title={t('chat.friends.decline')}
                className="grid min-h-11 min-w-11 place-items-center rounded-full border border-line/70 text-dim transition-colors hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9 sm:min-w-9"
              >
                <CloseIcon size={15} />
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void cancelOutgoing(entry)}
              aria-label={t('chat.friends.cancel')}
              title={t('chat.friends.cancel')}
              className="min-h-11 rounded-full border border-line/70 px-2.5 text-[10px] font-medium text-dim transition-colors hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-8"
            >
              {t('chat.friends.cancel')}
            </button>
          )}
        </span>
      </li>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/50 px-3.5 py-2.5">
        <span className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
          {t('chat.tab.friends')}
        </span>
        {snapshot && snapshot.friends.length > 0 && (
          <span className="tnum inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-line/60 bg-fg/[0.03] px-1.5 font-mono text-[10px] leading-none text-dim">
            {snapshot.friends.length}
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 pb-4 pt-2.5">
        <form onSubmit={(event) => void runSearch(event)} className="flex min-w-0 items-center gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">{t('chat.friends.searchPlaceholder')}</span>
            <span className="relative block min-w-0">
              <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('chat.friends.searchPlaceholder')}
                maxLength={80}
                className="h-10 w-full min-w-0 rounded-xl border border-line/60 bg-fg/[0.025] pl-9 pr-2.5 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none sm:h-9 sm:text-xs"
              />
            </span>
          </label>
          <button
            type="submit"
            disabled={searching || query.trim().length === 0}
            aria-label={searching ? t('common.loading') : t('chat.friends.search')}
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 px-3 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/20 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9"
          >
            {searching ? t('common.loading') : t('chat.friends.search')}
          </button>
        </form>

        {(notice || error) && (
          <div
            role={error ? 'alert' : 'status'}
            className={`mt-2 min-w-0 break-words rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
              error
                ? 'border-red-400/35 bg-red-500/[0.08] text-red-400'
                : 'border-emerald-400/30 bg-emerald-500/[0.08] text-emerald-400'
            }`}
          >
            {error ? t(error) : notice ? t(notice.key, notice.params) : null}
          </div>
        )}

        {results && (
          <section className="mt-3 min-w-0" aria-label={t('chat.friends.search')}>
            {results.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-line/50 bg-fg/[0.02] px-3 py-4 text-center">
                <p className="text-[11px] text-dim">{t('chat.friends.searchEmpty')}</p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    setResults(null)
                    searchInputRef.current?.focus()
                  }}
                  className="inline-flex min-h-9 items-center rounded-full border border-line/70 px-3 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  {t('search.clear')}
                </button>
              </div>
            ) : (
              <ul className="flex min-w-0 flex-col gap-1.5">
                {results.map((profile) => {
                  const relation = relationByUserId.get(profile.id)
                  const label = profileName(profile)
                  const busy = busyId === profile.id
                  return (
                    <li key={profile.id} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line/50 bg-fg/[0.02] p-2.5">
                      <ProfileAvatar name={label} avatarUrl={profile.avatarUrl} className="h-10 w-10 shrink-0 rounded-full text-xs ring-1 ring-line" iconSize={15} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">{label}</span>
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-dim">
                          {profile.username ? `@${profile.username}` : profile.id}
                        </span>
                      </span>
                      {relation === 'friend' ? (
                        <span className="shrink-0 rounded-full border border-line/70 px-2 py-1 text-[10px] text-dim">
                          {t('chat.friends.isFriend')}
                        </span>
                      ) : relation === 'outgoing' ? (
                        <span className="shrink-0 rounded-full border border-line/70 px-2 py-1 text-[10px] text-dim">
                          {t('chat.friends.requestSent')}
                        </span>
                      ) : relation === 'incoming' ? (
                        <span className="shrink-0 rounded-full border border-line/70 px-2 py-1 text-[10px] text-dim">
                          {t('chat.friends.accept')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void addFriend(profile)}
                          className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-accent px-3 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                        >
                          <PlusIcon size={13} />
                          {t('chat.friends.add')}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}

        {loading ? (
          <div className="mt-3 flex flex-col gap-1.5" role="status" aria-live="polite">
            <span className="sr-only">{t('common.loading')}</span>
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                aria-hidden="true"
                className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line/50 bg-fg/[0.02] p-2.5"
              >
                <span className="chat-skeleton h-10 w-10 shrink-0 rounded-full" />
                <span className="min-w-0 flex-1">
                  <span className="chat-skeleton block h-3 w-1/2 rounded-full" />
                  <span className="chat-skeleton mt-1.5 block h-2.5 w-1/3 rounded-full" />
                  <span className="chat-skeleton mt-1.5 block h-2.5 w-2/5 rounded-full" />
                </span>
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="mt-3 flex flex-col items-center gap-3 rounded-xl border border-line/50 bg-fg/[0.02] px-4 py-7 text-center"
          >
            <span
              aria-hidden="true"
              className="grid h-11 w-11 place-items-center rounded-2xl border border-line/60 bg-fg/[0.03] text-dim"
            >
              <CloseIcon size={18} />
            </span>
            <p className="max-w-[16rem] text-balance text-xs leading-relaxed text-fg">{t(loadError)}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                void load()
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line/60 bg-fg/[0.04] px-3 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
            >
              <ResetIcon size={13} />
              {t('chat.groups.retry')}
            </button>
          </div>
        ) : snapshot ? (
          <>
            {snapshot.incoming.length > 0 && (
              <section className="mt-3 min-w-0">
                <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">
                  {t('chat.friends.incoming')} · {snapshot.incoming.length}
                </h3>
                <ul className="flex min-w-0 flex-col gap-1.5">{snapshot.incoming.map((entry) => renderRequest(entry, true))}</ul>
              </section>
            )}
            {snapshot.outgoing.length > 0 && (
              <section className="mt-3 min-w-0">
                <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">
                  {t('chat.friends.outgoing')} · {snapshot.outgoing.length}
                </h3>
                <ul className="flex min-w-0 flex-col gap-1.5">{snapshot.outgoing.map((entry) => renderRequest(entry, false))}</ul>
              </section>
            )}
            <section className="mt-3 min-w-0">
              <h3 className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">
                {t('chat.friends.confirmed')} · {snapshot.friends.length}
              </h3>
              {snapshot.friends.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl bg-fg/[0.02] px-4 py-6 text-center">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-line/60 bg-fg/[0.03] text-dim">
                    <UserIcon size={18} />
                  </span>
                  <p className="max-w-[16rem] text-balance text-[11px] leading-relaxed text-dim">{t('chat.friends.empty')}</p>
                  <button
                    type="button"
                    onClick={() => searchInputRef.current?.focus()}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <PlusIcon size={13} />
                    {t('chat.friends.add')}
                  </button>
                </div>
              ) : (
                <ul className="flex min-w-0 flex-col gap-1">
                  {snapshot.friends.map((entry) => {
                    const partner = entryPartner(entry)
                    const presenceEntry = presence[entry.userId]
                    const online = Boolean(presenceEntry?.online) && nowTick - (presenceEntry?.lastSeenAt ?? 0) < CHAT_PRESENCE_TTL_MS
                    const listening = online && Boolean(presenceEntry?.listening)
                    const statusLabel = listening
                      ? t('chat.friends.listening')
                      : online
                        ? t('chat.friends.online')
                        : t('chat.friends.offline')
                    const pickerOpen = groupPickerFor === entry.userId
                    return (
                      <li key={entry.id} className="min-w-0 rounded-xl border border-line/50 bg-fg/[0.02] p-2.5 transition-colors hover:border-line/80 motion-reduce:transition-none">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="relative shrink-0">
                            <ProfileAvatar name={partner.name} avatarUrl={partner.avatarUrl} className="h-10 w-10 rounded-full text-xs ring-1 ring-line" iconSize={15} />
                            <span
                              aria-hidden="true"
                              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-raised ${online ? 'bg-emerald-400' : 'bg-dim/50'}`}
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-fg">{partner.name}</span>
                            <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-dim">
                              {partner.handle && <span className="truncate font-mono">@{partner.handle}</span>}
                            </span>
                            <span className={`mt-0.5 block truncate text-[11px] ${listening ? 'text-accent' : online ? 'text-emerald-400' : 'text-dim'}`}>
                              {statusLabel}
                            </span>
                          </span>
                        </div>
                        <div className="mt-2.5 flex min-w-0 flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenDirect(partner)}
                            className="min-h-11 min-w-0 flex-1 rounded-lg bg-accent/15 px-2 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                          >
                            {t('chat.friends.openDirect')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setGroupPickerFor(pickerOpen ? null : entry.userId)}
                            aria-expanded={pickerOpen}
                            className="min-h-11 min-w-0 flex-1 rounded-lg border border-line/60 px-2 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                          >
                            {t('chat.friends.addToGroup')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRemoveError(null)
                              setConfirmRemove(entry)
                            }}
                            aria-label={`${t('chat.friends.remove')} — ${partner.name}`}
                            title={t('chat.friends.remove')}
                            className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-line/60 text-dim transition-colors hover:border-red-400/40 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9 sm:min-w-9"
                          >
                            <TrashIcon size={15} />
                          </button>
                        </div>
                        {pickerOpen && (
                          <div className="mt-2 min-w-0 rounded-lg border border-line/50 bg-fg/[0.025] p-2">
                            {manageGroups.length === 0 ? (
                              <p className="break-words text-[10px] leading-relaxed text-dim">{t('chat.friends.noManageGroups')}</p>
                            ) : (
                              <ul className="flex min-w-0 flex-col gap-1">
                                {manageGroups.map((group) => {
                                  const already = group.members.some((member) => member.userId === entry.userId)
                                  const busy = busyId === `${group.id}:${entry.userId}`
                                  return (
                                    <li key={group.id} className="min-w-0">
                                      <button
                                        type="button"
                                        disabled={already || busy}
                                        onClick={() => void addFriendToGroup(group, entry)}
                                        className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2 text-left text-[11px] text-fg transition-colors hover:bg-fg/[0.06] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                                      >
                                        <span className="min-w-0 truncate">{group.name}</span>
                                        <span className="shrink-0 text-[10px] text-dim">
                                          {already ? t('chat.friends.alreadyInGroup') : t('chat.friends.addToGroup')}
                                        </span>
                                      </button>
                                    </li>
                                  )
                                })}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </div>

      {confirmRemove && (
        <ConfirmDialog
          title={t('chat.friends.removeConfirmTitle')}
          body={t('chat.friends.removeConfirmBody', { name: entryPartner(confirmRemove).name })}
          confirmLabel={t('chat.friends.remove')}
          busy={removeBusy}
          error={removeError ? t(removeError) : null}
          onConfirm={() => void confirmRemoveFriend()}
          onCancel={() => {
            if (!removeBusy) {
              setConfirmRemove(null)
              setRemoveError(null)
            }
          }}
        />
      )}
    </div>
  )
}
