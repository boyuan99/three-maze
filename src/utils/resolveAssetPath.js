/**
 * Resolves an asset path relative to a maze's base directory.
 * - Absolute paths (starting with / or http) are returned as-is
 * - Legacy @/ alias paths are converted to absolute /
 * - Relative paths are resolved against the provided basePath: a folder of the served app
 *   ('mazes/Hallway04/'), or the base URL of a maze loaded from anywhere else
 *   ('maze://m0123456789abcdef/', electron/mazeFiles.cjs)
 * - A maze that brings its images with it (src/services/mazeText.ts) has them for a base: in base64, by path
 * @param {string} assetPath
 * @param {string | Record<string, string>} [basePath]
 */
export function resolveAssetPath(assetPath, basePath = '') {
  if (typeof basePath === 'object' && basePath) return `data:;base64,${basePath[assetPath]}`
  if (assetPath.startsWith('/') || assetPath.startsWith('http')) return assetPath
  if (assetPath.startsWith('@/')) return assetPath.replace('@/', '/')
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(basePath)) {
    // A URL of our own scheme: encoded here, and '\\' is no separator there as it is in http URLs
    return basePath + assetPath.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/')
  }
  // A file's name can have what means something in an address. (Vite's dev server finds no file with a '#' in its
  // name all the same: it leaves that sign encoded. The server of rig mode finds it)
  return '/' + basePath + assetPath.replace(/[#?%]/g, encodeURIComponent)
}
