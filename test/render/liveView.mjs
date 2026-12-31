// What the control window shows of a maze is what the stimulus window shows. For every maze of public/mazes, and one
// with shadows that one can see, the page of the stimulus window and what draws a maze beside it are opened in
// Electron at the same size, without a visible window, and their pixels compared: the live view
// (src/console/liveView.ts) at five places, and the look round a maze (src/console/look.ts) at the start. The stimulus
// itself at the start, and the preview of the lists (src/thumbnails.ts), are compared with a small picture of each maze
// that ships with the app, kept in test/render/pictures: this notices what changes all of them alike.
//
// The same for the experiment files, those of public/experiments and three-tracks of the v1 scene's smoke test, beside
// the v1 scene (designViewPage.ts): the live view in every world, and at six moments of a fade, a blank, a fade around an
// animal that runs on, the task's own way from one world to another, and one out of a world that it has not seen; the look
// at the start and the preview in every world.
//
//   node test/render/liveView.mjs [--only Hallway04,shadows,day-to-night] [--out DIR] [--no-wait]
//                                 [--write-pictures] [--pictures]
//
// --pictures keeps pictures of every world of the experiment files in the output folder, to be looked at: as the animal
// sees it at the start, the look from outside and the preview.
// --write-pictures keeps new small pictures, of the mazes after --only, or of all that have one: for a maze that was
// changed on purpose (README.md).
//
// Checks for each maze: not one pixel differs, at any place; the picture is not black everywhere (that of the valve calibration is); the view is
// as wide as its element; closing it gives its graphics context back; no warning and no error in the console.
// With the made-up maze also: its shadows make a difference; the view says when its context is lost, and the
// picture is right again when it is restored; and 20 views after one another take no context from the
// stimulus. Of an experiment file also: once the view is open the graphics card compiles no shader for it, whatever
// world it comes to.
// It takes the bench lock shared, as smoke.mjs does, and writes results.json to the output folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import viteConfig from '../../vite.config.js'
import { acquireBenchLock } from '../e2e/lib/benchLock.mjs'
import { childEnv, electronPath, REPO_ROOT, startLogged, stopAll, stopTree, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'
import { listMazes, SHIPPED_MAZES } from './mazes.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** test/render/liveViewPage.ts */
const SHADOWS = 'shadows'
const PICTURES = path.join(HERE, 'pictures')
/** How far the stimulus may be from its kept picture, of 255: any of its cells, and all on average. README.md says why */
const MOST = 12
const MEAN = 0.8

/** The experiment file of the v1 scene's smoke test: with fog, a lamp, a sky that lights its world, and three ways from world to world */
const THREE_TRACKS = 'three-tracks'
/** The design without an animal: from its start one sees nothing, on purpose */
const BLACK = 'valve-calibration'
const EXPERIMENTS = path.join(REPO_ROOT, 'public', 'experiments')
const listDesigns = () => [...fs.readdirSync(EXPERIMENTS).filter(name => fs.existsSync(path.join(EXPERIMENTS, name, `${name}.experiment.json`))), THREE_TRACKS]

/** The failures of an experiment file's result */
function checkDesign ({ maze, error, size, places, changes, looks, words, opened, atTheEnd, isReleased, lookIsReleased, messages }) {
  if (error) return [error]
  const failures = []
  if (size.join() !== '640,360') failures.push(`the view has ${size.join(' x ')} pixels, not 640 x 360`)
  for (const { where, differing, most } of [...places, ...changes, ...looks]) {
    if (differing) failures.push(`${where}, ${differing.toFixed(2)} % of the pixels differ, by up to ${most} of 255`)
  }
  const isBlack = !places.some(({ lit }) => lit > 1)
  if (isBlack !== (maze === BLACK)) failures.push(isBlack ? 'every picture is black' : 'a picture is not black')
  if (words) failures.push(`the view says of a live picture: ${words}`)
  if (atTheEnd.linked !== opened.linked) failures.push(`${atTheEnd.linked - opened.linked} shaders were compiled after the view was opened`)
  if (!isReleased) failures.push('closing the view did not give its context back')
  if (!lookIsReleased) failures.push('closing the look did not give its context back')
  for (const message of new Set(messages)) if (!/Electron Security Warning/.test(message)) failures.push(`console: ${message}`)
  return failures
}

/** The failures of one maze's result, as lines; none means it passed */
function check ({ maze, error, size, shown, places, words, isReleased, withoutShadows, restored, wordsWhenLost, messages, ...found }) {
  if (error) return [error]
  const failures = []
  const same = (where, { differing, most }) => {
    if (differing) failures.push(`${where}, ${differing.toFixed(2)} % of the pixels differ, by up to ${most} of 255`)
  }
  if (size.join() !== '640,360') failures.push(`the view has ${size.join(' x ')} pixels, not 640 x 360`)
  if (shown.join() !== '320,180') failures.push(`the view covers ${shown.join(' x ')} px of the page, not 320 x 180`)
  places.forEach((place, i) => same(`at place ${i + 1}`, place))
  if (!places.some(({ lit }) => lit > 1)) failures.push('every picture is black')
  if (words) failures.push(`the view says of a live picture: ${words}`)
  if (!isReleased) failures.push('closing the view did not give its context back')
  same('in the look at the start', found.look)
  if (!found.lookIsReleased) failures.push('closing the look did not give its context back')
  // Under a sky no edge is black
  if (found.edge > 0 && found.edge < 100) failures.push(`from outside the maze goes on beyond the picture: ${found.edge.toFixed(1)} % of its edge are not black`)
  for (const [what, off] of [['the stimulus at the start', found.stimulus], ['the preview', found.preview]]) {
    if (off && (off.most > MOST || off.mean > MEAN)) {
      failures.push(`${what} is not test/render/pictures/${maze}.png: a cell is off by up to ${off.most} of 255, all by ${off.mean.toFixed(2)}`)
    }
  }
  if (SHIPPED_MAZES.includes(maze) && !found.stimulus) failures.push(`test/render/pictures has no ${maze}.png: --write-pictures makes it`)
  if (maze === SHADOWS) {
    if (!(withoutShadows.differing > 1)) failures.push('the shadows make no difference, so that this maze proves nothing')
    if (!/graphics card/.test(wordsWhenLost)) failures.push(`the view says of a lost context: '${wordsWhenLost}'`)
    same('after its context was restored', restored)
  }
  for (const message of new Set(messages)) if (!/Electron Security Warning/.test(message)) failures.push(`console: ${message}`)
  return failures
}

async function main () {
  const args = process.argv.slice(2)
  const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : null
  const designs = listDesigns(), names = option('--only')?.split(',') ?? [...listMazes().map(({ name }) => name), SHADOWS, ...designs]
  const pages = names.map(name => designs.includes(name) ? `design=${name}${args.includes('--pictures') ? '&pictures' : ''}` : `maze=${encodeURIComponent(name)}`)
  const lock = await acquireBenchLock({
    mode: 'shared', purpose: `test/render/liveView.mjs ${names.join(',')}`, wait: !args.includes('--no-wait'),
    log: message => console.error(`live view: ${message}`)
  })
  const outDir = path.resolve(option('--out') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-live-view-')))
  const siteDir = path.join(outDir, 'site'), resultsFile = path.join(outDir, 'results.json')
  fs.rmSync(resultsFile, { force: true })
  await build({
    ...viteConfig, configFile: false, root: REPO_ROOT, cacheDir: path.join(outDir, 'vite-cache'), logLevel: 'error',
    build: { outDir: siteDir, emptyOutDir: true, rollupOptions: { input: path.join(HERE, 'liveView.html') } }
  })
  fs.cpSync(PICTURES, path.join(siteDir, 'pictures'), { recursive: true })
  fs.copyFileSync(path.join(HERE, '..', 'scenes', `${THREE_TRACKS}.experiment.json`), path.join(siteDir, `${THREE_TRACKS}.experiment.json`))
  const server = await serveDir(siteDir)
  const electron = startLogged('electron', electronPath(), [path.join(HERE, 'liveView-main.cjs')], {
    logFile: path.join(outDir, 'electron.log'),
    env: childEnv({ APP_URL: server.url, PAGE: 'liveView', SIZE: '640x360', OUT_DIR: outDir, PAGES: pages.join(',') })
  })
  if (!(await waitExit(electron, (30 + 95 * pages.length) * 1000))) stopTree(electron)
  await server.close()
  lock.release()
  if (!fs.existsSync(resultsFile)) throw new Error(`Electron gave no results; see ${path.join(outDir, 'electron.log')}`)

  const found = JSON.parse(fs.readFileSync(resultsFile, 'utf8'))
  if (args.includes('--write-pictures')) {
    for (const { maze, small } of found) {
      const file = path.join(PICTURES, `${maze}.png`)
      if (small && (option('--only') || fs.existsSync(file))) fs.writeFileSync(file, Buffer.from(small.split(',')[1], 'base64'))
    }
    console.log(`Look at the pictures in ${PICTURES} before you commit them`)
    return
  }
  const results = found.map(({ pictures = {}, ...result }) => {
    for (const [name, png] of Object.entries(pictures)) {
      fs.mkdirSync(path.join(outDir, result.maze), { recursive: true })
      fs.writeFileSync(path.join(outDir, result.maze, `${name}.png`), Buffer.from(png.split(',')[1], 'base64'))
    }
    return { ...result, failures: (designs.includes(result.maze) ? checkDesign : check)(result) }
  })
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2))
  for (const { maze, places = [], failures } of results) {
    const lit = Math.max(0, ...places.map(place => place.lit))
    console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${maze.padEnd(22)} ` +
      `${places.length} places, up to ${lit.toFixed(0)} % of the picture lit`)
    for (const line of failures) console.log(`       ${line}`)
  }
  const same = results.filter(({ failures }) => !failures.length).length
  const passed = same === results.length
  console.log(`${passed ? 'PASSED' : 'FAILED'}: the control window shows the stimulus in ${same}/${results.length} mazes; ` +
    `details in ${resultsFile}`)
  process.exit(passed ? 0 : 1)
}

process.on('SIGINT', () => {
  stopAll()
  process.exit(130)
})
main().catch((error) => {
  console.error(`live view: ${error.stack ?? error}`)
  process.exit(2)
})
