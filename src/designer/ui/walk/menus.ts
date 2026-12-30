// The menus of the strip: how fast time runs, where to begin again, what the walker does, how fast one
// goes, and what is shown.
import type { Id } from '../../../experiment/types.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { RATES } from '../../walk/clock.ts'
import { RUNNING, WALKING } from '../../walk/hands.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import type { WalkUi } from './useWalk.ts'

/** The shape of the picture: the window's own, or that of a screen. */
const SHAPES = [
  { value: 0, label: 'As the window' }, { value: 16 / 9, label: '16 : 9' }, { value: 16 / 10, label: '16 : 10' },
  { value: 4 / 3, label: '4 : 3' },
] as const

export const rateText = (rate: number): string => `${formatNumber(rate, 2)}\u00d7`
const speedText = (speed: number): string => `${formatNumber(speed, 1)} cm/s`
const percent = (share: number): string => `${Math.round(100 * share)} %`

export const rateMenu = ({ state, setRate }: WalkUi): MenuItem[] => RATES.map(rate => ({
  label: rate === 1 ? 'As fast as it is' : `${rate < 1 ? 'Slower' : 'Faster'}, ${rateText(rate)}`,
  on: state.rate === rate, run: () => setRate(rate),
}))

/** `elsewhere`: the walk began somewhere else than at a start. */
export function beginMenu({ state, worlds, beginIn, watch, act }: WalkUi, elsewhere: boolean): MenuItem[] {
  const starts = worlds.map((world, i) => ({
    label: world, hint: i ? 'being edited' : worlds.length > 1 ? 'first' : '', run: () => beginIn(world),
  }))
  return [
    { label: 'This trial from its start', keys: 'Backspace', disabled: !state.canRepeat, run: () => act('again') },
    { label: 'From the very beginning', keys: 'Home', run: () => act('restart') },
    ...worlds.length > 1 || elsewhere ? ['rule' as const, { title: 'At the start of the world' }, ...starts] : [],
    'rule', { label: 'Watch this walk again', disabled: state.leader === 'recording', run: () => watch() },
    'rule', { label: 'Look at this place in the editor', keys: 'Enter', run: () => act('here') },
  ]
}

/** `has`: whether there is a task, and whether it has trials that can be run in a row. */
export function walkerMenu(
  { walk, state, toggleWalker }: WalkUi, zones: readonly Id[], has: { task: boolean, trials: boolean },
): MenuItem[] {
  const now = walk.value!
  return [
    {
      label: has.task ? 'Runs the task by itself' : 'Goes from zone to zone', keys: 'G', disabled: !has.task && !zones.length,
      on: state.leader === 'walker' && now.walker!.errand?.kind === 'task', run: toggleWalker,
    },
    {
      label: 'Goes to', disabled: !zones.length,
      items: zones.map(zone => ({ label: zone, run: () => now.send({ kind: 'go', to: { zone } }) })),
    },
    'rule',
    {
      label: 'Its speed', hint: speedText(state.walkerPace),
      items: now.hands.paces.map(pace => ({
        label: speedText(pace), on: state.walkerPace === pace, run: () => now.setWalker({ pace }),
      })),
    },
    {
      label: 'Its mistakes', hint: percent(state.mistakes),
      items: [0, 0.1, 0.2, 0.3, 0.5].map(mistakes => ({
        label: mistakes ? `${percent(mistakes)} of the choices` : 'None', on: state.mistakes === mistakes,
        run: () => now.setWalker({ mistakes }),
      })),
    },
    ...has.trials
      ? ['rule' as const, { label: 'Run many trials at once', icon: 'lightning', run: () => { state.trials = true } }] : [],
  ]
}

/** The speed of whoever walks: the walker while it does, else the author. */
export const paceNow = ({ state }: WalkUi): number => (state.leader === 'walker' ? state.walkerPace : state.pace)

export function paceMenu(ui: WalkUi): MenuItem[] {
  const now = ui.walk.value!, { paces } = now.hands
  const hintOf = (pace: number) => (pace === WALKING ? 'a mouse walks' : pace === RUNNING ? 'a mouse runs'
    : pace === paces.at(-1) ? 'top speed of the rig' : '')
  return paces.map(pace => ({
    label: speedText(pace), hint: hintOf(pace), on: paceNow(ui) === pace,
    run() {
      if (ui.state.leader === 'walker') now.setWalker({ pace })
      else ui.setPace(pace)
    },
  }))
}

export function shownMenu({ walk, state }: WalkUi): MenuItem[] {
  const { camera, eyeHeight } = walk.value!.stage.host
  // The picture is as high as the rig's, whatever its shape: what changes is how much one sees to the sides
  const high = camera.fov
  const across = (aspect: number) => Math.round((2 * Math.atan(aspect * Math.tan((high * Math.PI) / 360)) * 180) / Math.PI)
  return [
    { label: 'Zones and their names', keys: 'Z', on: state.zones, run: () => { state.zones = !state.zones } },
    'rule', { title: `Shape of the picture, ${high}\u00b0 high` },
    ...SHAPES.map(({ value, label }) => ({
      label, on: state.shape === value, run: () => { state.shape = value },
      hint: value || !state.shape ? `${across(value || camera.aspect)}\u00b0 across` : '',
    })),
    'rule', { title: `The eye is ${formatNumber(eyeHeight, 2)} cm above the feet, as on the rig` },
  ]
}
