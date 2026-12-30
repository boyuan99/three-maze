// Works the control window with real keys and presses, in windows that nobody sees, and says what did not do what it should:
//
//   node test/control/hands.mjs                 everything in hands/, each file in four windows at the same time (--windows 1: in one)
//   node test/control/hands.mjs frame valve     only of files, or of parts, whose names have one of these words
//
// What a file is stands in hands/frame.mjs, and the helpers in README.md.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readArguments, runElectron } from './electron.mjs'

const { given, size, windows } = readArguments(process.argv.slice(2), { size: '1024x768', windows: '4' })
const folder = fileURLToPath(new URL('./hands/', import.meta.url)), tasks = []
for (const name of fs.readdirSync(folder).filter(one => one.endsWith('.mjs'))) {
  const file = path.join(folder, name), { default: parts } = await import(pathToFileURL(file).href), names = Object.keys(parts)
  const wanted = !given.length || given.some(word => name.includes(word)) ? names : names.filter(part => given.some(word => part.includes(word)))
  // Every window takes its turn
  for (let turn = 0; turn < Math.min(windows, wanted.length); turn++) {
    tasks.push({ what: 'hands', file, parts: wanted.filter((_, i) => i % windows === turn), size: size.split('x').map(Number) })
  }
}
if (!tasks.length) throw new Error(`No file in hands/ and no part of one has ${given.join(' or ')} in its name`)
process.exit(await runElectron(...tasks) ? 0 : 1)
