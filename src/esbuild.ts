import { Offline } from './index'

/**
 * Generate offline assets for esbuild builds.
 * @example
 * ```typescript
 * import Offline from 'unplugin-offline/esbuild'
 * const plugins = [Offline({ cacheName: 'docs' })]
 * ```
 */
const esbuild: typeof Offline.esbuild = Offline.esbuild

export default esbuild
export { esbuild as 'module.exports' }
