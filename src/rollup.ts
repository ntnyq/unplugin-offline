import { Offline } from './index'

/**
 * Generate offline assets for Rollup builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/rollup'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const rollup: typeof Offline.rollup = Offline.rollup

export default rollup
export { rollup as 'module.exports' }
