// The fields of the form that asks for the animal (src/control/rest/subjectFields.ts): they come from the one list, so that one that the lab adds
// there is in the form, and what the form takes the rig runtime takes, too.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import schema from '../../../schema/subject-v1.schema.json' with { type: 'json' }
import { fieldsOf, inWords, isFarFrom, readField, textOf } from '../../../src/control/rest/subjectFields.ts'
import type { Field, Schema } from '../../../src/control/rest/subjectFields.ts'

const NOW = new Date(2026, 11, 25, 9).getTime(), ROOT = path.resolve(import.meta.dirname, '../../..')
const fields = fieldsOf(schema as Schema), field = (name: string) => fields.find(one => one.name === name)!
const read = (its: Field, typed: string) => { const { value, why } = readField(its, typed, NOW); return why ?? value }

it('stand in the form as they stand in the list, with their units, and for how long an answer holds', () => {
  expect(fields.map(({ name, label, unit, kind, holds, isRequired }) => [name, label, unit, kind, holds, isRequired])).toEqual([
    ['id', 'Animal', '', 'text', 'session', true], ['sex', 'Sex', '', 'choice', 'once', false], ['birth', 'Date of birth', '', 'date', 'once', false],
    ['weight_g', 'Weight', 'g', 'number', 'daily', false], ['notes', 'Notes', '', 'text', 'session', false]
  ])
  expect(field('sex').options).toEqual(['female', 'male', 'unknown'])
})

it('one that the lab adds is there by itself, whatever it asks for', () => {
  const more = {
    required: ['id', 'cage'],
    properties: {
      ...schema.properties, cage: { title: 'Cage', type: 'integer', minimum: 1, maximum: 40, asked: 'once' }, trained: { title: 'Trained', type: 'boolean' }, dose: { enum: [0, 0.5, 1] },
      left: { title: 'Water left in ml', type: 'number', minimum: 0, exclusiveMaximum: 5 }, line: { type: 'string', pattern: '^[A-Z]' }
    }
  }
  const [cage, trained, dose, left, line] = fieldsOf(more as Schema).slice(5) as [Field, Field, Field, Field, Field]
  expect([cage.isRequired, trained.options, dose.label, dose.options, [left.label, left.unit]]).toEqual([true, ['yes', 'no'], 'dose', ['0', '0.5', '1'], ['Water left', 'ml']])
  expect([read(cage, '7'), read(cage, ''), read(cage, '7.5'), read(cage, '0'), read(cage, '41')]).toEqual([7, 'It is missing.', 'It has to be a whole number.', 'It has to be 1 or more.', 'It has to be 40 or less.'])
  expect([read(trained, 'no'), read(dose, '0.5'), read(dose, '2'), read(left, '0 ml'), read(left, '5')]).toEqual([false, 0.5, 'It is none of 0, 0.5, 1.', 0, 'It has to be less than 5.'])
  expect([read(line, 'C57'), read(line, 'c57')]).toEqual(['C57', 'It is not written as it has to be.'])
  expect([true, false, 3.5, 'x', undefined, null].map(textOf)).toEqual(['yes', 'no', '3.5', 'x', '', ''])
})

describe('what somebody types', () => {
  it('is a number with a point or a comma, and with its unit or without', () => {
    expect(['24.3', ' 24,3 ', '24.3g', '24.3 g', '+24', '.5'].map(text => read(field('weight_g'), text))).toEqual([24.3, 24.3, 24.3, 24.3, 24, 0.5])
    expect(['abc', '24.3.1', '2 4', '1e3', '0x10', '24.3 kg', '-'].map(text => read(field('weight_g'), text))).toEqual(Array(7).fill('It is no number.'))
    expect(['0', '-3', '\u22123'].map(text => read(field('weight_g'), text))).toEqual(Array(3).fill('It has to be more than 0.'))
    expect(read(field('weight_g'), '  ')).toBeUndefined()
    expect(inWords(field('weight_g'), 'It is no number.')).toBe('Weight: it is no number.')
  })

  it('is a real day that has been, written with the year first', () => {
    expect(['2026-08-31', '2026-8-31', '2026/08/31', '2026.8.31', '20260831', '2024-02-29'].map(text => read(field('birth'), text))).toEqual([...Array(5).fill('2026-08-31'), '2024-02-29'])
    expect(['31.8.2026', '8/9/2026', 'August', '26-08-31', '2026'].map(text => read(field('birth'), text))).toEqual(Array(5).fill('Write it as year, month and day: 2026-08-31.'))
    expect(['2026-02-31', '2026-13-01', '2025-02-29', '2026-00-10'].map(text => read(field('birth'), text))).toEqual(Array(4).fill('There is no such day.'))
    expect([read(field('birth'), '2026-12-25'), read(field('birth'), '2026-12-26')]).toEqual(['2026-12-25', 'It is still to come.'])
  })

  it('is a name of any letters in one line', () => {
    const names = ['m12', 'O\u2019Hara', 'M/04-17', '\u5c0f\u9f20 3', '#7 (left ear)', 'a'.repeat(100)]
    expect(names.map(text => read(field('id'), text))).toEqual(names)
    for (const text of ['a'.repeat(101), 'm\u00071', 'two\nlines']) expect(read(field('id'), text)).toMatch(/^It has to be a name in one line/)
    // An accent can be written in two ways, and is one letter
    expect(read(field('id'), 'E\u0301va ')).toBe('\u00c9va')
  })

  it('that is far from the last time is often a slip of the hand', () => {
    expect([[243, 24.3], [2.43, 24.3], [24.9, 24.3], [30.3, 24.3], [31, 24.3], [24, undefined], ['x', 24]].map(([value, last]) => isFarFrom(value, last))).toEqual([true, true, false, false, true, false, false])
  })
})

it('what the form takes the rig runtime takes, and what it does not take is wrong there, too, as far as a list can say it', () => {
  const said = [
    { id: 'm12', sex: 'female', birth: '2026-8-31', weight_g: '24,3', notes: ' "quoted" \u5c0f ' }, { id: '\u5c0f\u9f20/3' }, { id: 'O\u2019Hara', weight_g: '.5' },
  ].map(typed => Object.fromEntries(Object.entries(typed).map(([name, text]) => [name, read(field(name), text)])))
  const wrong = [{ id: 'a'.repeat(101) }, { id: 'x', weight_g: 0 }, { id: 'x', birth: '31.8.2026' }, { id: 'x', sex: 'f' }]
  expect(wrong.map(one => Object.entries(one).some(([name, value]) => readField(field(name), String(value), NOW).why))).toEqual([true, true, true, true])
  const folder = mkdtempSync(path.join(tmpdir(), 'subjects-')), file = path.join(folder, 'all.json')
  try {
    writeFileSync(file, JSON.stringify([...said, ...wrong]))
    const code = 'import json,sys;from threemaze.config.subject import *;ok=lambda s:check_subject(s)==s\nout=[]\nfor s in json.load(open(sys.argv[1],encoding="utf-8")):\n  try: out.append(ok(s))\n  except SubjectError: out.append(False)\nprint(json.dumps(out))'
    const python = path.join(ROOT, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
    expect(JSON.parse(execFileSync(python, ['-c', code, file], { cwd: ROOT, encoding: 'utf8' }))).toEqual([true, true, true, false, false, false, false])
  } finally {
    rmSync(folder, { recursive: true })
  }
}, 60_000)
