// The development server behind the tools of this folder. Leave it running in a terminal of its own while you work, and every tool uses
// it: then a state takes about a second. Without it each tool starts one for itself, which takes some seconds more.
//
//   node test/control/server.mjs [port]        and open the address it says: the list of all states
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { freePort } from '../e2e/lib/ports.mjs'
import { REPO_ROOT } from '../e2e/lib/proc.mjs'

export const OUT = path.join(REPO_ROOT, 'out', 'control')
const NOTE = path.join(OUT, 'server.json')
/** At this address a server says of which checkout it is: a port may have gone to that of another one */
const WHOSE = '/test/control/whose'

async function start (cacheDir, port, isWatched) {
  const { createServer } = await import('vite')
  const { default: config } = await import(pathToFileURL(path.join(REPO_ROOT, 'vite.config.js')).href)
  const server = await createServer({
    ...config,
    plugins: [...config.plugins, { name: 'whose', configureServer ({ middlewares }) { middlewares.use(WHOSE, (request, response) => response.end(REPO_ROOT)) } }],
    configFile: false, root: REPO_ROOT, cacheDir, clearScreen: false, logLevel: 'error',
    appType: 'mpa', // an image of a maze that is not there is answered with 404, as in the program, and not with the app's page
    // Packages are found while the page is read, and not while it runs: that would load it again in the middle of a state. So those are named that
    // come only with a picture of a maze, or with a file that is imported
    optimizeDeps: {
      entries: ['test/control/page.ts', 'src/control/ControlWindow.vue'],
      include: ['three', 'three/examples/jsm/loaders/EXRLoader.js', 'three/examples/jsm/exporters/EXRExporter.js', 'three/addons/controls/OrbitControls.js', '@dimforge/rapier3d-compat', 'ajv/dist/2020.js', 'vue-router']
    },
    // A saved file shows at the next load of a page, and not in the middle of a picture
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: isWatched ? { ignored: ['**/out/**'] } : null }
  })
  await server.listen()
  await server.warmupRequest('/test/control/page.ts')
  await server.waitForRequestsIdle()
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() }
}

/** The one that is running, or one of its own that ends with close() */
export async function findServer () {
  try {
    const { url } = JSON.parse(fs.readFileSync(NOTE, 'utf8'))
    if (await fetch(url + WHOSE).then(answer => answer.text()) === REPO_ROOT) return { url, close: async () => {} }
  } catch { /* there is none */ }
  const cacheDir = path.join(OUT, `vite-cache-${process.pid}`), own = await start(cacheDir, await freePort(), false)
  return { ...own, async close () { await own.close(); fs.rmSync(cacheDir, { recursive: true, force: true }) } }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await start(path.join(OUT, 'vite-cache'), Number(process.argv[2]) || await freePort(), true)
  fs.writeFileSync(NOTE, JSON.stringify({ url }))
  process.on('exit', () => fs.rmSync(NOTE, { force: true }))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit())
  console.log(`${url}/test/control/states.html`)
}
