'use strict'
// The images of mazes. A maze names its textures and its sky by paths relative to its own file, which
// may lie anywhere on the disk. The pages come with the files of public/ only, in rig mode and in a
// packaged app with those of the last build. So the main process serves these images itself, under a
// scheme of its own: the folder of a maze gets a base URL, maze://m<16 hex digits>/, which the scene keeps
// as its _basePath (src/utils/resolveAssetPath.js). It is the same in development, rig mode and a packaged
// app, and it stays valid between starts, because loaded scenes are kept (customScenes.json): the table of
// the folders is a file in the user-data folder, too (electron/stores.cjs).
//
// Only the folders of mazes that a person chose in the dialog (main.js, select-maze-file) and those of
// public/mazes (experiments.cjs) are served, only image files in them, and nothing above them.
//
// No side effects on require: main.js registers the scheme and the handler.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const SCHEME = 'maze'

/** What a maze can show: three's TextureLoader takes what the browser decodes, the sky is an EXR */
const TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.bmp': 'image/bmp', '.avif': 'image/avif', '.exr': 'image/x-exr', '.hdr': 'image/vnd.radiance'
}

/** Before the app is ready: the pages fetch from the scheme and draw its images with WebGL */
function registerMazeScheme (protocol) {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
  ])
}

/** Whether a file is an image that a maze can show */
const isImage = (file) => path.extname(file).toLowerCase() in TYPES

/**
 * The folders served, kept in `store` (electron/stores.cjs): id to folder. A stored scene has only the id:
 * without its folder in the table it has lost its images
 */
function createMazeFiles ({ store }) {
  const table = {}
  const kept = new Set() // the ids that are in the store, or on their way there

  let reading = null
  /** Adds what the store has. If it cannot be read now, it is read again when it is needed the next time */
  const read = () => reading ??= store.read().then((stored) => {
    for (const [id, folder] of Object.entries(stored)) {
      if (!/^m[0-9a-f]{16}$/.test(id) || typeof folder !== 'string') continue
      table[id] ??= folder
      kept.add(id)
    }
  }).catch((error) => {
    reading = null
    console.error('The folders of the mazes cannot be read now:', error)
  })

  /** The base URL of a maze's folder, ending in '/': the scene's _basePath */
  function baseFor (folder) {
    const full = path.resolve(folder)
    // A letter first, or a host of digits only would be read as an IPv4 address
    const id = `m${crypto.createHash('sha256').update(full).digest('hex').slice(0, 16)}`
    table[id] = full
    if (!kept.has(id)) {
      kept.add(id)
      store.change(stored => { stored[id] = full })
        .catch(error => console.error('The folder of a maze is not kept:', error))
        .then(isKept => { if (!isKept) kept.delete(id) }) // tried again the next time
    }
    return `${SCHEME}://${id}/`
  }

  /** Answers a request for an image of a served folder */
  async function respond (request) {
    const refuse = (status) => new Response(null, { status, headers: { 'access-control-allow-origin': '*' } })
    let folder, parts
    try {
      const url = new URL(request.url)
      parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (!table[url.hostname]) await read()
      folder = table[url.hostname]
    } catch {
      return refuse(400)
    }
    const type = TYPES[path.extname(parts.at(-1) ?? '').toLowerCase()]
    if (!folder || !type || parts.some(part => part === '..' || /[\\/:\u0000]/.test(part))) return refuse(404)
    const file = path.join(folder, ...parts)
    try {
      // The list of mazes only asks whether an image is there (src/console/mazes.ts): a sky has megabytes
      const isThere = request.method === 'HEAD' && (await fs.promises.stat(file)).isFile()
      // The page is http://127.0.0.1 or file://: another origin, which WebGL and fetch only use with CORS
      return new Response(isThere ? null : await fs.promises.readFile(file), { headers: { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-cache' } })
    } catch {
      return refuse(404)
    }
  }

  return { baseFor, respond, serve: (protocol) => protocol.handle(SCHEME, respond) }
}

module.exports = { SCHEME, registerMazeScheme, createMazeFiles, isImage }
