// The keys of the control window: which does what, in one table, and the rules by which a press counts. Plain functions
// without the DOM: the window's listener tells them every key, and does what they answer.
//
//   const keys = createKeys()                              // one for the window
//   keys.first(event, { isField, isCovered })              // before every part of the page (capture): those with Ctrl, and
//                                                          // keys that are held down
//   keys.last(event, { isField, isCovered, isRehearsal, isOnButton }, event.defaultPrevented)
//                                                          // after the part that has the focus: the letters, Escape, the
//                                                          // arrows. It has to hear also what that part has used
//   keys.click('water', event.timeStamp)                   // whether a press on the button of a step counts
//
// The answer is null for a key that is not theirs: the browser and the parts of the page have it for themselves. Else it
// is { name, index }, and the listener prevents the default and does what `name` says: a name of KEYS, 'action' with its
// place among those that the experiment offers, 'escape' or 'arrow'. '' is nothing: the key was only held down, or it was
// the same press.
//
// `isField`: what has the focus takes text. `isCovered`: a menu or a dialog lies over the page, whose keys are its own.
// `isRehearsal`: one is running, so the space bar holds it, and the keys that steer it (src/console/drive.js) are no
// typing. Times are those of the events, event.timeStamp: a page that hung hands the presses out late, but each with the
// time at which it was.
//
// The rules:
// - What reaches the animal for good (water, back to start, the experiment's own actions, the end) and what starts
//   something needs Ctrl. Those keys work from everywhere, also from a field: nobody types them as text.
// - The letters act when the key goes down, because a pause that waits is a pause that fails. They do not act in a
//   field, nor with Shift, nor soon after another letter, when somebody types. S right after a P that has paused is
//   meant: pause, and black. N always opens the note: whoever types finds a place there.
// - A key that is held down acts once. The same step again within half a second is the same press, by its key or its
//   button and however often: four quick presses are one drop.
// - A key is what stands on it. Where that is no Latin letter, as on a Russian keyboard, it is what stands there on others.
// - Keys that belong to an input method, such as the Enter that ends a word in Chinese, are no keys here.
export const KEYS = {
  run: 'Ctrl+Enter', end: 'Ctrl+E', endNow: 'Ctrl+Shift+E', water: 'Ctrl+G', back: 'Ctrl+B', pause: 'P', black: 'S', note: 'N', mark: 'M', view: 'V', help: '?',
  settings: 'Ctrl+,', experiments: 'Ctrl+1', serial: 'Ctrl+2', find: 'Ctrl+F'
} as const
export type KeyName = keyof typeof KEYS
/** An action that the experiment offers, by its place among them. Ctrl and a figure alone are the pages, as in a browser */
export const actionKey = (index: number): string => index < 9 ? `Ctrl+Shift+${index + 1}` : ''
/** 'Ctrl G', as it stands under a step */
export const spaced = (keys: string): string => keys.replace(/\+(?=.)/g, ' ')

/** For the list of keys: titles, and under each what a key does and its name. `actions`: those that the experiment offers */
export const keyList = (actions: ReadonlyArray<{ label: string }> = [], isRehearsal = false): Array<{ title: string, lines: Array<[what: string, keys: string]> }> => [
  {
    title: 'Session',
    lines: [
      ['The main button: run, try again, run again', KEYS.run], ['End it: asks first', KEYS.end], ['The answer: end it now', KEYS.endNow],
      ['Give water once', KEYS.water], ['Back to start: the trial goes on', KEYS.back],
      ...(actions.length ? actions.slice(0, 9).map(({ label }, index): [string, string] => [label, actionKey(index)]) : [['What the experiment offers', actionKey(0)] as [string, string]]),
      ['Pause, and go on', KEYS.pause], ['In a pause: the stimulus black, and shown again', KEYS.black], ['Write a note', KEYS.note], ['Set a mark', KEYS.mark],
      ...(isRehearsal ? [['Move the animal, with Shift faster', 'ArrowUp+ArrowLeft+ArrowRight'], ['Pause, in a rehearsal', 'Space']] as Array<[string, string]> : [])
    ]
  },
  {
    title: 'Window',
    lines: [
      ['Experiments; once more: the running session', KEYS.experiments], ['Serial monitor', KEYS.serial],
      ['Find in the list', KEYS.find], ['The first of the settings', KEYS.settings], ['The animal\u2019s view on or off', KEYS.view],
      ['Along a list, a row of words, the trials', 'ArrowUp+ArrowDown'], ['Close a menu, leave a field, no to a question', 'Escape'],
      ['In a test of the valve: close it at once', 'Escape'], ['This list', KEYS.help]
    ]
  },
  // The list hears them itself (src/control/rest/SessionList.vue)
  {
    title: 'A line of the list of sessions',
    lines: [
      ['Its results', 'Enter'], ['Choose it, to do the same to several', 'Space'], ['All of them', 'Ctrl+A'], ['Write a note', 'F2'], ['What else can be done with it', 'Shift+F10'], ['Delete a rehearsal: asks first', 'Delete']
    ]
  }
]

// ---- what a press is ----

/** What is read of a KeyboardEvent */
export interface KeyPress {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat: boolean
  isComposing: boolean
  timeStamp: number
  keyCode?: number
}
export interface Where { isField?: boolean, isCovered?: boolean, isRehearsal?: boolean, isOnButton?: boolean }
export interface KeyAct { name: KeyName | 'action' | 'escape' | 'arrow' | '', index: number }

/** Of letters and signs that an input method makes wide, the usual ones */
function nameOf({ key, code }: KeyPress): string {
  const plain = key.normalize('NFKC')
  if (plain === ' ') return 'Space'
  if (plain.length !== 1) return key
  if (/[a-z]/i.test(plain)) return plain.toUpperCase()
  return /\p{L}/u.test(plain) && /^Key[A-Z]$/.test(code) ? code.at(-1)! : plain
}
const isAlone = ({ ctrlKey, altKey, metaKey }: KeyPress): boolean => !ctrlKey && !altKey && !metaKey

/**
 * 'Ctrl+G' from a key press, as the table writes it. With Ctrl a figure is that figure, whatever sign Shift makes of it.
 * The key of Windows is not Ctrl: Windows G opens a bar for games and must give no water
 */
export function pressed(event: KeyPress): string {
  const { code, ctrlKey, altKey, metaKey, shiftKey } = event, isCommand = !isAlone(event)
  const name = isCommand && /^Digit\d$/.test(code) ? code.at(-1)! : nameOf(event)
  return `${ctrlKey ? 'Ctrl+' : ''}${altKey ? 'Alt+' : ''}${metaKey ? 'Meta+' : ''}${isCommand && shiftKey ? 'Shift+' : ''}${name}`
}

/** Nearer to another letter than this, somebody types, ms. And the same step again as near is the same press */
const TYPING_MS = 500
/** Also of times that go back, or a press would do nothing until the old time has come again */
const isNear = (at: number, last: number): boolean => Math.abs(at - last) < TYPING_MS

/**
 * The letters that work alone. It has to hear every key that goes down outside of a field, without Ctrl or Alt, and
 * answers the letter that shall act, or ''. Only letters, figures, signs and the space bar are typing, not Escape, Tab or
 * an arrow
 */
function createLetters() {
  /** The last one that was typed. `holds`: it was a pause, also an impatient one, and not a letter of a word such as 'oops' */
  let last = { at: -Infinity, holds: false }
  return (event: KeyPress, isRehearsal = false): string => {
    const letter = nameOf(event), { timeStamp: at, code } = event
    if (letter.length !== 1 && letter !== 'Space') return ''
    if (isRehearsal && /^Key[WADC]$/.test(code)) return '' // it steers
    const before = isNear(at, last.at) ? last : null
    last = { at, holds: letter === KEYS.pause ? !event.shiftKey && (!before || before.holds) : isRehearsal && letter === 'Space' }
    if (letter === KEYS.note) return letter
    if (event.shiftKey) return ''
    return !before || (letter === KEYS.black && before.holds) ? letter : ''
  }
}

// ---- what is to be done ----

const ACTS = new Map<string, KeyAct>([
  ...(Object.keys(KEYS) as KeyName[]).map((name): [string, KeyAct] => [KEYS[name], { name, index: -1 }]),
  ...Array.from({ length: 9 }, (_, index): [string, KeyAct] => [actionKey(index), { name: 'action', index }])
])
/** Those of which one press must not make two. Others can be meant twice: Ctrl 1 leads to the page, and then to the session */
const STEPS: ReadonlySet<string> = new Set(['water', 'back', 'action', 'pause', 'black', 'mark'])
const NOTHING: KeyAct = { name: '', index: -1 }
/** What goes on as long as its key is held down. Others would act again and again: Enter on a button presses it each time */
const GOES_ON = /^(?:Arrow|Page|Tab|Backspace|Delete)|^[+-]$/

export function createKeys() {
  const letters = createLetters()
  /** When each step was last asked for, also in vain */
  const askedAt = new Map<string, number>()

  /** Whether it is the same press as the one before */
  function isSame(step: string, at: number): boolean {
    const is = isNear(at, askedAt.get(step) ?? -Infinity)
    if (is) askedAt.set(step, at)
    return is
  }
  function once(act: KeyAct, at: number): KeyAct {
    const step = act.name === 'action' ? `action ${act.index}` : act.name
    if (!STEPS.has(act.name)) return act
    if (isSame(step, at)) return NOTHING
    askedAt.set(step, at)
    return act
  }
  const isNone = ({ key, isComposing, keyCode }: KeyPress, { isCovered }: Where) => isCovered || isComposing || key === 'Process' || keyCode === 229

  return {
    first(event: KeyPress, where: Where = {}): KeyAct | null {
      if (isNone(event, where)) return null
      const { ctrlKey, repeat, key, timeStamp } = event, act = ctrlKey ? ACTS.get(pressed(event)) : undefined
      if (!repeat) return act ? once(act, timeStamp) : null
      if (act) once(act, timeStamp)
      return act || (!ctrlKey && !where.isField && !GOES_ON.test(key)) ? NOTHING : null
    },
    last(event: KeyPress, where: Where = {}, isUsed = false): KeyAct | null {
      if (isNone(event, where) || where.isField || !isAlone(event)) return null
      const name = nameOf(event), letter = letters(event, where.isRehearsal), at = event.timeStamp
      if (isUsed) return null
      if (name === 'Escape') return { name: 'escape', index: -1 }
      if (/^Arrow/.test(name)) return { name: 'arrow', index: -1 }
      if (name === KEYS.help) return ACTS.get(name)!
      if (name === 'Space') return where.isRehearsal && !where.isOnButton ? once(ACTS.get(KEYS.pause)!, at) : null
      const act = ACTS.get(name)
      return act && (letter || isSame(act.name, at)) ? once(act, at) : null
    },
    /** `step`: 'water', 'back', 'pause', 'black', 'mark', or 'action 0' for the first of the experiment's own */
    click(step: string, at: number): boolean {
      if (isSame(step, at)) return false
      askedAt.set(step, at)
      return true
    }
  }
}
