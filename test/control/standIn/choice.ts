// What is chosen for the pretended PC in the place of the folder, the port and the output that its experiments and rig files name (electron/rigChoice.cjs),
// and what the checker of a rig file makes of it (threemaze/config/describe.py).
import type { OwnOfPc, Rig, RigChoice } from '../../../src/electron.d.ts'

export type Chosen = Record<OwnOfPc, string | null>
export const NOTHING: Chosen = { dataFolder: null, ballPort: null, waterOutput: null }

/** What somebody has typed, as it is kept, or why it cannot be that: only what the hands and the states type */
export function read(what: OwnOfPc, text: string): { value: string } | { why: string } {
  const its = text.trim()
  if (what === 'dataFolder') return { value: its }
  if (what === 'ballPort') return /^com\d+$/i.test(its) ? { value: its.toUpperCase() } : /^\/dev\/\w+$/.test(its) ? { value: its } : { why: 'This is no name of a port, such as COM12 or /dev/ttyUSB0.' }
  return /^\w+\/ao\d+$/.test(its) ? { value: its } : { why: 'An output has the name of its card and that of its channel, such as Dev1/ao0.' }
}
export function choiceOf(chosen: Chosen): RigChoice {
  const { dataFolder, ballPort, waterOutput } = chosen, [device, channel] = waterOutput?.split('/') ?? []
  return { ...chosen, constants: { ...ballPort && { PORT: ballPort }, ...dataFolder && { DATA_DIR: dataFolder }, ...waterOutput && { DAQ_DEVICE: device!, DAQ_CHANNEL: channel! } } }
}

/** The rig of a file, as it holds */
export function asChosen(rig: Rig | null, { dataFolder, ballPort, waterOutput }: Chosen): Rig | null {
  if (!rig?.canChoose) return rig
  const inFile: Rig['inFile'] = {}, port = /^port ([^,]+)/, output = /^device ([^,]+), channel (.+)$/
  const devices = rig.devices.map(({ what, ...one }) => {
    const [, its] = port.exec(what) ?? [], [, card, channel] = output.exec(what) ?? []
    if (ballPort && its && its !== ballPort && one.role === 'motion') {
      inFile.ballPort = its
      return { ...one, what: what.replace(its, ballPort) }
    }
    if (waterOutput && card && `${card}/${channel}` !== waterOutput) {
      inFile.waterOutput = `${card}/${channel}`
      return { ...one, what: `device ${waterOutput.replace('/', ', channel ')}` }
    }
    return { ...one, what }
  })
  const [ball, valve] = ['motion', 'reward'].map(role => port.exec(devices.find(one => one.role === role)?.what ?? '')?.[1]), isShared = ball !== undefined && ball === valve
  const hasOwnFolder = dataFolder !== null && dataFolder !== rig.dataRoot
  if (hasOwnFolder) inFile.dataFolder = rig.dataRoot!
  return {
    ...rig, devices, inFile, ...hasOwnFolder && { dataRoot: dataFolder, folder: { isThere: true, canWrite: true, freeBytes: 730e9 } },
    ...isShared && { problems: [`/devices/valve/port: ${ball} is the port of the device 'ball' as well, and only one of them can have it`] }
  }
}
