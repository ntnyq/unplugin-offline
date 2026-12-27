/**
 * Persist only the body and headers required to reproduce an anonymous write.
 */
export interface QueuedWrite {
  /**
   * Monotonic IndexedDB key, assigned when the transaction commits.
   */
  id: number
  /**
   * Absolute URL verified against the current policy on each replay.
   */
  url: string
  /**
   * Mutating HTTP method.
   */
  method: string
  /**
   * Client-generated Idempotency-Key, reused across attempts.
   */
  key: string
  /**
   * Body media type including any multipart boundary.
   */
  contentType: string | null
  /**
   * Original request bytes.
   */
  body: ArrayBuffer
  /**
   * Enqueue time in Unix milliseconds.
   */
  created: number
}

/**
 * @param name - Scope and application identifier shared by worker versions.
 * @returns A FIFO object store whose operations resolve only after commit.
 */
export async function openQueue(name: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)

    request.addEventListener('upgradeneeded', () => {
      request.result.createObjectStore('requests', {
        keyPath: 'id',
        autoIncrement: true,
      })
    })
    request.addEventListener('error', () =>
      reject(request.error ?? new Error('Cannot open queue')),
    )
    request.addEventListener('success', () => resolve(request.result))
  })

  function commit<T>(operation: (store: IDBObjectStore) => IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('requests', 'readwrite')
      const request = operation(transaction.objectStore('requests'))

      transaction.addEventListener('complete', () => resolve(request.result))
      transaction.addEventListener('abort', () =>
        reject(transaction.error ?? new Error('Queue transaction aborted')),
      )
    })
  }

  return {
    close: () => db.close(),
    async list() {
      const rows = await commit<unknown[]>(store => store.getAll())

      if (!rows.every(isWrite)) {
        throw new Error('Invalid queued request')
      }

      return rows
    },
    add: (item: Omit<QueuedWrite, 'id'>) => commit(store => store.add(item)),
    remove: (id: number) => commit(store => store.delete(id)),
    clear: () => commit(store => store.clear()),
  }
}

/**
 * @param value - Record read from the shared origin database.
 * @returns Whether the persisted fields can be replayed.
 */
function isWrite(value: unknown): value is QueuedWrite {
  if (value === null || typeof value !== 'object') {
    return false
  }

  const fields = new Map<string, unknown>(Object.entries(value))

  return (
    typeof fields.get('id') === 'number' &&
    typeof fields.get('created') === 'number' &&
    typeof fields.get('url') === 'string' &&
    typeof fields.get('method') === 'string' &&
    typeof fields.get('key') === 'string' &&
    (fields.get('contentType') === null ||
      typeof fields.get('contentType') === 'string') &&
    fields.get('body') instanceof ArrayBuffer
  )
}
