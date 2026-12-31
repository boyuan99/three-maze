// What a state of the control window is (states.ts): `world` is what lies on the pretended PC and how its next session goes; then the page is
// opened, and `then` is what a person does and what the backend tells.
import type { Control } from '../../src/control/control.ts'
import type { World } from './standIn/world.ts'

export interface Hands {
  world: World
  control: Control
  /** Presses what has this data-key, as the mouse does it */
  press(key: string): Promise<void>
  /** Gives it the keyboard, or lets the pointer rest on it until its tooltip is there */
  focus(key: string): Promise<void>
  hover(key: string): Promise<void>
  /** Until what was asked for has arrived; and whether an image has not */
  settle(): Promise<void>
  isLoading(): boolean
}
export interface State {
  group: string
  words: string
  /** The experiments of v1 that there are, by the names of their files in public/experiments */
  designs?: readonly string[]
  /** Before the page is opened */
  world?(world: World): Promise<void> | void
  /** Once it is there */
  then?(hands: Hands): Promise<void> | void
  /** `then` has pressed Look, or has ended a session, and it is the window of that which is to be seen: what a person does there */
  look?(hands: Hands): Promise<void> | void
  results?(hands: Hands): Promise<void> | void
}
