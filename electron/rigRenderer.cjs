'use strict'
// The built renderer in rig mode (plan item REN-26): the checkout's dist/ (a production `vite build`:
// production Vue, no HMR client, no file watcher), hashed and served on 127.0.0.1 by Electron's main
// process. electron/main.js uses it in rig mode, and the e2e bench's harness
// (test/e2e/harness/main.cjs) runs main.js's startRigRenderer with it, so the bench and the rig run
// the same artefact the same way.
//
// The files are read into memory once, hashed, and served from that copy: what the hash names is
// exactly what the windows load, even if dist/ is rebuilt while the app runs.
//
// The dist hash (session.json `build.dist_sha256`) is the SHA-256 of a manifest with one line per
// file, "<SHA-256 of the file>  <path>\n" (the format of `sha256sum`), with the paths relative to
// the folder, '/'-separated, in code-unit order. It depends only on the files' paths and bytes, not
// on their times or on where the folder is, so two identical builds have the same hash.
//
// The port is fixed (DEFAULT_RIG_PORT, or THREEMAZE_RIG_PORT): the windows' origin,
// http://127.0.0.1:<port>, is then the same at every start, and with it what the pages keep in
// localStorage (the order of the list, for one). A free port taken at random would give each start a
// new origin and an empty localStorage. If the port is taken, main.js serves on a free one and
// says so (that start does not see what earlier starts kept).
//
// No side effects on require: main.js imports it as an ES module, the harness requires it.
const { execFile } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const http = require('http')
const path = require('path')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
}

/**
 * Rig mode's port: outside the backend's 8765-8775 (electron/main.js, startPythonBackend) and the
 * e2e bench's 8795, and away from Vite's 5173, where a dev server may run on the same computer
 */
const DEFAULT_RIG_PORT = 8785

/** The port to serve on: THREEMAZE_RIG_PORT (an integer, 0 to 65535; 0: a free one) or DEFAULT_RIG_PORT */
function rigRendererPort (env) {
  const text = env.THREEMAZE_RIG_PORT
  if (text === undefined || text === '') return DEFAULT_RIG_PORT
  if (!/^\d{1,5}$/.test(text) || Number(text) > 65535) {
    throw new Error(`THREEMAZE_RIG_PORT=${JSON.stringify(text)} is not a port (an integer from 0 to 65535)`)
  }
  return Number(text)
}

function contentType (file) {
  return TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream'
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

/**
 * Every regular file under root with its bytes: [{ path: 'assets/x.js', data: Buffer }], in
 * code-unit order of the '/'-separated relative paths. Symbolic links are not followed.
 */
async function readTree (root) {
  const files = []
  const walk = async (dir, prefix) => {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(full, rel)
      else if (entry.isFile()) files.push({ path: rel, data: await fs.promises.readFile(full) })
    }
  }
  await walk(root, '')
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** The manifest the dist hash is taken of: "<sha256>  <path>\n" per file, in path order */
function manifestOf (files) {
  return files.map(f => `${sha256(f.data)}  ${f.path}\n`).join('')
}

/** The commit of the checkout that a folder lies in, or null if git cannot tell */
const commitOf = (folder) => new Promise(resolve => {
  execFile('git', ['rev-parse', 'HEAD'], { cwd: folder, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout.trim()))
})

/**
 * Reads a built renderer folder: { root, sha256, commit, files, bytes, manifest, tree }. commit is that of the
 * checkout at this moment: these pages stay as they are, whatever is checked out while the program runs. tree maps
 * each '/'-separated path to its bytes. Throws if the folder has no index.html.
 */
async function loadRendererDir (root) {
  root = path.resolve(root)
  if (!fs.existsSync(path.join(root, 'index.html'))) {
    throw new Error(`no built renderer in ${root} (index.html missing): build it first (npm run rig builds dist/)`)
  }
  const files = await readTree(root)
  const manifest = manifestOf(files)
  return {
    root,
    sha256: sha256(manifest),
    commit: await commitOf(root),
    files: files.length,
    bytes: files.reduce((n, f) => n + f.data.length, 0),
    manifest,
    tree: new Map(files.map(f => [f.path, f.data]))
  }
}

/**
 * Serves a renderer read by loadRendererDir from memory on 127.0.0.1, on port (0, the default: a
 * free one). If that port is taken (EADDRINUSE, or EACCES for a port Windows has reserved) and
 * anyPortIfTaken is set, on a free one instead. GET and HEAD only; a path that ends in '/' serves
 * its index.html. Returns { url, port, portTaken, requests, close() }: portTaken is null, or
 * { port, code } when the port asked for was taken; requests counts what was served.
 */
async function serveRendererDir (renderer, { port = 0, anyPortIfTaken = false } = {}) {
  const counts = { served: 0, not_found: 0, refused: 0 }
  const handle = (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      counts.refused++
      res.writeHead(405).end()
      return
    }
    let rel
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    } catch {
      counts.refused++
      res.writeHead(400).end()
      return
    }
    if (rel.endsWith('/')) rel += 'index.html'
    // Only names of the tree: '..', backslashes and drive letters never match one
    const data = renderer.tree.get(rel.replace(/^\/+/, ''))
    if (!data) {
      counts.not_found++
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found')
      return
    }
    counts.served++
    res.writeHead(200, {
      'Content-Type': contentType(rel),
      'Content-Length': data.length,
      'Cache-Control': 'no-store'
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  }
  const listen = (on) => new Promise((resolve, reject) => {
    const server = http.createServer(handle)
    server.once('error', reject)
    server.listen(on, '127.0.0.1', () => {
      server.off('error', reject)
      resolve(server)
    })
  })
  let server
  let portTaken = null
  try {
    server = await listen(port)
  } catch (error) {
    if (!anyPortIfTaken || port === 0 || (error.code !== 'EADDRINUSE' && error.code !== 'EACCES')) throw error
    portTaken = { port, code: error.code }
    server = await listen(0)
  }
  const served = server.address().port
  return {
    url: `http://127.0.0.1:${served}`,
    port: served,
    portTaken,
    requests: counts,
    close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()) })
  }
}

module.exports = {
  DEFAULT_RIG_PORT, loadRendererDir, serveRendererDir, manifestOf, contentType, rigRendererPort
}
