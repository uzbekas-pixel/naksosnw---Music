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

let dbPromise: Promise<IDBDatabase> | null = null

export function isLocalDbSupported(): boolean {
  return typeof indexedDB !== 'undefined'
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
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

export async function putLocalTrack(record: LocalTrackRecord): Promise<void> {
  await request('readwrite', (store) => store.put(record))
}

export function getAllLocalTracks(): Promise<LocalTrackRecord[]> {
  return request<LocalTrackRecord[]>('readonly', (store) => store.getAll())
}

export async function deleteLocalTrack(id: string): Promise<void> {
  await request('readwrite', (store) => store.delete(id))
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