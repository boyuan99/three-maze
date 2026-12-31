// Which key does what in walk mode: one table for the keyboard (WalkScreen.vue) and for the card that
// explains it (WalkKeys.vue). Keys that move are held, by their place on the keyboard, so that they lie
// under the same fingers on every layout, and Shift beside them makes them fast; the others act once.
import type { Move } from '../../walk/hands.ts'

export const HELD: Readonly<Record<string, Move>> = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back', KeyA: 'left', KeyD: 'right',
  KeyQ: 'turnLeft', ArrowLeft: 'turnLeft', KeyE: 'turnRight', ArrowRight: 'turnRight',
}

export type Act = 'pause' | 'step' | 'slower' | 'faster' | 'restart' | 'again' | 'walker' | 'zones' | 'fold' | 'keys' | 'here'

/** By what the key types, so that they are found where they are written. */
export const PRESSED: Readonly<Record<string, Act | 'leave'>> = {
  ' ': 'pause', '.': 'step', '[': 'slower', ']': 'faster', '-': 'slower', '+': 'faster', '=': 'faster',
  Home: 'restart', F5: 'restart', Backspace: 'again', g: 'walker', z: 'zones', h: 'fold', '?': 'keys', F1: 'keys',
  Enter: 'here', Escape: 'leave',
}

/** The card: what to press, and what it does. `more`: only on the full card. */
export const CARD: ReadonlyArray<{ keys: readonly string[], does: string, more?: boolean }> = [
  { keys: ['W', 'A', 'S', 'D'], does: 'go' },
  { keys: ['Q', 'E'], does: 'turn, or press in the picture and move the mouse' },
  { keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], does: 'go and turn with one hand', more: true },
  { keys: ['Shift'], does: 'run' },
  { keys: ['Space'], does: 'pause' },
  { keys: ['.'], does: 'one sample, in a pause', more: true },
  { keys: ['[', ']'], does: 'slower or faster time', more: true },
  { keys: ['G'], does: 'let the walker run the task' },
  { keys: ['Z'], does: 'show the zones' },
  { keys: ['H'], does: 'fold the strip below', more: true },
  { keys: ['Backspace'], does: 'this trial from its start', more: true },
  { keys: ['Home'], does: 'from the very beginning', more: true },
  { keys: ['Enter'], does: 'look at this place in the editor', more: true },
  { keys: ['?'], does: 'all keys' },
  { keys: ['Escape'], does: 'leave' },
]
