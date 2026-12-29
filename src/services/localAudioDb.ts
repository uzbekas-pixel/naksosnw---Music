import { currentScope, isGuestScope } from '@/lib/accountScope'

export interface LocalTrackRecord {
  id: string
  title: string
  artist: string
  duration: number // seconds, 0 if it could not be determined
  mime: string
  size: number
  fileName: string
  addedAt: number
  audio: Blob
  cover?: Blob // downscaled JPEG
}

const DB_NAME = 'monolith-local'
const DB_VERSION = 1
const STORE = 'tracks'

/**
 * Each account gets its own IndexedDB database, so imported audio files never show up in another
 * account's library on the same device. Guest keeps the original database name for compatibility.
 */
function dbName(): string {
  return isGuestScope() ? DB_NAME : `${DB_NAME}:${currentScope()}`
}

let dbPromise: Promise<IDBDatabase> | null = null
let openName = ''

/** Close the cached connection so the next call opens the database of the active account scope. */
export function resetLocalDbConnection(): void {
  const pending = dbPromise
  dbPromise = null
  openName = ''
  if (pending) {
    void pending
      .then((db) => db.close())
      .catch(() => undefined)
  }
}

export function isLocalDbSupported(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  const name = dbName()
  if (dbPromise && openName !== name) resetLocalDbConnection()
  if (dbPromise) return dbPromise
  openName = name
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    req.onerror = () => {
      dbPromise = null
      reject(req.error ?? new Error('Could not open IndexedDB'))
    }
    req.onblocked = () => {
      dbPromise = null
      reject(new Error('IndexedDB is blocked by another tab'))
    }
  })
  return dbPromise
}

/** Resolves on transaction *complete* (durably written), rejects on abort (e.g. QuotaExceededError). */
function request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = run(tx.objectStore(STORE))
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB error'))
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
      }),
  )
}

/**
 * Durable deletion tombstones, one list per account database. Deleting an imported track writes its
 * id here after the IndexedDB delete commits, so no reload, stale store merge or legacy recovery can
 * ever bring the track back. Scoped by `dbName()` so accounts never share tombstones.
 */
function deletedKey(): string {
  return `monolith-local-deleted:${dbName()}`
}

function readDeletedIds(): Set<string> {
  try {
    const raw = localStorage.getItem(deletedKey())
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

function writeDeletedIds(ids: Set<string>): void {
  try {
    // Keep the list bounded; newest ids are kept at the end.
    const list = [...ids].slice(-500)
    localStorage.setItem(deletedKey(), JSON.stringify(list))
  } catch {
    /* storage disabled/unavailable: the IndexedDB delete itself already persisted */
  }
}

function markDeleted(id: string): void {
  const ids = readDeletedIds()
  ids.delete(id)
  ids.add(id)
  writeDeletedIds(ids)
}

function unmarkDeleted(id: string): void {
  const ids = readDeletedIds()
  if (ids.delete(id)) writeDeletedIds(ids)
}

export async function putLocalTrack(record: LocalTrackRecord): Promise<void> {
  await request('readwrite', (store) => store.put(record))
  unmarkDeleted(record.id)
}

export async function getAllLocalTracks(): Promise<LocalTrackRecord[]> {
  const stored = await request<LocalTrackRecord[]>('readonly', (store) => store.getAll())
  const deleted = readDeletedIds()
  return deleted.size > 0 ? stored.filter((record) => !deleted.has(record.id)) : stored
}

/** Remembers which signed-in account claimed the pre-scope imported tracks. */
const LEGACY_CLAIM_KEY = 'monolith-scope:legacy-db-claimed'

async function legacyDbExists(): Promise<boolean> {
  const api = indexedDB as IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }
  if (typeof api.databases !== 'function') return true
  try {
    const list = await api.databases()
    return list.some((entry) => entry.name === DB_NAME)
  } catch {
    return true
  }
}

/** Read every record from the pre-scope (legacy) database without changing it. */
function readLegacyRecords(): Promise<LocalTrackRecord[]> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve([])
      return
    }
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION)
    } catch {
      resolve([])
      return
    }
    req.onupgradeneeded = () => {
      // The legacy database does not exist; abort so an empty one is not created.
      try {
        req.transaction?.abort()
      } catch {
        // Ignore: the open error handler resolves with an empty list.
      }
    }
    req.onerror = () => resolve([])
    req.onblocked = () => resolve([])
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.close()
        resolve([])
        return
      }
      try {
        const tx = db.transaction(STORE, 'readonly')
        const get = tx.objectStore(STORE).getAll()
        get.onsuccess = () => {
          db.close()
          resolve((get.result ?? []) as LocalTrackRecord[])
        }
        get.onerror = () => {
          db.close()
          resolve([])
        }
      } catch {
        db.close()
        resolve([])
      }
    }
  })
}

/**
 * Copy pre-scope imported tracks (and their embedded covers) into `userId`'s own database.
 * Runs only when the account database is empty, only for the account that claimed the legacy data,
 * and never edits the legacy database, so existing users keep their songs and new accounts stay
 * isolated.
 */
export async function recoverLegacyLocalTracks(userId: string): Promise<LocalTrackRecord[]> {
  try {
    if (!isLocalDbSupported() || isGuestScope() || currentScope() !== userId) return []
    let claimedBy: string | null = null
    try {
      claimedBy = localStorage.getItem(LEGACY_CLAIM_KEY)
    } catch {
      return []
    }
    // Recovery runs at most once per legacy database: the claim stays set after the copy, so
    // emptying the account library (deleting every imported track) never re-seeds old songs.
    if (claimedBy !== null) return []
    if (!(await legacyDbExists())) return []
    const legacy = await readLegacyRecords()
    if (legacy.length === 0 || currentScope() !== userId) return []
    const deleted = readDeletedIds()
    for (const rec of legacy) {
      if (currentScope() !== userId) return []
      // A track the user already deleted is never copied back from the legacy database.
      if (deleted.has(rec.id)) continue
      await putLocalTrack(rec)
    }
    if (claimedBy === null) {
      try {
        localStorage.setItem(LEGACY_CLAIM_KEY, userId)
      } catch {
        // A missing marker only means recovery could run again; records are written by id, so safe.
      }
    }
    return legacy
  } catch (err) {
    console.warn('[local] could not recover legacy tracks', err)
    return []
  }
}

export async function deleteLocalTrack(id: string): Promise<void> {
  await request('readwrite', (store) => store.delete(id))
  // The transaction has committed (resolved on `complete`); record the tombstone so the deletion
  // survives a refresh, legacy recovery, or any re-hydration from stale store data.
  markDeleted(id)
}

export interface TrackMetaPatch {
  title?: string
  artist?: string
  /** Omit to keep the current cover, `null` to remove it, a Blob to replace it. */
  cover?: Blob | null
}

/** Merge metadata into an existing record and persist it. Resolves with the stored record. */
export async function patchLocalTrack(id: string, patch: TrackMetaPatch): Promise<LocalTrackRecord | undefined> {
  const db = await openDb()
  return new Promise<LocalTrackRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const get = store.get(id)
    let updated: LocalTrackRecord | undefined
    get.onsuccess = () => {
      const current = get.result as LocalTrackRecord | undefined
      if (!current) return
      updated = {
        ...current,
        title: patch.title ?? current.title,
        artist: patch.artist ?? current.artist,
        cover: patch.cover === undefined ? current.cover : (patch.cover ?? undefined),
      }
      store.put(updated)
    }
    tx.oncomplete = () => resolve(updated)
    tx.onerror = () => reject(tx.error ?? get.error ?? new Error('IndexedDB error'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}