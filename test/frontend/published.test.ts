// Whoever gets a copy of this repository gets every file of it: none may tell of the PC, the accounts or the private
// papers of the people who write it. A made-up path in a test names a made-up person, one of NOBODY.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, repositoryFiles } from './repositoryFiles.ts'

const NOBODY = ['x', 'somebody', 'someone', 'user', 'name', 'a']
/** What must not stand in any file, images and other binary files included */
const PRIVATE: ReadonlyArray<readonly [what: string, pattern: RegExp]> = [
  ['the folder of a user', new RegExp(String.raw`(?:\b[a-z]:[\\/]+users|(?<![\w.~-])/users|(?<![\w.~-])/home)[\\/]+(?!(?:${NOBODY.join('|')})[\\/])[\w.-]+[\\/]`, 'gi')],
  ['an e-mail address', /\b[a-z0-9][\w.+-]*@(?!example\.)(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|cn|de|uk)\b/gi],
  ['a key', /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}|\bAKIA[0-9A-Z]{16}\b/g],
  ['the name of a PC or of its private network', /\b(?:desktop|laptop)-(?=[a-z0-9]*\d)[a-z0-9]{7}\b|\b[\w-]+\.ts\.net\b/gi],
  ['the data folder of one lab', /virme[n]data/gi],
  ['the private papers of the project', /three-maze[-]notes|paper[-]review/gi]
]
const foundIn = (text: string): string[] => PRIVATE.flatMap(([what, pattern]) => [...text.matchAll(pattern)].map(([words]) => `${what}: ${words}`))

describe('what is given away with the repository', () => {
  it('is searched for what would tell of a person', () => {
    const said = (text: string) => foundIn(text).map(words => words.split(':')[0])
    expect(said(String.raw`C:\Users\maria\data D:\\Users\\li\\x /home/kim/lab /Users/ann/Desktop/`)).toEqual(Array(4).fill('the folder of a user'))
    expect(said('ann.b@' + 'mail.com, desktop' + '-4k7ab2c, rig.tail1.ts' + '.net')).toEqual(['an e-mail address', ...Array(2).fill('the name of a PC or of its private network')])
    expect(said('C:/Users/somebody/x /home/a/very me@example.org @types/three git@v4 src/home/list.ts laptop-battery')).toEqual([])
  })

  it('tells of nobody', () => {
    const own = path.relative(REPO_ROOT, import.meta.filename).replaceAll('\\', '/')
    const found = repositoryFiles().filter(file => file !== own && file !== 'package-lock.json')
      .flatMap(file => foundIn(readFileSync(path.join(REPO_ROOT, file), 'latin1')).map(words => `${file}: ${words}`))
    expect(found).toEqual([])
  })
})
