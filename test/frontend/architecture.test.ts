// docs/README.md, the index, docs/architecture.md, the map of the code, and docs/plan-items.md, the meaning
// of the ids, are how whoever is new here finds the way. When something that they name is moved, renamed or
// deleted, or a folder or a page is added, they have to follow. So do the comments and documents that send
// their reader to a section of a README.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { read, REPO_ROOT, repositoryFiles } from './repositoryFiles.ts'

const files = repositoryFiles()
/** A document without its drawings and examples */
const textOf = (file: string) => read(file).replace(/^```[\s\S]*?^```/gm, '')
const page = (name: string) => textOf(`docs/${name}`)
/** What a text has in backticks */
const spans = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map(match => match[1])

const isPath = (word: string) => /^[\w.-]+(?:\/[\w.-]*)+$|^[\w-]+\.(?:ts|js|mjs|cjs|vue|py|ps1)$/.test(word)
/** Whether a file or folder has this path, or its end: the text has then named the folder before */
const isThere = (name: string) => files.some(file =>
  `/${file}`.endsWith(`/${name}`) || `/${file}`.includes(`/${name.replace(/\/$/, '')}/`))

const headingsOf = (file: string) => [...read(file).matchAll(/^#+ (.+?)\s*$/gm)].map(match => match[1])
/** The part of a link that leads to a heading, as GitHub makes it */
const anchorOf = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

it('the files are found in a copy without git too, such as an archive', () => {
  vi.stubEnv('GIT_DIR', path.join(REPO_ROOT, 'no-git-here'))
  const found = new Set(repositoryFiles())
  vi.unstubAllEnvs()
  expect(files.filter(file => !found.has(file))).toEqual([])
})

describe('the pages that show the way', () => {
  it.each(['architecture.md', 'plan-items.md'])('%s names only files and folders that exist', (name) => {
    // Those in a command too, such as `git show 4310070:electron/main.js`
    const named = spans(page(name)).flatMap(span => span.split(/[\s:]+/)).filter(isPath)
    expect(named.length).toBeGreaterThan(50)
    expect(named.filter(word => !isThere(word))).toEqual([])
  })

  it('architecture.md names only functions, messages, threads and settings that the code has', () => {
    const code = files.filter(file => /^(?:src|electron|backend|threemaze)\/.*\.(?:ts|js|cjs|vue|py)$/.test(file)).map(read).join('\n')
    // `reader-<device>`: what stands around the part that differs
    const named = spans(page('architecture.md')).flatMap(span => span.split(/<[^>]*>/))
      .filter(word => /^[\w.:\\-]+$/.test(word) && !isPath(word))
    expect(named.length).toBeGreaterThan(20)
    const wholeWord = (word: string) => new RegExp(`(?<!\\w)${word.replace(/[.\\]/g, '\\$&')}(?!\\w)`)
    expect(named.filter(word => !wholeWord(word).test(code))).toEqual([])
  })

  it('architecture.md has a line for every folder of the code', () => {
    const folders = files.filter(file => file.includes('/')).map((file) => {
      const [top, next, deeper] = file.split('/')
      return ['src', 'test', 'threemaze'].includes(top) && deeper ? `${top}/${next}/` : `${top}/`
    })
    const named = spans(page('architecture.md').split('\n## Folders\n')[1])
    const missing = folders.filter(folder => !named.some(name => name.startsWith(folder) || folder.endsWith(`/${name}`)))
    expect([...new Set(missing)]).toEqual([])
  })

  it('architecture.md names every file of the folders whose files it lists, electron/, backend/src/ and src/console/', () => {
    const named = spans(page('architecture.md')).map(name => path.posix.basename(name))
    const listed = files.filter(file => /^(?:electron|backend\/src|src\/console)\/(?!__init__)[^/]+$/.test(file))
    expect(listed.length).toBeGreaterThan(5)
    expect(listed.filter(file => !named.includes(path.posix.basename(file)))).toEqual([])
  })

  it('README.md lists every page of docs/, but the decision records, which have a list of their own', () => {
    const list = page('README.md').split('\n').filter(line => line.startsWith('- ')).join('\n')
    const pages = files.filter(file => /^docs\/(?!README|adr\/\d).*\.md$/.test(file)).map(file => file.slice('docs/'.length))
    expect(pages.length).toBeGreaterThan(5)
    expect(pages.filter(name => !list.includes(`](${name})`))).toEqual([])
  })
})

it('the links of every document lead to a file, and to a heading that it has', () => {
  // But for those of the decision records, which stay as they were accepted
  const documents = files.filter(file => file.endsWith('.md') && !/^docs\/adr\/\d/.test(file))
  expect(documents).toEqual(expect.arrayContaining(['README.md', 'docs/README.md', 'public/mazes/README.md']))
  const broken = documents.flatMap(document =>
    [...textOf(document).matchAll(/\]\((?!https?:)([^)#\s]*)#?([^)\s]*)\)/g)].filter(([, file, anchor]) => {
      const target = file ? path.posix.join(path.posix.dirname(document), file) : document
      return !existsSync(path.join(REPO_ROOT, target)) || (anchor && !headingsOf(target).some(heading => anchorOf(heading) === anchor))
    }).map(match => `${document}: ${match[0]}`))
  expect(broken).toEqual([])
})

it('a README has the sections that comments and documents name, as in "test/e2e/README.md, Known limits"', () => {
  const missing = files.filter(file => /\.(?:ts|js|mjs|cjs|vue|py|ps1|md|yml|html)$/.test(file)).flatMap((file) => {
    const text = read(file).replace(/\n\s*(?:\/\/|#+|\*)?\s*/g, ' ') // a comment may break the line anywhere
    return [...text.matchAll(/([\w./-]*README\.md)`?, "?(?=[A-Z][a-z])/g)].filter((match) => {
      const named = [match[1], path.posix.join(path.posix.dirname(file), match[1])].filter(name => files.includes(name))
      const after = text.slice(match.index + match[0].length)
      return named.length && !named.some(name => headingsOf(name).some(heading => after.startsWith(heading)))
    }).map(match => `${file}: ${text.slice(match.index).slice(0, 60)}`)
  })
  expect(missing).toEqual([])
})
