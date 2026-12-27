/**
 * @returns Whether storage for this origin is persistent, or undefined when
 *   the Storage Manager API is unavailable.
 * @example
 * ```typescript
 * import { isStoragePersisted } from 'unplugin-offline/client'
 * const persisted = await isStoragePersisted()
 * ```
 */
export async function isStoragePersisted() {
  if (
    typeof navigator === 'undefined' ||
    !('storage' in navigator) ||
    typeof navigator.storage.persisted !== 'function'
  ) {
    return undefined
  }

  return navigator.storage.persisted()
}

/**
 * Call from a user action. The browser decides whether to grant persistence.
 * @returns The browser's decision, or undefined when unsupported.
 * @example
 * ```typescript
 * import { requestPersistentStorage } from 'unplugin-offline/client'
 * const granted = await requestPersistentStorage()
 * ```
 */
export async function requestPersistentStorage() {
  if (
    typeof navigator === 'undefined' ||
    !('storage' in navigator) ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return undefined
  }

  return navigator.storage.persist()
}
