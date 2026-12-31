'use strict'
// The experiments of experiments/ and the mazes of public/mazes, as their files are now: every call reads them
// again, so that an edit always counts. What is said of an experiment is found in the text of its file, without
// running it: its maze (MAZE, backend/src/hallway_base.py), what it is about, on which class it builds.
//
// createLibrary lists all of both, each with a hash that tells whether it has changed since it last ran, and
// does not block the main process, which also drains the backend's output.
//
// No side effects on require: main.js registers the handlers.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { isImage } = require('./mazeFiles.cjs')

/** Python's strings and comments. A '#' or a quote inside one of them starts nothing */
const STRING_OR_COMMENT = /'''[^]*?'''|"""[^]*?"""|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|#.*/g

/** Without a byte order mark, as an imported maze is read (File.text()) */
const textOf = (bytes) => new TextDecoder().decode(bytes)

/** What a piece of Python sets MAZE to, line by line, as it is written there */
const mazesSet = (code) => [...code.matchAll(/^[ \t]*MAZE[ \t]*(?::[^=\n]*)?=(.*)$/gm)].map(match => match[1].trim())

/** The maze that the text of an experiment file names; null if it names none */
function mazeNamedIn (source) {
  // Comments and docstrings may show the setting without setting it
  const code = source.replace(STRING_OR_COMMENT, part => /^(#|'''|""")/.test(part) ? '' : part)
  // The backend runs the class named Experiment. It may inherit the maze from another class of the file;
  // if these name several, the list says so: it must not open a maze by chance
  const experiment = /^class[ \t]+Experiment\b.*(?:\r?\n(?:[ \t].*)?)*/m.exec(code)?.[0] ?? ''
  const own = mazesSet(experiment).slice(-1)
  const [value = 'None', ...others] = own.length ? own : new Set(mazesSet(code))
  if (others.length) throw new Error(`MAZE is set to ${[value, ...others].join(' and to ')}: set it in the class Experiment`)
  if (value === 'None') return null
  const name = /^(['"])((?:(?!\1)[^\\])*)\1$/.exec(value)?.[2]
  if (name === undefined) throw new Error(`MAZE must be the name of a maze in quotes, not ${value}`)
  return name
}

/** The names that src/render/publicMaze.ts takes. Beside a maze, <name>.experiment.json is what the scene designer makes of it */
const isMazeName = (name) => /^[^./\\][^/\\]*$/.test(name) && !name.endsWith('.experiment')
const noMaze = (name) => new Error(isMazeName(name)
  ? `There is no maze '${name}' in public/mazes (neither ${name}/${name}.json nor ${name}.json)`
  : `'${name}' is not the name of a maze in public/mazes`)

/** The files that the backend loads (backend/src/experiment_loader.py) */
const isExperiment = (file) => file.endsWith('.py') && !file.startsWith('_')

/** The docstring of a Python file: a string is its first statement */
const DOCSTRING = /^(?:[ \t\f]*(?:#.*)?\n)*[ \t]*[rRuU]?(?:"""((?:\\[^]|[^\\])*?)"""|'''((?:\\[^]|[^\\])*?)'''|"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)')/
/** Where a sentence ends. The one after it begins with no small letter, which tells "at 5 s. The" from "approx. half" */
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e))[.!?](?=\s+[^\p{Ll}\s]|\s*$)|[。！？]/u

/** The first sentence of a text, for the lists: without its full stop */
function firstSentence (text) {
  const end = text.search(SENTENCE_END)
  return (end < 0 ? text : text.slice(0, end + 1)).replace(/[.。]$/, '')
}

/** The first sentence of a file's docstring, without its full stop and without a bracket that only names the maze */
function aboutIn (source, maze) {
  const text = DOCSTRING.exec(source.replaceAll('\r\n', '\n'))?.slice(1).find(part => part !== undefined) ?? ''
  const namesMaze = (words) => {
    const name = words.trim().replaceAll('\\', '/').replace(/^public\/mazes\//, '').replace(/\/$|\.json$/, '')
    return maze !== null && [maze, `${maze}/${maze}`].includes(name)
  }
  const [paragraph] = text.replaceAll('\\\n', '').trim().split(/\n[ \t]*\n/)
  return firstSentence(paragraph.replace(/\s*\(([^()]*)\)/g, (bracket, inside) => namesMaze(inside) ? '' : bracket).replace(/\s+/g, ' '))
}

/** Whether the class Experiment builds on FallingHallwayExperiment, also through other classes of the file */
function isFallingIn (source) {
  const code = source.replace(STRING_OR_COMMENT, '')
  const falling = ['FallingHallwayExperiment', ...[...code.matchAll(/\bFallingHallwayExperiment\s+as\s+(\w+)/g)].map(([, name]) => name)]
  const bases = new Map([...code.matchAll(/^class\s+(\w+)\s*\(([^)]*)\)/gm)].map(([, name, list]) =>
    [name, list.split(',').map(base => base.trim().split('.').at(-1))]))
  const falls = (name, below = []) => falling.includes(name) ||
    (!below.includes(name) && (bases.get(name) ?? []).some(base => falls(base, [...below, name])))
  return falls('Experiment')
}

/** On Windows a file has one name in capitals and in small letters */
const spelt = (file) => process.platform === 'win32' ? file.toLowerCase() : file

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

/** Why a file cannot be read, in words: a system error's own text names calls of the system */
const REASONS = {
  ENOENT: 'it is not there', EISDIR: 'it is a folder, not a file', EBUSY: 'another program is using it',
  EACCES: 'access was denied', EPERM: 'access was denied', EIO: 'the disk does not answer'
}
const reasonOf = (error) => REASONS[error.code] ?? error.message

/**
 * Gives a function that hashes files (SHA-256). It keeps a hash as long as the disk says the same of the file:
 * its size, when it was written and changed last, and which file it is. The time of the change cannot be
 * mistaken: a file that is copied over another one has the time of its original as that of the last write.
 *
 * Files are hashed one after the other and in parts, because the images that a page asks for are read by the
 * same few threads, and the main process has to look after the backend in between.
 */
function createFileHashes () {
  const known = new Map()
  let last = Promise.resolve()
  return async function hashOf (file, isItsTurn = false) {
    const { size, mtimeNs, ctimeNs, ino } = await fs.promises.stat(file, { bigint: true })
    const state = `${size} ${mtimeNs} ${ctimeNs} ${ino}`
    // Times go in steps, on some disks of 2 s: what was written just now can be written again within the same one
    const isSettled = Date.now() - Number(ctimeNs / 1_000_000n) > 2000
    const kept = known.get(file)
    if (kept?.state === state) return kept.sha
    if (!isItsTurn) {
      const own = last.then(() => hashOf(file, true))
      last = own.catch(() => {})
      return own
    }
    const hash = crypto.createHash('sha256')
    for await (const part of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(part)
    const sha = hash.digest('hex')
    if (isSettled) known.set(file, { state, sha })
    return sha
  }
}

/**
 * The images in a folder and in those below it, by their paths from there, in the order of these. What a link
 * leads to counts, too: a person put it there. `except`: folders in it that are left out
 */
async function imagesIn (folder, except = []) {
  const images = []
  /** `links`: the folders that the links on the way led to. One that leads back into them is not followed again */
  async function look (from, links) {
    const entries = await fs.promises.readdir(path.join(folder, from), { withFileTypes: true })
    await Promise.all(entries.map(async (entry) => {
      const name = path.posix.join(from, entry.name)
      if (except.includes(name)) return
      if (entry.isDirectory()) return look(name, links)
      if (isImage(entry.name)) return images.push(name)
      if (!entry.isSymbolicLink()) return
      const target = await fs.promises.realpath(path.join(folder, name)).catch(() => null)
      if (target && !links.includes(target) && (await fs.promises.stat(target)).isDirectory()) await look(name, [...links, target])
    }))
  }
  await look('', [await fs.promises.realpath(folder)])
  return images.sort()
}

/**
 * All experiments and mazes of a checkout, for the lists of the control window: read() gives
 *
 *   experiments   [{ file, about, maze, hash, isFalling, problem? }], the files that the backend would load.
 *                 maze: its name in `mazes`, or null if the file names none
 *   mazes         [{ name, content, basePath, hash, problem? }]. content: the text of its file, null if it cannot
 *                 be read. basePath: where the paths of its images start (baseFor, electron/mazeFiles.cjs)
 *
 * The hash of an experiment is that of its file, which the backend logs, too. That of a maze is taken over a list
 * with a line for its file and for each image in its folder, as sha256sum writes it. A maze that is a file beside
 * the folders of the others counts their images only if it names one of these folders.
 */
function createLibrary ({ checkout, baseFor }) {
  const experimentsFolder = path.join(checkout, 'experiments')
  const mazesFolder = path.join(checkout, 'public', 'mazes')
  const hashOf = createFileHashes()

  /** The files of the mazes: <name>/<name>.json, or <name>.json beside the folders. Of both the first counts */
  async function findMazes () {
    const entries = await fs.promises.readdir(mazesFolder).catch(() => []) // a packaged app has none
    const found = await Promise.all(entries.map(async (entry) => {
      const isAlone = entry.endsWith('.json')
      const name = isAlone ? entry.slice(0, -'.json'.length) : entry
      if (!isMazeName(name) || name.endsWith('.designer')) return null
      const folder = isAlone ? mazesFolder : path.join(mazesFolder, name)
      try {
        return { name, folder, isAlone, bytes: await fs.promises.readFile(path.join(folder, `${name}.json`)) }
      } catch (error) {
        if (!isAlone && ['ENOENT', 'ENOTDIR'].includes(error.code)) return null // no maze
        return { name, folder, isAlone, problem: `The file of this maze cannot be read: ${reasonOf(error)}` }
      }
    }))
    const inFolders = found.filter(maze => maze && !maze.isAlone)
    const alone = found.filter(maze => maze?.isAlone && !inFolders.some(({ name }) => name === maze.name))
    return [...inFolders, ...alone].sort((a, b) => a.name < b.name ? -1 : 1)
  }

  async function readMazeOf ({ name, folder, isAlone, bytes, problem }, all) {
    const basePath = baseFor(folder)
    if (problem) return { name, content: null, basePath, hash: '', problem }
    const content = textOf(bytes)
    const others = isAlone ? all.filter(maze => !maze.isAlone && !content.includes(`${maze.name}/`)).map(maze => maze.name) : []
    const lines = [`${sha256(bytes)}  ${name}.json\n`]
    try {
      const images = await imagesIn(folder, others)
      const hashes = await Promise.all(images.map(image => hashOf(path.join(folder, image)).catch(error => {
        throw new Error(`The image ${image} of this maze cannot be read: ${reasonOf(error)}`)
      })))
      images.forEach((image, i) => lines.push(`${hashes[i]}  ${image}\n`))
    } catch (error) {
      return { name, content, basePath, hash: '', problem: error.message }
    }
    return { name, content, basePath, hash: sha256(lines.join('')) }
  }

  async function readExperiment (file, mazes) {
    let bytes
    try {
      bytes = await fs.promises.readFile(path.join(experimentsFolder, file))
    } catch (error) {
      return { file, about: '', maze: null, hash: '', isFalling: false, problem: `The file cannot be read: ${reasonOf(error)}` }
    }
    const source = textOf(bytes)
    let maze = null, problem
    try {
      maze = mazeNamedIn(source)
    } catch (error) {
      problem = error.message
    }
    if (maze !== null) {
      const its = mazes.find(({ name }) => spelt(name) === spelt(maze))
      problem = its ? its.problem : noMaze(maze).message
      maze = its?.name ?? maze
    }
    return { file, about: aboutIn(source, maze), maze, hash: sha256(bytes), isFalling: isFallingIn(source), ...(problem ? { problem } : {}) }
  }

  return {
    async read () {
      const [files, found] = await Promise.all([fs.promises.readdir(experimentsFolder).catch(() => []), findMazes()])
      const mazes = await Promise.all(found.map(maze => readMazeOf(maze, found)))
      const experiments = await Promise.all(files.filter(isExperiment).sort().map(file => readExperiment(file, mazes)))
      return { experiments, mazes }
    }
  }
}

module.exports = { createLibrary, firstSentence, reasonOf, sha256, spelt, textOf }
