// The four experiments of v0.3 and the ready-made designs that are made of them (docs/v0-migration.md, "The
// experiments") look the same to the animal. The stimulus window of v0.3 and the scene of a session of v1 are opened in
// Electron at 1920 x 1080 and pixel ratio 1, without a visible window, and draw what an animal sees from some 20 places
// in each maze: at the start in all directions, at the walls and at a flat angle, at the line and past it, at the ends,
// in the corners, behind the pillar, at the open edge and in the fall.
//
//   node test/render/sameLook.mjs [--only hallway01,l-corridor] [--pictures] [--out DIR] [--no-wait]
//
// --pictures keeps a picture of every place in the output folder, to be looked at: the old one, the new one, and where
// they differ, 8 times as strong at the left and at the right by how much: up to 2 of 255 dark grey, up to 8 light
// grey, more white.
//
// Checks for each place: no pixel differs by more than 2 of 255 but along edges (sameLookPage.ts says what counts as
// one), and hardly any there, but for an animal past an open edge, see LIMITS; the pictures are not all black, and
// nothing is said in the console. README.md has the numbers. It takes about half a minute, and the bench lock shared, as smoke.mjs does.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import viteConfig from '../../vite.config.js'
import { acquireBenchLock } from '../e2e/lib/benchLock.mjs'
import { childEnv, electronPath, REPO_ROOT, startLogged, stopAll, stopTree, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SIZE = [1920, 1080]
/** Each design by the maze that it is made of */
const DESIGNS = { hallway01: 'Hallway01', hallway02: 'Hallway02', hallway04: 'Hallway04', 'l-corridor': 'LCorridor' }
/**
 * What may differ, % of the pixels: by more than 2 of 255, by more than 8, and by more than 2 away from an edge. An animal
 * past an open edge sees the sides of the floor, whose stripes stand 0.012 mm nearer to it than in v0.3, so that their
 * edges lie up to 1 pixel beside those of v0.3
 */
const LIMITS = { inMaze: { over2: 0.05, over8: 0.02, odd: 0.02 }, pastEdge: { over2: 5, over8: 4, odd: 0.1 } }

/** What Electron says of the test page, and a software renderer of itself */
const NOT_OURS = /Electron Security Warning|KHR_parallel_shader_compile|GL Driver Message/
const WORDS = { over2: 'over 2 of 255', over8: 'over 8', odd: 'not along an edge' }

function check ({ error, size, looks, messages }) {
  if (error) return [error]
  const failures = []
  if (size.join() !== [...SIZE, ...SIZE].join()) failures.push(`the pictures have ${size.join(' x ')} pixels`)
  for (const look of looks) {
    const limits = Object.entries(LIMITS[look.isPastEdge ? 'pastEdge' : 'inMaze'])
    const beyond = limits.filter(([what, limit]) => look[what] > limit).map(([what, limit]) => `${WORDS[what]} ${look[what].toFixed(3)} %, at most ${limit} %`)
    if (beyond.length) failures.push(`${look.where}: ${beyond.join('; ')}`)
  }
  if (!looks.some(({ lit }) => lit > 10)) failures.push('every picture is black')
  for (const message of new Set(messages)) if (!NOT_OURS.test(message)) failures.push(`console: ${message}`)
  return failures
}

async function main () {
  const args = process.argv.slice(2)
  const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : null
  const ids = option('--only')?.split(',') ?? Object.keys(DESIGNS), unknown = ids.filter(id => !DESIGNS[id])
  if (unknown.length) throw new Error(`there is no ${unknown.join(', ')}; there are ${Object.keys(DESIGNS).join(', ')}`)
  const lock = await acquireBenchLock({
    mode: 'shared', purpose: `test/render/sameLook.mjs ${ids.join(',')}`, wait: !args.includes('--no-wait'),
    log: message => console.error(`same look: ${message}`)
  })
  const outDir = path.resolve(option('--out') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-same-look-')))
  const siteDir = path.join(outDir, 'site'), resultsFile = path.join(outDir, 'results.json')
  fs.rmSync(resultsFile, { force: true })
  await build({
    ...viteConfig, configFile: false, root: REPO_ROOT, cacheDir: path.join(outDir, 'vite-cache'), logLevel: 'error',
    build: { outDir: siteDir, emptyOutDir: true, rollupOptions: { input: path.join(HERE, 'sameLook.html') } }
  })
  const server = await serveDir(siteDir)
  const pages = ids.map(id => `maze=${DESIGNS[id]}&id=${id}${args.includes('--pictures') ? '&pictures' : ''}`)
  const electron = startLogged('electron', electronPath(), [path.join(HERE, 'liveView-main.cjs')], {
    logFile: path.join(outDir, 'electron.log'),
    env: childEnv({ APP_URL: server.url, PAGE: 'sameLook', SIZE: SIZE.join('x'), OUT_DIR: outDir, PAGES: pages.join(',') })
  })
  if (!(await waitExit(electron, (30 + 95 * pages.length) * 1000))) stopTree(electron)
  await server.close()
  lock.release()
  if (!fs.existsSync(resultsFile)) throw new Error(`Electron gave no results; see ${path.join(outDir, 'electron.log')}`)
  for (const made of ['site', 'vite-cache', 'electron-userdata']) fs.rmSync(path.join(outDir, made), { recursive: true, force: true })

  const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8')).map(({ pictures = {}, ...result }, i) => {
    for (const [name, picture] of Object.entries(pictures)) {
      fs.mkdirSync(path.join(outDir, ids[i]), { recursive: true })
      fs.writeFileSync(path.join(outDir, ids[i], `${name}.webp`), Buffer.from(picture.split(',')[1], 'base64'))
    }
    return { id: ids[i], ...result, failures: check(result) }
  })
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2))
  console.log(`WebGL ${results.find(({ webgl }) => webgl)?.webgl}`)
  for (const { id, looks = [], failures } of results) {
    console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${id}`)
    for (const isPastEdge of [false, true]) {
      const places = looks.filter(look => look.isPastEdge === isPastEdge), worst = what => Math.max(...places.map(look => look[what]))
      if (places.length) {
        const shares = Object.entries(WORDS).map(([what, words]) => `${words} ${worst(what).toFixed(3)} %`)
        console.log(`       ${String(places.length).padStart(2)} places ${isPastEdge ? 'past the edge' : 'in the maze  '} at worst: ` +
          `a pixel ${String(worst('most')).padStart(3)} of 255, the mean ${worst('mean').toFixed(3)}; ${shares.join(', ')}`)
      }
    }
    for (const line of failures) console.log(`       ${line}`)
  }
  const same = results.filter(({ failures }) => !failures.length).length, passed = same === results.length
  console.log(`${passed ? 'PASSED' : 'FAILED'}: ${same}/${results.length} experiments look as in v0.3; details in ${resultsFile}`)
  process.exit(passed ? 0 : 1)
}

process.on('SIGINT', () => {
  stopAll()
  process.exit(130)
})
main().catch((error) => {
  console.error(`same look: ${error.stack ?? error}`)
  process.exit(2)
})
