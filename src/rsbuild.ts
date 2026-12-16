import { Offline } from './index'

/**
 * Generate offline assets for Rsbuild builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/rsbuild'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const rsbuild: typeof Offline.rsbuild = Offline.rsbuild

export default rsbuild
export { rsbuild as 'module.exports' }
