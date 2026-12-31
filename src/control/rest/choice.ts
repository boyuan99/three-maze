// What is chosen for this PC in the place of the folder, the port and the output that the experiments of v0.3 and the rig files name. It is one choice
// for all experiments, and the main process keeps it (electron/rigChoice.cjs): this page asks to change it, and shows what comes back. What of it
// holds for an experiment say its description (descriptions.ts) and the rig (rig.ts), which are asked anew after every change. That can take seconds, with
// a disk that sleeps, and a start in between opens what is chosen already: so that stands on the page at once, and what nobody has looked at yet is not
// known (describedWith, rigWith).
import { shallowRef } from 'vue'
import type { ExperimentDescription } from '../../console/sessionLink.js'
import type { Chosen, OwnOfPc, Rig, RigChoice } from '../../electron.d.ts'

const NOT_LOOKED_AT = { isThere: null, canWrite: null, freeBytes: null }
type Names = Record<OwnOfPc, string | null>
type Said = { canChoose?: Partial<Record<OwnOfPc, boolean | null>>, inFile?: Partial<Record<OwnOfPc, string | null>> }

/** What holds with a choice where `names` held before, and what the file has in the place of what is chosen */
function holding(names: Names, { canChoose = {}, inFile = {} }: Said, choice: RigChoice | null | undefined): { held: Names, inFile: Partial<Names> } {
  const held = { ...names }, others: Partial<Names> = {}
  for (const what of Object.keys(names) as OwnOfPc[]) {
    if (!canChoose[what]) continue
    const file = what in inFile ? inFile[what] ?? null : names[what]
    held[what] = choice?.[what] ?? file
    if (held[what] !== file) others[what] = file
  }
  return { held, inFile: others }
}
/** The description of an experiment that was asked for with another choice, as it is with this one */
export function describedWith(description: ExperimentDescription, choice: RigChoice | null | undefined): ExperimentDescription {
  const { port, output, folder } = description, { held, inFile } = holding({ ballPort: port, waterOutput: output, dataFolder: folder.path }, description, choice)
  return { ...description, port: held.ballPort, output: held.waterOutput, folder: held.dataFolder === folder.path ? folder : { path: held.dataFolder, ...NOT_LOOKED_AT }, inFile }
}
/** `names`: what holds on it now (onRig.ts). Whether the rig can be used says the checker again */
export function rigWith(rig: Rig, names: Names, choice: RigChoice | null | undefined): Rig {
  if (!rig.canChoose) return rig
  const { held, inFile } = holding(names, rig, choice), deviceOf = (role: string) => rig.devices.find(one => one.role === role)?.name
  const devices = rig.devices.map((one) => {
    if (names.ballPort && one.name === deviceOf('motion')) return { ...one, what: one.what.replace(`port ${names.ballPort}`, `port ${held.ballPort}`) }
    return names.waterOutput && one.name === deviceOf('reward') ? { ...one, what: `device ${held.waterOutput!.replace('/', ', channel ')}` } : one
  })
  return { ...rig, devices, inFile: inFile as Rig['inFile'], problems: [], ...held.dataFolder !== names.dataFolder && { dataRoot: held.dataFolder!, folder: NOT_LOOKED_AT } }
}

export function createChoice(onChange: () => void) {
  /** undefined until the main process has said it, null if there is none, as in a browser: then nothing can be chosen */
  const now = shallowRef<RigChoice | null | undefined>(window.electron?.getRigChoice ? undefined : null)
  void window.electron?.getRigChoice?.().catch((error: unknown) => {
    console.error('What is chosen for this PC is not known:', error)
    return null
  }).then((choice) => { if (now.value === undefined) now.value = choice })

  /** One for each field in which somebody types a port or an output. It takes what stands there, or resolves to false: that cannot be one */
  const typing = new Set<() => Promise<boolean>>()

  /** Whether it is done, and in words why not, or what else there is to say of it */
  async function take(answer: Promise<Chosen | null> | undefined): Promise<Omit<Chosen, 'choice'>> {
    const { isDone = false, why = '', choice } = await answer?.catch((error: unknown) => {
      console.error('Nothing could be chosen for this PC:', error)
      return null
    }) ?? {}
    if (choice) now.value = choice
    if (isDone) onChange()
    return { isDone, why }
  }
  return {
    now,
    /** A text as somebody has typed it; null: as in the file */
    choose: (what: OwnOfPc, text: string | null) => take(window.electron?.chooseForRig?.(what, text)),
    /** Asks for the folder of the data in a dialog of Windows */
    chooseFolder: () => take(window.electron?.chooseDataFolder?.()),
    typing,
    /** Before something is opened: takes what somebody is still typing. false if that cannot be. Then nothing may start, which would open another port or
     *  output than stands on the page */
    async isTyped(): Promise<boolean> {
      for (const one of typing) if (!await one()) return false
      return true
    }
  }
}
export type Choice = ReturnType<typeof createChoice>
