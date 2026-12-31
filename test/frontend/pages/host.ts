// Mounts pages of the app in Node, without a browser: Vue's renderer on a minimal element tree. A test
// reads the page's text and classes, and clicks. Layout and pictures are not modelled.
//
// The pages come from a build of entry.js with the app's own Vite configuration, because Vitest's Node
// environment compiles a .vue file for server-side rendering, without the render function that a
// mounted page needs. Packages are not built in: the build loads the installed ones.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build, mergeConfig } from 'vite'
import viteConfig from '../../../vite.config.js'

type Pages = typeof import('./entry.js')

const HERE = import.meta.dirname
const REPO_ROOT = path.resolve(HERE, '..', '..', '..')

/** Builds and loads entry.js; remove() deletes the build */
export async function buildPages(): Promise<{ pages: Pages, remove(): void }> {
  // Below node_modules, so that the build finds the packages
  const cache = path.join(REPO_ROOT, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const dir = mkdtempSync(path.join(cache, 'page-tests-'))
  await build(mergeConfig(viteConfig, {
    configFile: false,
    root: REPO_ROOT,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: dir,
      lib: { entry: path.join(HERE, 'entry.js'), formats: ['es'], fileName: () => 'pages.mjs' },
      // Left out: what is imported by the name of a package ('three/...'), not by a path or '@/...'
      rollupOptions: { external: (id: string) => /^(@[\w-]+\/)?[\w-]+(\/|$)/.test(id) }
    }
  }))
  return {
    pages: await import(/* @vite-ignore */ pathToFileURL(path.join(dir, 'pages.mjs')).href) as Pages,
    remove: () => rmSync(dir, { recursive: true, force: true })
  }
}

export interface PageEvent {
  type: string
  target: PageElement
  stopPropagation(): void
  preventDefault(): void
}
type Handler = (event: PageEvent) => unknown

export class PageElement {
  /** The element's name; '#text' and '#comment' for the other nodes */
  readonly tag: string
  text: string
  parentNode: PageElement | null = null
  childNodes: PageElement[] = []
  props: Record<string, unknown> = {}
  style: Record<string, string> = {}
  private listeners: Array<[string, Handler]> = []

  constructor(tag: string, text = '') {
    this.tag = tag
    this.text = text
  }

  // What the pages' own code asks of an element
  addEventListener(type: string, handler: Handler) { this.listeners.push([type, handler]) }
  removeEventListener(type: string, handler: Handler) {
    this.listeners = this.listeners.filter(([t, f]) => t !== type || f !== handler)
  }

  /** Fires an event here and on the elements around it, until a handler stops it */
  fire(type: string, more: Record<string, unknown> = {}) {
    let stopped = false
    const event = { type, target: this, stopPropagation: () => { stopped = true }, preventDefault() {}, ...more }
    for (let e: PageElement | null = this; e && !stopped; e = e.parentNode) {
      for (const [t, handler] of [...e.listeners]) if (t === type) handler(event)
      const own = e.props[`on${type[0]!.toUpperCase()}${type.slice(1)}`]
      for (const handler of [own ?? []].flat() as Handler[]) handler(event)
    }
  }
  click() { if (!this.props.disabled) this.fire('click') }

  all(test: (e: PageElement) => boolean): PageElement[] {
    return this.childNodes.flatMap(e => [...(test(e) ? [e] : []), ...e.all(test)])
  }
  byTag(tag: string) { return this.all(e => e.tag === tag) }
  /** The text as a person reads it: without comments, white space collapsed */
  get textContent(): string {
    const raw = (e: PageElement): string => (e.tag === '#comment' ? '' : e.text) + e.childNodes.map(raw).join('')
    return raw(this).replace(/\s+/g, ' ').trim()
  }
}

/** Vue's createApp for a tree of PageElement: install plugins on the app, then mount it on one */
export const pageRenderer = ({ createRenderer }: Pages) => createRenderer<PageElement, PageElement>({
  createElement: tag => new PageElement(tag),
  createText: text => new PageElement('#text', text),
  createComment: text => new PageElement('#comment', text),
  setText: (node, text) => { node.text = text },
  setElementText: (element, text) => {
    element.childNodes = text ? [Object.assign(new PageElement('#text', text), { parentNode: element })] : []
  },
  insert: (child, parent, anchor) => {
    remove(child)
    parent.childNodes.splice(anchor ? parent.childNodes.indexOf(anchor) : parent.childNodes.length, 0, child)
    child.parentNode = parent
  },
  remove,
  parentNode: node => node.parentNode,
  nextSibling: node => {
    const siblings = node.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(node) + 1] ?? null
  },
  patchProp: (element, key, _previous, next) => {
    if (next === null || next === undefined || next === false) delete element.props[key]
    else element.props[key] = next
  }
})

function remove(node: PageElement) {
  const siblings = node.parentNode?.childNodes
  siblings?.splice(siblings.indexOf(node), 1)
  node.parentNode = null
}
