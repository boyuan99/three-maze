// Names as people type them (src/designer/app/names.ts).
import { describe, expect, it } from 'vitest'
import { createModel } from '../../../../src/designer/app/model.ts'
import { applyName, idFrom, nameProblem } from '../../../../src/designer/app/names.ts'
import { emptyWorld, addWorld } from '../../../../src/designer/core/worlds.ts'
import type { Ref } from '../../../../src/designer/core/refs.ts'
import { fixture } from '../core/fixture.ts'
import { memoryFiles } from './fakes.ts'

const modelOf = (file = fixture()) => createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after: () => () => {} })

describe('names', () => {
  it('takes what a person means', () => {
    expect(['leftWall', ' left arm wall ', 'left-arm wall (2)', '\u00dcbergang', '2nd', '', '\u5de6\u5899'].map(idFrom))
      .toEqual(['leftWall', 'leftArmWall', 'leftArmWall2', 'Ubergang', '2nd', '', '\u5de6\u5899'])
  })

  it('says why a name cannot be taken', () => {
    const { scope } = modelOf().doc
    const why = (target: Ref, text: string) => nameProblem(scope, target, text)
    expect(why('object:leftWall', 'left wall')).toBe(null)
    expect(why('object:leftWall', 'Right wall')).toBe('There is an object RightWall already')
    expect(why('zone:goalLeft', 'goalRight')).toBe('There is a zone goalRight already')
    expect(why('zone:goalLeft', 'leftWall')).toBe(null)
    expect(why('object:ball', '3rd')).toBe('A name starts with a letter')
    expect(why('object:ball', '\u7403')).toBe('Use only the letters a to z, digits and _')
    expect([why('object:ball', 'b'.repeat(64)), why('object:ball', 'the ball '.repeat(10))]).toEqual([null, 'A name has at most 64 characters'])
    expect(why('object:ball', ' ')).toBe('Enter a name')
    expect(why('spawn:start', 'begin')).toMatch(/Every session starts/)
    expect(why('light:0', 'sun')).toMatch(/no names/)
  })

  it('renames as one step, in the task too, and keeps what was hidden hidden', () => {
    const model = modelOf()
    model.setHidden(['zone:goalLeft', 'object:ball'], true)
    model.setLocked(['zone:goalLeft'], true)
    model.doc.select(['zone:goalLeft'])
    expect(applyName(model, 'zone:goalLeft', 'west goal')).toBe(true)
    expect(Object.keys(model.doc.world.zones!)).toEqual(['westGoal', 'goalRight'])
    expect(Object.keys(model.doc.file.task!.stateMachine.states.run!.on!)).toEqual(['enter:westGoal', 'exit:westGoal'])
    expect(model.doc.selection).toEqual(['zone:westGoal'])
    expect([model.notes.hidden, model.notes.locked]).toEqual([['object:ball', 'zone:westGoal'], ['zone:westGoal']])
    expect(model.doc.undoLabel).toBe('Rename goalLeft')
    expect(applyName(model, 'zone:westGoal', 'goalRight')).toBe(false)
    expect(applyName(model, 'zone:westGoal', 'westGoal')).toBe(true)
    expect(model.doc.undoLabel).toBe('Rename goalLeft')
  })

  it('keeps hidden what is renamed with it in another world', () => {
    const file = fixture()
    file.worlds.second = structuredClone(file.worlds.maze!)
    const model = modelOf(file)
    model.doc.enter('second')
    model.setHidden(['zone:goalLeft'], true)
    model.doc.enter('maze')
    applyName(model, 'zone:goalLeft', 'west goal')
    model.doc.enter('second')
    expect([Object.keys(model.doc.world.zones!)[0], model.isHidden('zone:westGoal')]).toEqual(['westGoal', true])
  })

  it('keeps hidden what cannot be renamed because something else is being dragged', () => {
    const model = modelOf()
    model.setHidden(['object:ball'], true)
    const drag = model.doc.begin('Move')
    expect(() => applyName(model, 'object:ball', 'marble')).toThrow(/gesture/)
    drag.cancel()
    expect([model.notes.hidden, model.isHidden('object:ball')]).toEqual([['object:ball'], true])
  })

  it('stays in the world that is being edited, whichever world gets another name', () => {
    const file = fixture()
    addWorld(file, emptyWorld(), 'open')
    const model = modelOf(file)
    model.doc.enter('open')
    applyName(model, 'world:open', 'dark field')
    expect(model.doc.worldId).toBe('darkField')
    applyName(model, 'world:maze', 'bright maze')
    expect(model.doc.worldId).toBe('darkField')
    expect(model.doc.file.initialWorld).toBe('brightMaze')
    expect(Object.keys(model.doc.file.worlds)).toEqual(['brightMaze', 'darkField'])
  })
})
