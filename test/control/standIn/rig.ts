// The pretended rig: the port of the ball and the folder of the data that the experiments name, the serial ports that
// Windows has, and the screens.
export const RIG = {
  folder: 'D:\\three-maze-data', port: 'COM3', output: 'Dev1/ao0', baud: 115200, startLine: '10000,50,10,1',
  /** Samples and frames a second as they should be */
  samples: 20, frames: 60,
}

/** `ports`: null if Windows does not say which it has */
export interface Look { ports: Array<{ name: string, description: string }> | null, canWrite: boolean }
const COM1 = { name: 'COM1', description: 'Communications Port' }
export const LOOKS = {
  good: { ports: [{ name: 'COM3', description: 'USB Serial Device' }, COM1], canWrite: true },
  moved: { ports: [{ name: 'COM4', description: 'USB Serial Device' }, COM1], canWrite: true },
} satisfies Record<string, Look>

/** As electron/screens.cjs tells of them */
const screen = (id: number, name: string, [width, height]: [number, number], [x, y]: [number, number], isOwn = false) => ({
  id, name, isPrimary: isOwn, isOwn, bounds: { x, y, width, height }, displayFrequency: 60, scaleFactor: 1, pixels: { width, height },
})
export type Screen = ReturnType<typeof screen>
const OWN = screen(1, 'LG HDR 4K', [3840, 2160], [0, 0], true)
export const SCREENS = {
  alike: [OWN, screen(2, 'LG HDR 4K', [3840, 2160], [-3840, 0])],
  different: [screen(1, 'Dell U2720Q', [3840, 2160], [0, 0], true), screen(2, 'projector', [1920, 1080], [3840, 540])],
  one: [OWN],
} satisfies Record<string, Screen[]>
