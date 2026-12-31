// The icon of the program (tools/assets/icon.cjs draws it): package.json names its files, and a build without them has Electron's.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { REPO_ROOT } from './repositoryFiles.ts'

const bytes = (file: string) => readFileSync(path.join(REPO_ROOT, file))

it('is there as package.json names it, in every size that Windows shows', () => {
  const { icon, win } = JSON.parse(bytes('package.json').toString()).build
  expect(bytes(icon).readUInt32BE(16)).toBe(1024) // the width of a PNG image
  const ico = bytes(win.icon), sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256)
  expect(sizes).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256])
})
