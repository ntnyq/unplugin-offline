import { Offline } from './index'

/**
 * Generate offline assets for Vite builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/vite'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const vite: typeof Offline.vite = Offline.vite

export default vite
export { vite as 'module.exports' }
