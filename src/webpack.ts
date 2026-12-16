import { Offline } from './index'

/**
 * Generate offline assets for webpack builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/webpack'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const webpack: typeof Offline.webpack = Offline.webpack

export default webpack
export { webpack as 'module.exports' }
