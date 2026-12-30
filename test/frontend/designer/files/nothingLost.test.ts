// Two people at two designers on one folder, by chance: they open, change, undo, save, save under other names,
// type half a sentence, give up and are cut off, while a third program writes into the same files. Whatever
// the order, what somebody has made is on the disk, in a backup, or was given up on purpose:
//
// - nobody's file is replaced without a question, but by a person who chose its name in the save dialog;
// - 'nothing is unsaved' means that the file has all of it, with its pictures and the places of its states;
//   if the folder has another picture than the one that is shown, that is said;
// - the pictures of a saved experiment stay what they were, whoever saves beside it afterwards;
// - after a crash the last backup is there, whole, and nothing is offered that is saved already.
//
// The seeds are fixed. SEEDS=500 looks at more of them, SEED=17 at one, with all that was done.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DesignerModel } from '../../../../src/designer/app/model.ts'
import type { DraftRecord, Opened, SaveOutcome } from '../../../../src/designer/files/service.ts'
import { readSidecar } from '../../../../src/designer/core/sidecar.ts'
import { assetPaths } from '../../../../src/designer/files/assets.ts'
import { formatExperiment, readExperiment } from '../../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../../src/experiment/index.ts'
import { createDesk, floor, handTimer, nudge, pictured, png } from './desk.ts'
import type { Desk } from './desk.ts'

const FILES = ['lab/a.experiment.json', 'lab/b.experiment.json', 'other/c.experiment.json']
const IMAGE = 'assets/wall.png'
/** A task with one state, which has a place in its drawing. */
const withTask = (file: ExperimentFile): ExperimentFile =>
  ({ ...file, task: { end: { maxDuration: 60 }, stateMachine: { initial: 'run', states: { run: {} } } } })

/** Numbers from 0 to 1, the same ones for the same seed (mulberry32). */
function chance(seed: number): () => number {
  let state = seed
  return () => {
    state = state + 0x6d2b79f5 | 0
    let t = Math.imul(state ^ state >>> 15, 1 | state)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

type Saved = Extract<SaveOutcome, { status: 'saved' }>
/** What there is of somebody's work: the experiment, half a sentence typed over it, where its states stand. */
interface Work { text: string, typed: string | null, states: string }

class Person {
  model!: DesignerModel
  timer!: ReturnType<typeof handTimer>
  /** The draft of the experiment that is open, and what the last backup has of the work; null if it has nothing. */
  draft = ''
  backup: Work | null = null
  /** The text of the file as this person has read or written it last, and of the sidecar beside it. */
  known: string | null = null
  beside: string | null = null
  readonly desk: Desk
  readonly name: string
  private drafts = 0

  constructor(desk: Desk, name: string) {
    this.desk = desk
    this.name = name
    this.sitDown()
  }
  /** At a designer that was just started. */
  sitDown(): void {
    this.timer = handTimer()
    const draftId = () => { this.draft = `${this.name}-draft-${++this.drafts}`; return this.draft }
    this.model = this.desk.designer({ ...this.timer, draftId, file: withTask(floor()) })
    this.backup = null
    this.known = null
  }
  get work(): Work {
    return { text: this.model.text(), typed: this.model.typed, states: JSON.stringify(this.model.sidecar.states) }
  }
  get path(): string | null {
    return this.model.origin.kind === 'file' ? this.model.origin.path : null
  }
}

async function session(seed: number, steps: number, isTold: boolean): Promise<void> {
  const next = chance(seed), number = () => 1 + Math.floor(next() * 99)
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!
  const desk = createDesk(), said: string[] = []
  const people = [new Person(desk, 'ann'), new Person(desk, 'ben')]
  /** Which picture every saved experiment has under which name. */
  const pictures = new Map<string, Map<string, Uint8Array>>()
  /** Every text that was seen on the disk, by its SHA-256: that is all a backup says of the file it belongs to. */
  const texts = new Map<string, string>()
  function onDisk(file: string): string | null {
    if (!fs.existsSync(file)) return null
    const text = fs.readFileSync(file, 'utf8')
    texts.set(createHash('sha256').update(text).digest('hex'), text)
    return text
  }
  const besideOf = (file: string) => file.replace('.experiment.json', '.designer.json')
  const statesIn = (file: string) =>
    JSON.stringify(readSidecar(onDisk(besideOf(file)), readExperiment(onDisk(file)!).file!).states)
  const places = FILES.map(file => desk.at(file)), there = () => places.filter(file => onDisk(file) !== null)
  const draftsNow = async () => new Map((await desk.files.drafts()).map(draft => [draft.id, draft]))

  /** The drafts are written while things go on: waits until this one is as it should be. */
  async function draftIs({ draft: id }: Pick<Person, 'draft'>, wanted: Work | null): Promise<void> {
    const workOf = ({ text, typed = null, sidecar }: DraftRecord): Work =>
      ({ text: formatted(text), typed, states: JSON.stringify(JSON.parse(sidecar).states) })
    for (let tries = 0; ; tries++) {
      const draft = (await draftsNow()).get(id), has = draft ? workOf(draft) : null
      if (JSON.stringify(has) === JSON.stringify(wanted)) return
      if (tries > 100) expect(has, 'the draft').toEqual(wanted)
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  const formatted = (text: string) => formatExperiment(readExperiment(text).file!)

  /** What was saved has its pictures, or it is said which are missing, or are not the ones that this person sees. */
  async function hasPictures({ model }: Person, file: string, { missing, changed }: Saved): Promise<void> {
    const named = new Map<string, Uint8Array>()
    pictures.set(file, named)
    for (const image of assetPaths(readExperiment(onDisk(file)!).file!)) {
      const shown = await model.assets.bytes(image).catch(() => null)
      // Whoever still has a picture writes it, also where somebody has taken it out of the folder
      expect(missing.includes(image), `whether ${image} is missing`).toBe(!shown)
      if (!shown) continue
      const there = fs.readFileSync(path.join(path.dirname(file), image))
      expect(changed!.includes(image), `whether ${image} is said to be another one`).toBe(!there.equals(shown.bytes))
      named.set(image, there)
    }
  }

  async function save(person: Person, as: string | null, force: boolean): Promise<void> {
    const { model } = person, target = as ? desk.at(as) : person.path
    if (as || !target) desk.answers.push(as ?? pick(FILES))
    const chosen = as || !target ? desk.at(desk.answers.at(-1) as string) : target
    const before = onDisk(chosen), { work } = person
    const outcome = as ? await model.saveAs() : await model.save({ force })
    desk.answers.length = 0
    if (outcome.status === 'conflict') {
      expect(before, 'the file that is said to have changed').not.toBe(person.known)
      expect(onDisk(chosen)).toBe(before)
      return
    }
    expect(outcome.status).toBe('saved')
    if (!as && target && !force && before !== null) expect(before, 'what was replaced without a question').toBe(person.known)
    person.known = onDisk(chosen)
    person.beside = onDisk(besideOf(chosen))
    expect(person.known, 'what is on the disk').toBe(model.text())
    if (outcome.status !== 'saved') return
    // Images may be called otherwise now; everything else is as it was
    expect(model.text().replace(/wall[-\d]*\.png/, ''), 'the work').toBe(work.text.replace(/wall[-\d]*\.png/, ''))
    await hasPictures(person, chosen, outcome)
    person.backup = model.typed === null ? null : person.work
    await draftIs(person, person.backup)
  }

  /** As the page does it: what is not saved is saved first, or given up. */
  async function leave(person: Person): Promise<boolean> {
    if (!person.model.unsaved || next() < 0.5) return true
    await save(person, null, false)
    return !person.model.changed
  }

  const DOES: Record<string, (person: Person) => Promise<void> | void> = {
    move: ({ model }) => nudge(model, number()),
    'move again': ({ model }) => nudge(model, number()),
    picture({ model }) {
      const image = model.assets.add(IMAGE, png(number()))
      model.doc.edit('Picture', ({ world }) => {
        const { textures, materials } = pictured('', image).worlds.room!
        Object.assign(world, { textures, materials })
        Object.assign(world.objects[0]!, { material: 'wall' })
      })
    },
    place: ({ model }) => model.placeState('run', next() < 0.2 ? null : [number(), number()]),
    type: ({ model }) => model.keepTyped(next() < 0.4 ? null : `{ half a sentence ${number()}`),
    undo: ({ model }) => { model.doc.undo() },
    redo: ({ model }) => { model.doc.redo() },
    async wait(person) {
      const { model, timer } = person
      timer.run()
      person.backup = model.unsaved ? person.work : null
      await draftIs(person, person.backup)
    },
    save: person => save(person, null, false),
    'save again': person => save(person, null, false),
    'save in any case': person => save(person, null, true),
    async 'go on while it is saved'(person) {
      const { model, path: file, known } = person
      if (!file) return
      const { text } = person.work, before = onDisk(file), saving = model.save()
      nudge(model, number())
      const outcome = await saving
      if (outcome.status !== 'saved') return expect([outcome.status, before === known]).toEqual(['conflict', false])
      person.known = onDisk(file)
      person.beside = onDisk(besideOf(file))
      // What there was when it began, or, if images had to be called otherwise, what there is now
      expect([text, model.text()], 'what is on the disk').toContain(person.known)
      if (model.typed === null) expect(model.unsaved, 'whether the rest is unsaved').toBe(person.known !== model.text())
      await hasPictures(person, file, outcome)
      person.backup = model.unsaved ? person.work : null
      await draftIs(person, person.backup)
    },
    'save as': person => save(person, pick(FILES), false),
    async open(person) {
      const file = pick(there())
      if (!file || !await leave(person)) return
      const given = person.draft
      person.model.open(await desk.files.openPath(file))
      person.known = onDisk(file)
      person.beside = onDisk(besideOf(file))
      person.backup = null
      expect(person.model.unsaved).toBe(false)
      await draftIs({ draft: given }, null)
    },
    async create(person) {
      if (!await leave(person)) return
      person.model.create(withTask(pictured(`New ${number()}`, IMAGE)), { images: { [IMAGE]: png(number()) } })
      person.known = person.backup = null
    },
    async crash(person) {
      const { backup, draft: id } = person
      await draftIs(person, backup)
      desk.crash(person.model)
      person.sitDown()
      const draft = (await draftsNow()).get(id)
      if (!draft || !backup) return
      const opened: Opened | undefined = draft.path && onDisk(draft.path) !== null ? await desk.files.openPath(draft.path) : undefined
      person.model.recover(draft, opened)
      person.draft = id
      expect(person.work, 'what was brought back').toEqual(backup)
      // Saving asks if the file is not the one that this work was done on
      person.known = person.path && texts.get(draft.known!)!
      person.beside = person.path && onDisk(besideOf(person.path))
      const isInFile = !!person.path && onDisk(person.path) === backup.text && statesIn(person.path) === backup.states
      expect(person.model.unsaved, 'whether what was brought back is unsaved').toBe(!isInFile || backup.typed !== null)
      person.backup = person.model.unsaved ? backup : null
      await draftIs(person, person.backup)
    },
    'another program writes'() {
      const file = pick(there())
      if (!file) return
      const experiment = readExperiment(onDisk(file)!).file!
      experiment.meta = { title: `Written elsewhere ${number()}` }
      fs.writeFileSync(file, formatExperiment(experiment))
    },
    'somebody takes a picture out'() {
      const file = pick([...pictures.keys()]), image = file && [...pictures.get(file)!.keys()][0]
      if (!file || !image) return
      fs.rmSync(path.join(path.dirname(file), image), { force: true })
      for (const [other, named] of pictures) if (path.dirname(other) === path.dirname(file)) named.delete(image)
    },
  }

  try {
    for (let step = 0; step < steps; step++) {
      const person = pick(people), what = pick(Object.keys(DOES))
      said.push(`${step} ${person.name}: ${what}`)
      await DOES[what]!(person)
      if (isTold) console.log(said.at(-1), JSON.stringify({ file: person.path, unsaved: person.model.unsaved, name: person.model.name }))
      for (const each of people) {
        const { model, known, path: file } = each
        // Everything was taken back: there is nothing to rescue any more
        if (!model.unsaved) each.backup = null
        if (model.unsaved || !file || onDisk(file) !== known) continue
        expect(known, 'the file of somebody who has nothing unsaved').toBe(model.text())
        // Whoever saves the file after that writes places of his own beside it
        if (onDisk(besideOf(file)) === each.beside) expect(statesIn(file), 'the places beside it').toBe(each.work.states)
      }
      for (const [file, named] of pictures) {
        for (const [image, bytes] of named) {
          const now = path.join(path.dirname(file), image)
          expect(fs.readFileSync(now).equals(bytes), `${image} of ${path.basename(file)}`).toBe(true)
        }
      }
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`seed ${seed}, after\n  ${said.slice(-14).join('\n  ')}\n${reason}`, { cause: error })
  } finally {
    // The last backups are on their way yet, and would find no folder
    for (const person of people) await person.model.forgetDraft().catch(() => {})
    desk.clear()
  }
}

describe('two people, one folder and a program that breaks off', () => {
  const only = process.env.SEED
  const seeds = only ? [Number(only)] : Array.from({ length: Number(process.env.SEEDS ?? 12) }, (_, i) => i + 1)
  it('lose nothing that they have not given up', async () => {
    for (const seed of seeds) await session(seed, 60, !!only)
  }, 600_000)

  it('begin with a floor that can be told from every other', () => {
    // Were two of the texts or pictures of this test the same, it would find nothing
    expect(new Set([1, 2, 3].map(x => Buffer.from(png(x).bytes).toString('hex'))).size).toBe(3)
    expect(formatExperiment(floor('a'))).not.toBe(formatExperiment(floor('b')))
  })
})
