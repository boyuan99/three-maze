// The task side of an experiment (ADR-0002, ADR-0005 F5, F8; plan items TS-12 to TS-14): the
// state-machine interpreter, the interpreter on top of the motion core, and the seeded generator, which
// the compiler expands the trial table with (src/compiler/splitmix64.ts). What they run is the compiled
// task (src/compiler/task.ts, trials.ts). DOM-free, without Rapier.
export * from './coreTask.ts'
export * from './engine.ts'
export { createWorldChanger } from './worlds.ts'
export type { WorldChanger, WorldParts } from './worlds.ts'
export * from '../compiler/splitmix64.ts'
