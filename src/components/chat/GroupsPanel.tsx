import { useCallback, useEffect, useRef, useState } from 'react'
import { CloseIcon, UsersIcon } from '@/components/icons'
import { PlusIcon, ResetIcon } from '@/components/icons-extra'
import { CreateGroupDialog } from '@/components/chat/CreateGroupDialog'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useT, type TKey } from '@/lib/i18n'
import { fetchFriendsSnapshot, type FriendshipEntry } from '@/services/friends'
import { fetchMyGroups, type ChatGroup } from '@/services/groups'

interface GroupsPanelProps {
  selfId: string
  selectedGroupId: string | null
  reloadKey: number
  onSelect: (group: ChatGroup) => void
  /** Called after creation and on list refresh so the parent can keep tab counts in sync. */
  onGroupsLoaded: (groups: ChatGroup[]) => void
}

/** Groups tab: empty state + Create Group, and the list of groups the user belongs to. */
export function GroupsPanel({ selfId, selectedGroupId, reloadKey, onSelect, onGroupsLoaded }: GroupsPanelProps) {
  const t = useT()
  const [groups, setGroups] = useState<ChatGroup[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<TKey | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [friends, setFriends] = useState<FriendshipEntry[]>([])
  const [friendsLoading, setFriendsLoading] = useState(false)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    if (!selfId) return
    setError(null)
    try {
      const next = await fetchMyGroups(selfId)
      if (!aliveRef.current) return
      setGroups(next)
      onGroupsLoaded(next)
    } catch {
      if (aliveRef.current) setError('chat.groups.loadFailed')
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }, [onGroupsLoaded, selfId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [load, reloadKey])

  const openCreate = () => {
    setCreateOpen(true)
    setFriendsLoading(true)
    void fetchFriendsSnapshot(selfId)
      .then((snapshot) => {
        if (aliveRef.current) setFriends(snapshot.friends)
      })
      .catch(() => {
        // Confirmed friends list could not load: the dialog shows its empty-friends hint.
        if (aliveRef.current) setFriends([])
      })
      .finally(() => {
        if (aliveRef.current) setFriendsLoading(false)
      })
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/50 px-3.5 py-2.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
            {t('chat.tab.groups')}
          </span>
          {groups.length > 0 && (
            <span className="tnum inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-line/60 bg-fg/[0.03] px-1.5 font-mono text-[10px] leading-none text-dim">
              {groups.length}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-2.5 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
        >
          <PlusIcon size={13} />
          {t('chat.groups.create')}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-2">
        {loading ? (
          <div className="flex flex-col gap-1" role="status" aria-live="polite">
            <span className="sr-only">{t('common.loading')}</span>
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                aria-hidden="true"
                className="flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-2.5"
              >
                <span className="chat-skeleton h-10 w-10 shrink-0 rounded-2xl" />
                <span className="min-w-0 flex-1">
                  <span className="chat-skeleton block h-3 w-1/2 rounded-full" />
                  <span className="chat-skeleton mt-2 block h-2.5 w-1/3 rounded-full" />
                </span>
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-xl border border-line/50 bg-fg/[0.02] px-4 py-7 text-center"
          >
            <span
              aria-hidden="true"
              className="grid h-11 w-11 place-items-center rounded-2xl border border-line/60 bg-fg/[0.03] text-dim"
            >
              <CloseIcon size={18} />
            </span>
            <p className="max-w-[16rem] text-balance text-xs leading-relaxed text-fg">{t(error)}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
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
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-accent/15 px-3 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
              >
                <PlusIcon size={13} />
                {t('chat.groups.create')}
              </button>
            </div>
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center gap-2.5 rounded-xl bg-fg/[0.02] px-4 py-6 text-center">
            <span
              aria-hidden="true"
              className="grid h-10 w-10 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent"
            >
              <UsersIcon size={18} />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-fg">{t('chat.groups.emptyTitle')}</p>
              <p className="mt-0.5 max-w-[16rem] text-balance text-[11px] leading-relaxed text-dim">
                {t('chat.groups.emptyBody')}
              </p>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-accent px-3 text-[11px] font-semibold text-on-accent shadow-[0_10px_24px_-14px_rgba(0,0,0,0.7)] transition-[filter,transform] duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
            >
              <PlusIcon size={14} />
              {t('chat.groups.create')}
            </button>
          </div>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1">
            {groups.map((group) => {
              const active = group.id === selectedGroupId
              const me = group.members.find((member) => member.userId === selfId)
              const roleKey: TKey = me?.role === 'owner' ? 'chat.groups.owner' : me?.role === 'admin' ? 'chat.groups.admin' : 'chat.groups.member'
              return (
                <li key={group.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelect(group)}
                    aria-current={active ? 'true' : undefined}
                    className={`group relative flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 ${
                      active ? 'bg-accent/[0.08]' : 'hover:bg-fg/[0.04]'
                    }`}
                  >
                    {active && (
                      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-0.5 rounded-r-full bg-accent" />
                    )}
                    <ProfileAvatar
                      name={group.name}
                      avatarUrl={group.avatar}
                      className="h-10 w-10 shrink-0 rounded-2xl text-sm ring-1 ring-line"
                      iconSize={16}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">{group.name}</span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-dim">
                        <span className="truncate">{t('chat.groups.members', { n: group.members.length })}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{t(roleKey)}</span>
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {createOpen && (
        <CreateGroupDialog
          selfId={selfId}
          friends={friends}
          onClose={() => setCreateOpen(false)}
          onCreated={(group) => {
            setCreateOpen(false)
            setGroups((prev) => {
              const next = [group, ...prev.filter((item) => item.id !== group.id)]
              onGroupsLoaded(next)
              return next
            })
            onSelect(group)
          }}
        />
      )}
      <span className="sr-only">{friendsLoading ? t('common.loading') : ''}</span>
    </div>
  )
}
