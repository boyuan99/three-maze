// The mazes of public/mazes, which the app serves under /mazes/. Any maze put into the folder opens by
// its name; there is no list to extend.
import type { V0SceneConfig } from '../compat/v0/index.ts'

/**
 * Whether a maze can have this name: one path segment, so that it cannot lead out of public/mazes, and
 * not an experiment file's (<name>.experiment.json), which may stand beside a maze's
 */
export const isMazeName = (name: string): boolean => /^[^./\\][^/\\]*$/.test(name) && !name.endsWith('.experiment')

/**
 * The bytes of a JSON file the app serves, or null if there is none. The request asks for JSON only: for a
 * missing file the Vite dev server gives one that takes any type index.html, with status 200.
 */
export async function fetchBytes(url: string): Promise<Uint8Array | null> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

async function fetchJson(url: string): Promise<unknown> {
  const bytes = await fetchBytes(url)
  if (bytes === null) return null
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    throw new Error(`${url} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * A maze by its name: <name>/<name>.json with its assets beside it, or <name>.json, with the base path
 * its asset paths resolve against. readJson gives null for a file that is not there.
 */
export async function loadPublicMaze(name: string, readJson: (url: string) => Promise<unknown> = fetchJson): Promise<V0SceneConfig> {
  if (!isMazeName(name)) throw new Error(`'${name}' is not the name of a maze in public/mazes`)
  const id = encodeURIComponent(name)
  const folder = await readJson(`/mazes/${id}/${id}.json`) as V0SceneConfig | null
  if (folder) return { ...folder, _basePath: `mazes/${id}/` }
  const file = await readJson(`/mazes/${id}.json`) as V0SceneConfig | null
  if (file) return { ...file, _basePath: 'mazes/' }
  throw new Error(`there is no maze '${name}' in public/mazes (neither ${name}/${name}.json nor ${name}.json)`)
}
