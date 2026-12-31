// The walker of a rehearsal runs every design that ships (public/experiments), over the link and with a ball that rolls after its words: within
// two minutes it has three rewards.
import { readdirSync, readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ExperimentFile } from '../../../src/experiment/types.ts'
import { rehearse } from './rehearsalHarness.ts'

const FOLDER = new URL('../../../public/experiments/', import.meta.url)
const IDS = readdirSync(FOLDER, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => name)
beforeAll(() => RAPIER.init())

describe('every design that ships', () => {
  it.each(IDS)('%s', (id) => {
    const file: ExperimentFile = JSON.parse(readFileSync(new URL(`${id}/${id}.experiment.json`, FOLDER), 'utf8'))
    const rehearsal = rehearse(file)
    rehearsal.walk(true)
    rehearsal.run(120, () => rehearsal.of('reward').length >= 3)
    expect(rehearsal.wrong).toEqual([])
    const gaveUp = rehearsal.of('walker').filter(({ gave_up }) => gave_up)
    // None of them has a place where it cannot get on; one that had would have to say so
    expect([rehearsal.of('reward').length, gaveUp]).toEqual([3, []])
  })
})
