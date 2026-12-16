import { Offline } from './index'

/**
 * Generate offline assets for Rspack builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/rspack'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const rspack: typeof Offline.rspack = Offline.rspack

export default rspack
export { rspack as 'module.exports' }
