// What the scene designer knows about a scene beyond its validity (docs/scene-designer.md): the checks,
// the walkable map and the plan drawing. All of it works on the compiled form (src/compiler/ir.ts) and
// runs without a DOM, in the designer, in tests and in tools.
export { DEFAULT_RIG, rigFacts } from './rig.ts'
export type { RigFacts, RigValues } from './rig.ts'
export { lintScene } from './lints.ts'
export { CELL_STATES, walkableMap } from './walkable.ts'
export type { WalkableMap } from './walkable.ts'
export { belongs, planDrawing } from './plan.ts'
export type { PlanDimension, PlanDrawing } from './plan.ts'
export { PLAN_DARK, PLAN_LIGHT, planSvg } from './planSvg.ts'
export type { PlanColors } from './planSvg.ts'
