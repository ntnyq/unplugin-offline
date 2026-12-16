import { Offline } from './index'

/**
 * Generate offline assets for Rolldown builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/rolldown'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const rolldown: typeof Offline.rolldown = Offline.rolldown

export default rolldown
export { rolldown as 'module.exports' }
