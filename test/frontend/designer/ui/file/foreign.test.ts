// What the File workspace says about a file that is no experiment: one with slips is put right there,
// one of another version or of another program is only shown.
import { describe, expect, it } from 'vitest'
import { generateExperiment } from '../../../../../src/designer/generators/index.ts'
import { formatExperiment, readExperiment } from '../../../../../src/experiment/index.ts'
import { foreignText } from '../../../../../src/designer/ui/file/foreign.ts'

const TEXT = formatExperiment(generateExperiment('tMaze'))
const about = (text: string) => {
  const { file, diagnostics } = readExperiment(text)
  expect(file).toBeNull()
  return foreignText(text, diagnostics)
}

describe('a file that cannot be read', () => {
  it('is an experiment with slips, however broken it is', () => {
    for (const text of [TEXT.replace('"height"', '"hight"'), TEXT.slice(0, 900), TEXT.replace('"three-maze-experiment"', '"maze"')]) {
      expect(about(text).kind).toBe('slips')
    }
  })

  it('is one of another version', () => {
    expect(about(TEXT.replace(/"version": "[\d.]+"/, '"version": "7.0"')).kind).toBe('version')
  })

  it('is something else, and says what it is where that can be known', () => {
    for (const text of ['{ "name": "app", "version": "0.3.0", "scripts": {} }', 'trial,side\n1,left\n', '[1, 2, 3]']) {
      expect(about(text)).toMatchObject({ kind: 'other', title: 'Not an experiment' })
    }
    expect(about('  \n').message).toBe('The file is empty.')
  })
})
