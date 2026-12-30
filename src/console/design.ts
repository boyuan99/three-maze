// An experiment file of the scene designer (ADR-0005) for whatever shows it in the control window: the live view
// (liveView.ts), a look round it (look.ts) and its picture in a list (preview.ts) take it as `design` where they take a
// maze of v0.3 as `maze`, and designMap.ts is its map.
//
//   const design = { content, basePath, seed, settings }   // the text of the file, or what it says; where its images
//                                                          // begin; and what the session that is shown has of its own
//   const { file, ir } = compiledOf(design)                // throws an error that says in words why it cannot be shown
//
// It is read and compiled as a session does it (src/scenes/v1/sceneInput.ts), and what cannot run is not shown either.
// That happens once for each object: keep it for as long as the experiment is the same, and give it to all of them.
import { compileExperiment } from '../compiler/compileExperiment.ts'
import { sceneOf } from '../compiler/ir.ts'
import type { CompiledExperiment } from '../compiler/ir.ts'
import { parseExperimentText } from '../experiment/parse.ts'
import type { ExperimentFile, Id } from '../experiment/types.ts'

export interface Design {
  /** The text of the experiment file, or its JSON */
  content: string | object
  /**
   * Where the paths of its images begin (src/utils/resolveAssetPath.js): a folder of the app such as
   * 'experiments/linear-track/', the address of one elsewhere (electron/mazeFiles.cjs), or the images themselves, in
   * base64 by their paths
   */
  basePath: string | Readonly<Record<string, string>>
  /** The one that the session has drawn for its trials. Without it they are those of the seed in the file */
  seed?: number
  /** What the operator has chosen for settings before the session; the others are as in the file */
  settings?: Readonly<Record<string, number>>
}

export interface CompiledDesign {
  file: ExperimentFile
  /** With lengths in cm and every default written out; seen from the world in which a session starts */
  ir: CompiledExperiment
}

const known = new WeakMap<Design, CompiledDesign>()

export function compiledOf(design: Design): CompiledDesign {
  let compiled = known.get(design)
  if (!compiled) known.set(design, compiled = compile(design))
  return compiled
}

/** The compiled experiment seen from one of its worlds, by default the one in which a session starts */
export const worldOf = (design: Design, world?: Id): CompiledExperiment => sceneOf(compiledOf(design).ir, world)

function compile({ content, seed, settings }: Design): CompiledDesign {
  const { value, diagnostics: syntax } = typeof content === 'string' ? parseExperimentText(content) : { value: content, diagnostics: [] }
  // The colliders are only drawn here, so no build of Rapier reads them
  const compiled = value === undefined ? null : compileExperiment(value, { rapierVersion: 'none', seed, variables: settings })
  const errors = [...syntax, ...compiled?.diagnostics ?? []].filter(({ severity }) => severity === 'error')
  if (compiled?.ir && !errors.length) return { file: value as ExperimentFile, ir: compiled.ir }
  const what = !compiled ? 'the file is no JSON' : errors.length === 1 ? 'the experiment has an error' : `the experiment has ${errors.length} errors`
  throw new Error(`${what}. ${errors[0]!.message}`)
}
