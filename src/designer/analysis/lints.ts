// What a valid scene may still get wrong (docs/scene-designer.md, codes TM410 to TM419, TM501 to TM503
// and TM701): a spawn inside a wall, a zone the agent can never be in, a doorway a hair too narrow,
// an edge it falls off. The limits and their reasons are in docs/movement-and-collision-limits.md.
//
// Rules for the rules:
// - No false alarm on a good scene. A check that cannot tell whether something is meant stays silent
//   or asks the search (./walkable.ts) whether it matters: a zone 5 cm deep against the end wall cannot
//   be skipped, a gap between two pillars bars nothing, an edge above a zone that catches the fall is
//   meant. That is worth more than catching everything, because a list with noise in it is not read.
// - Each message names the object, gives the number found and the limit, and says what to do.
// - A repair is offered only where there is one right one.
import type { CompiledExperiment, Vec2, WorldResult } from '../../compiler/ir.ts'
import { sortDiagnostics } from '../../experiment/diagnostics.ts'
import type { Diagnostic, PatchOperation } from '../../experiment/diagnostics.ts'
import type { Id } from '../../experiment/types.ts'
import { lengthOf, shares, withoutStretches } from './edges.ts'
import type { OpenEdge } from './edges.ts'
import { flickeringFaces, identicalShapes, materialOf } from './faces.ts'
import { clipLine, distanceTo, thicknessOf } from './outline.ts'
import { tightPassages } from './passages.ts'
import type { RigFacts } from './rig.ts'
import { heightAt, outlineBetween, rimOf } from './solids.ts'
import type { Solid, Surface } from './solids.ts'
import { REACHED } from './space.ts'
import { misreadUnit } from './units.ts'
import { explore, searchOf, zonesReached } from './walkable.ts'
import type { Exploration } from './walkable.ts'
import { fileLength, lengthWriter, names, shown } from './words.ts'
import type { LengthWriter } from './words.ts'
import { fallsInto, fits, floorsUnder, hasRoom, shareOver, zoneShape } from './zoneAccess.ts'
import type { ZoneShape } from './zoneAccess.ts'

/** What every check goes by: the world, where the agent gets to in it, and how to say what is wrong. */
interface Context extends Exploration {
  ir: CompiledExperiment
  rig: RigFacts
  /** The place of an object, zone, spawn or material in the experiment file. */
  pointerTo: (kind: 'object' | 'zone' | 'spawn' | 'material', id: Id) => string
  sources: Record<string, string>
  write: LengthWriter
  report: (diagnostic: Diagnostic) => void
}

/**
 * Everything worth saying about one compiled world, errors first; [] for a file that did not compile. That the animal gets
 * to a zone because the world changes around it, one world cannot tell: see reachedLater in src/designer/task/stays.ts.
 */
export function lintScene({ ir, sources }: Pick<WorldResult, 'ir' | 'sources'>, rig: RigFacts): Diagnostic[] {
  if (!ir) return []
  const found: Diagnostic[] = []
  // From every spawn: the task may put the agent at any of them, and a zone in a room of its own is
  // no mistake if one of them is in it
  const spawns = Object.values(ir.world.spawns)
  const search = searchOf(ir.world, rig), { space } = search
  const context: Context = {
    ...search, ir, rig, sources, write: lengthWriter(ir.sourceUnits),
    pointerTo: (kind, id) => sources[`${kind}:${id}`] ?? '', report: diagnostic => found.push(diagnostic),
  }
  lintSpawns(context)
  // As long as a spawn is broken, nothing certain can be said about where the agent gets to; nor in a
  // world so large that it was not searched as closely as the agent is wide
  const runs = space.exact && spawns.length > 0
    && spawns.every(({ position: [x, y, z] }) => space.stateOf(space.land(x, z, y)) === REACHED)
  if (runs) {
    lintZones(context)
    lintEdges(context)
    lintSteps(context)
    lintLedges(context)
  }
  lintShapes(context, runs)
  lintLook(context)
  // Before the rest, most of which follows from a wrong unit
  const unit = misreadUnit(ir, rig, found.some(({ code, severity }) => code === 'TM410' && severity === 'error'))
  if (unit) found.unshift(unit)
  return sortDiagnostics(found)
}

type Fix = Diagnostic['fix']
const replace = (path: string, value: unknown): PatchOperation => ({ op: 'replace', path, value })

// ---- spawns: TM410 ----

function lintSpawns({ ir, rig, space, pointerTo, write, report }: Context): void {
  const falls = ir.world.fall === 'gravity'
  for (const [id, { position: [x, y, z] }] of Object.entries(ir.world.spawns)) {
    const pointer = pointerTo('spawn', id)
    const say = (text: string, solid: Solid | null, fix?: Fix, severity: Diagnostic['severity'] = 'error') => report({
      severity, code: 'TM410', pointer, message: `Spawn point "${id}" ${text}`, fix,
      related: solid ? [pointerTo('object', solid.id)] : [],
    })
    /** Whether a repair would be one: there is a floor, and the agent has room on it. */
    const canStand = (px: number, pz: number, feet: number) =>
      !!space.groundAt(px, pz, feet - 1e-3, feet + 1e-3) && !space.nearestSolid(px, pz, feet, rig.radius - 1e-3)
    const lift = (height: number, label: string): Fix => canStand(x, z, height)
      ? { label, patch: [replace(`${pointer}/position/1`, fileLength(height, ir.sourceUnits))] } : undefined

    // Where the mover looks for the floor: from a step above the feet down to one below (ADR-0001 R4)
    const above = y + rig.stepDown + 1e-3
    const inside = space.solids.find((s) => {
      const outline = s.top > above && s.bottom < above ? outlineBetween(s, above - 1e-6, above + 1e-6) : null
      return outline && distanceTo(outline, x, z) < 0
    })
    if (inside) {
      const { surface, id: name } = inside
      if (surface && distanceTo(surface.outline, x, z) <= 0) {
        const top = heightAt(surface, x, z)
        say(`is inside "${name}": its feet are ${write(top - y)} below the top. Put it on top.`, inside,
          lift(top, `Put it on top of "${name}"`))
      } else say(`is inside "${name}". Move it onto a floor.`, inside)
      continue
    }
    const floor = space.groundAt(x, z, y - rig.stepDown - 1e-3, above)
    if (!floor) {
      const below = space.groundAt(x, z, -Infinity, y)
      if (!below) {
        const effect = falls ? 'falls out of the world' : 'cannot move'
        say(`has no floor under it, so the animal ${effect}. Move it over a floor.`, null)
        continue
      }
      const height = heightAt(below, x, z), name = below.solid.id
      const effect = falls ? 'falls each time it is put there' : 'cannot move there'
      // With gravity the scene runs; the agent only begins with a fall
      say(`is ${write(y - height)} above "${name}", so the animal ${effect}. Put it on the floor.`, below.solid,
        lift(height, `Put it on "${name}"`), falls ? 'warning' : 'error')
      continue
    }
    const feet = heightAt(floor, x, z), close = space.nearestSolid(x, z, feet, rig.radius - 1e-3)
    if (!close) continue
    const { solid, distance } = close, name = solid.id
    if (solid.bottom > feet + rig.step) {
      say(`is under "${name}", which hangs ${write(solid.bottom - feet)} above the floor. The animal needs ${
        write(rig.headroom)}: it would start inside "${name}" and could not move. Move one of them.`, solid)
    } else if (distance <= 0) {
      say(`is inside "${name}", where the animal could not move. Move it onto a free floor.`, solid)
    } else {
      // Off the wall by the shortest way, in whole tenths of a millimetre, if the agent has room there
      const free = space.standNear(x, z, rig.narrowest, floor)
      const [fx, fz] = free ? [free.x, free.z].map(v => Math.round(v * 100) / 100) as Vec2 : [x, z]
      say(`is only ${write(distance)} from "${name}", and the animal's body reaches ${write(rig.radius)}: it would `
        + `start inside "${name}" and could not move. Keep ${write(rig.reach)} away.`, solid,
      free && canStand(fx, fz, feet) ? {
        label: `Move it off "${name}"`, patch: [
          replace(`${pointer}/position/0`, fileLength(fx, ir.sourceUnits)),
          replace(`${pointer}/position/2`, fileLength(fz, ir.sourceUnits)),
        ],
      } : undefined)
    }
  }
}

// ---- zones: TM411, TM412, TM413, and the passages that lead to them: TM416 ----

function lintZones(context: Context): void {
  const { ir, rig, space, pointerTo, write, report } = context
  const reached = new Set(zonesReached(context)), missed: ZoneShape[] = []
  for (const [id, zone] of Object.entries(ir.world.zones)) {
    const pointer = pointerTo('zone', id), shape = zoneShape(zone)
    const say = (code: string, message: string, fix?: Fix) =>
      report({ severity: 'warning', code, pointer, message, fix })
    if (reached.has(id)) {
      const thin = thinnestWay(context, shape)
      if (!thin) continue
      const { size, move, falling } = thin
      say('TM412', falling
        ? `Zone "${id}" is ${write(size)} high, but an animal that falls through it moves ${write(move)} between `
          + `two samples there, so it can miss the zone. Make it at least ${write(move)} high.`
        : `Zone "${id}" is only ${write(size)} deep, but the animal moves up to ${write(move)} between two samples `
          + `(${shown(rig.maxSpeed)} cm/s, ${shown(1 / rig.samplePeriodS)} samples/s), so a fast run can miss it. `
          + `Make it at least ${write(move)} deep.`)
      continue
    }
    // The top of a wall that stands in the zone is no floor for it, unless there is no other; the top
    // of a platform is, though it is in the way too, and more than half the zone lies over it
    const all = floorsUnder(space, shape)
    const isFloor = (s: Surface) => space.isReached(s) || !space.inTheWay.has(s.solid)
    const under = all.some(isFloor) ? all.filter(isFloor) : all
    // Those where the zone point of an agent, at any height a rounded one has, is in the zone
    const fitting = all.filter(s =>
      shape.top >= rimOf(s) + rig.zonePoint && shape.bottom <= s.height + rig.zonePoint)
    const atHeight = fitting.some(s => under.includes(s))
      || fitting.reduce((sum, s) => sum + shareOver(s, shape), 0) > 0.5
    if (under.length && !atHeight) {
      const { message, fix } = wrongHeight(context, id, zone.position[1], shape, under, pointer)
      say('TM411', message, fix)
      continue
    }
    missed.push(shape)
    const reason = !under.length ? 'There is no floor under it.'
      : !hasRoom(space, shape)
          ? `There is no room in it: the animal's middle stays ${write(rig.reach)} off every wall.`
          : `No way leads there. Look for a closed wall, a gap in the floor, a step over ${write(rig.step)}, or a `
            + `passage under ${write(rig.narrowest)} wide or ${write(rig.headroom)} high.`
    const from = Object.keys(ir.world.spawns).length > 1 ? 'any spawn point' : '"start"'
    say('TM413', `The animal cannot get to zone "${id}" from ${from}. ${reason}`)
  }

  for (const { kind, size, solids } of tightPassages(space, missed)) {
    const [pointer, ...related] = solids.map(s => pointerTo('object', s.id)), ids = names(solids.map(s => s.id))
    report({
      severity: 'info', code: 'TM416', pointer: pointer!, related,
      message: kind === 'low'
        ? `The passage under ${ids} is ${write(size)} high, but the animal needs ${write(rig.headroom)}: it cannot `
          + 'get to what lies behind. Raise it, or close the passage.'
        : `The passage between ${ids} is ${write(size)} wide, but the animal needs ${write(rig.narrowest)}: it `
          + 'cannot get to what lies behind. Widen it, or close it.',
    })
  }
}

/** Why a zone lies at the wrong height, and by how much to move it if the floors under it agree. */
function wrongHeight(
  { ir, rig, space, write }: Context, id: Id, middle: number, { top, bottom }: ZoneShape, floors: Surface[],
  pointer: string,
): Pick<Diagnostic, 'message' | 'fix'> {
  const own = floors.filter(s => space.isReached(s)), candidates = own.length ? own : floors
  const off = (surface: Surface) => Math.abs(surface.height - middle)
  const { height, solid: { id: name } } = candidates.reduce((best, s) => (off(s) < off(best) ? s : best))
  const lies = top <= height ? `ends ${write(height - top)} below the top of "${name}"`
    : bottom < height ? `reaches only ${write(top - height)} above "${name}"`
      : `lies from ${shown(bottom - height)} to ${write(top - height)} above "${name}"`
  const message = `The animal can never be in zone "${id}": it is in a zone while the point `
    + `${write(rig.zonePoint)} above its feet is, and this one ${lies}.`
  if (candidates.some(s => Math.abs(s.height - height) > 1e-4)) return { message }
  // Onto the floor; or, if it is too low to hold the point then, with the point in its middle
  const target = height + Math.max(rig.zonePoint, (top - bottom) / 2), by = write(Math.abs(target - middle))
  const verb = target > middle ? 'Raise' : 'Lower'
  return {
    message: `${message} ${verb} it by ${by}.`,
    fix: {
      label: `${verb} the zone by ${by}`,
      patch: [replace(`${pointer}/position/1`, fileLength(target, ir.sourceUnits))],
    },
  }
}

/** A way through a zone: how long it is, and how far the agent moves in the sample that takes it. */
interface Way {
  size: number
  move: number
  falling: boolean
}

/** The shortest way through a zone that the agent can run or fall right through in one sample. */
function thinnestWay({ rig, ir, space, edges }: Context, zone: ZoneShape): Way | null {
  const { outline: { x, z, ux, uz, hu, hv }, bottom, top } = zone
  let best: Way | null = null
  /** The height of the feet at a point the agent gets to, if it would be in the zone's heights there. */
  const feetAt = ([px, pz]: Vec2): number | null => {
    const floor = space.groundAt(px, pz, bottom - rig.zonePoint - 1e-6, top - rig.zonePoint + 1e-6)
    return floor && space.isReachedAt(px, pz, floor) ? heightAt(floor, px, pz) : null
  }
  // Across each of its two sides, on lines half a centimetre apart: the agent gets right before it
  // and right behind it, and nothing stands in between
  for (const [half, side, dx, dz] of [[hu, hv, ux, uz], [hv, hu, -uz, ux]] as const) {
    if (2 * half >= rig.thinnestZone - 1e-6 || (best && best.size <= 2 * half)) continue
    const lines = Math.min(60, Math.max(1, Math.ceil(4 * side)))
    for (let i = 0; i < lines; i++) {
      const off = -side + ((i + 0.5) * 2 * side) / lines, out = half + 0.01
      const cx = x - off * dz, cz = z + off * dx
      const before: Vec2 = [cx - out * dx, cz - out * dz], behind: Vec2 = [cx + out * dx, cz + out * dz]
      const a = feetAt(before), b = feetAt(behind)
      if (a === null || b === null || !space.clearLine(...before, ...behind, Math.max(a, b))) continue
      best = { size: 2 * half, move: rig.thinnestZone, falling: false }
      break
    }
  }
  if (best || floorsUnder(space, zone).some(s => space.isReached(s) && fits(space, zone, s.height))) return best
  // A zone only a falling agent passes: how far it falls in the sample that brings it there
  const g = Math.abs(ir.world.gravity) * rig.samplePeriodS ** 2, size = top - bottom
  for (const edge of edges) {
    if (!fallsInto(space, zone, edge)) continue
    const depth = Math.max(0, edge.height + rig.zonePoint - top)
    const move = g * Math.ceil((Math.sqrt(1 + (8 * depth) / g) - 1) / 2 + 1e-9)
    if (size < move - 1e-6 && (!best || move > best.move)) best = { size, move, falling: true }
  }
  return best
}

// ---- open edges: TM414 ----

function lintEdges({ ir, rig, edges, pointerTo, write, report }: Context): void {
  if (ir.world.fall !== 'gravity') return
  // A zone below the floor tells the task about the fall (ADR-0005 F5): what lies above one is meant
  const nets = Object.values(ir.world.zones).map(zoneShape)
  const open = edges.flatMap((edge) => {
    const under = nets.filter(net => net.top <= edge.height + rig.zonePoint
      && (!edge.below || net.top > edge.below.height + rig.zonePoint))
    return withoutStretches(edge, under.map(net => net.outline), rig.reach)
  })
  // The same floors have the same numbers in every search of a world
  const isReachedIn = ({ space }: Exploration, x: number, z: number, { index }: Surface): boolean =>
    space.isReachedAt(x, z, space.surfaces[index]!)
  const landings: Array<{ after: Exploration, trap: boolean }> = []
  /** Whether an agent that falls there is lost: no way back up, and no zone where it is. */
  const isTrap = ({ below, from, to, out: [ox, oz], floors }: OpenEdge): boolean => {
    if (!below) return true
    const x = (from[0] + to[0]) / 2, z = (from[1] + to[1]) / 2, off = rig.reach + 0.05
    const lx = x + off * ox, lz = z + off * oz
    // Edges that lead down to one place need one look at what follows from there
    const known = landings.find(({ after }) => isReachedIn(after, lx, lz, below))
    if (known) return known.trap
    const after = explore(ir.world, rig, [], { coarse: true, at: [[lx, below.height, lz]] })
    const back = isReachedIn(after, x - 0.01 * ox, z - 0.01 * oz, floors[0]!.surface)
    const trap = !back && zonesReached(after).length === 0
    landings.push({ after, trap })
    return trap
  }
  for (const opening of chains(open.filter(isTrap))) {
    const total = opening.reduce((sum, edge) => sum + lengthOf(edge), 0), { below, height } = opening[0]!
    const floors = shares(opening.flatMap(edge => edge.floors)).map(({ surface }) => surface.solid.id)
    const [pointer, ...related] = floors.map(id => pointerTo('object', id))
    const whose = floors.length > 1 ? 'their edges' : 'its edge'
    const depth = below
      ? `${write(height - below.height)} above "${below.solid.id}", from where no way leads back`
      : 'with nothing below'
    report({
      severity: 'warning', code: 'TM414', pointer: pointer!, related,
      message: `The animal can fall off ${names(floors)}: ${write(total)} of ${whose} are open, ${depth}. Put walls `
        + 'there or a zone below to catch the fall, or let the animal stay at an open edge ("fall": "none").',
    })
  }
}

/** Edges that go on from one another round the corners of the floors, one group per opening. */
function chains(edges: OpenEdge[]): OpenEdge[][] {
  const groups = edges.map(edge => [edge])
  const touch = (a: OpenEdge, b: OpenEdge) => a.below?.height === b.below?.height && [a.from, a.to].some(p =>
    [b.from, b.to].some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05))
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (!groups[i]!.some(a => groups[j]!.some(b => touch(a, b)))) continue
      groups[i]!.push(...groups[j]!)
      groups.splice(j, 1)
      j = i // what has just been joined may touch groups that were looked at before
    }
  }
  return groups
}

// ---- steps and ledges: TM415, TM417 ----

/** A higher block than this, cm, is an obstacle, not a step somebody meant the animal to take. */
const HIGHEST_STEP = 2

function lintSteps({ rig, space, pointerTo, write, report }: Context): void {
  for (const [{ id, surface }, feet] of space.stops) {
    if (!surface || surface.round || space.isReached(surface)) continue
    const { height, outline } = surface, rise = height - feet
    // Only what one could stand on: not a kerb, nor a plinth with a wall on it
    if (rise <= rig.step + 1e-3 || rise > HIGHEST_STEP || thicknessOf(outline) < 2 * rig.narrowest) continue
    const hasRoom = space.placesOn(surface, outline).some((place) => {
      const { x, z } = space.pointOf(place)
      return !space.nearestSolid(x, z, height, rig.narrowest)
    })
    if (!hasRoom) continue
    report({
      severity: 'info', code: 'TM415', pointer: pointerTo('object', id),
      message: `The top of "${id}" is ${write(rise)} above the floor beside it, but the animal climbs at most `
        + `${write(rig.step)}: it meets a wall there. If it should get up, lower the top or put steps of at most `
        + `${write(rig.step)} in front.`,
    })
  }
}

function lintLedges({ ir, rig, space, edges, pointerTo, write, report }: Context): void {
  if (ir.world.fall !== 'gravity') return
  const seen = new Set<string>()
  for (const edge of edges) {
    const length = lengthOf(edge), steps = Math.max(1, Math.ceil(length / 0.5)), [ox, oz] = edge.out
    const dx = (edge.to[0] - edge.from[0]) / length, dz = (edge.to[1] - edge.from[1]) / length
    // The body of an agent that hangs on the edge, its feet a step below the floor
    const lo = edge.height - rig.step + rig.bodyBottom, hi = edge.height - rig.step + rig.headroom
    const near = space.solids.filter(s => s.top > lo && s.bottom < hi)
    const gaps = new Map<Solid, number>()
    for (let i = 0; i < steps; i++) {
      const t = ((i + 0.5) * length) / steps, x = edge.from[0] + t * dx, z = edge.from[1] + t * dz
      let first: Solid | null = null, gap = rig.narrowest - 1e-3
      for (const solid of near) {
        const outline = outlineBetween(solid, lo + 0.02, hi), hit = outline && clipLine(outline, x, z, ox, oz)
        if (hit && hit[1] > 1e-3 && hit[0] < gap) {
          first = solid
          gap = hit[0]
        }
      }
      if (first && gap > rig.reach + 1e-3) gaps.set(first, Math.min(gap, gaps.get(first) ?? Infinity))
    }
    for (const [{ id, index }, gap] of gaps) {
      const floor = edge.floors[0]!.surface.solid, key = `${index} ${floor.index}`
      if (seen.has(key)) continue
      seen.add(key)
      report({
        severity: 'warning', code: 'TM417', pointer: pointerTo('object', id),
        related: [pointerTo('object', floor.id)],
        message: `"${id}" stands ${write(gap)} beyond the edge of "${floor.id}": an animal that walks off there `
          + `hangs in the gap. Move it closer than ${write(rig.reach)}, or farther away than `
          + `${write(rig.narrowest)}.`,
      })
    }
  }
}

// ---- shapes in one place, faces in one plane: TM418, TM419 ----

/** How far a cue panel is moved off the wall it lies on, cm: enough at any distance the display shows. */
const PANEL_GAP = 0.1

function lintShapes({ ir, space, pointerTo, write, report }: Context, runs: boolean): void {
  const { world } = ir, list = world.primitives
  const skip = new Set<string>()
  for (const [later, earlier] of identicalShapes(world)) {
    skip.add(`${earlier} ${later}`)
    const a = list[earlier]!, b = list[later]!, same = a.material === b.material && a.solid === b.solid
    const pointer = pointerTo('object', b.id)
    report({
      severity: 'warning', code: 'TM419', pointer, related: [pointerTo('object', a.id)],
      message: `"${b.id}" and "${a.id}" are the same shape in the same place${
        same ? '' : ', only made differently'}. Remove one of them.`,
      fix: same ? { label: `Remove "${b.id}"`, patch: [{ op: 'remove', path: pointer }] } : undefined,
    })
  }
  for (const { primitives: [later, earlier], normal } of flickeringFaces(world, runs ? space : null, skip)) {
    // A cue panel on a wall is the thing to move, whichever of the two comes first in the file
    const isPanel = (index: number) => list[index]!.shape.kind === 'plane'
    const [moved, stays] = isPanel(earlier) && !isPanel(later) ? [earlier, later] : [later, earlier]
    const { id, position, groups } = list[moved]!, other = list[stays]!.id
    const pointer = pointerTo('object', id), gap = write(PANEL_GAP)
    const advice = isPanel(moved) ? 'Move one of them' : 'Let them meet without overlapping, or move one of them'
    report({
      severity: 'warning', code: 'TM418', pointer, related: [pointerTo('object', other)],
      message: `"${id}" and "${other}" have faces in the same plane, so the picture flickers between them where `
        + `they overlap. ${advice} by ${gap}.`,
      // Within a group its position is the group's business; 'add' also where the file leaves it out
      fix: isPanel(moved) && !groups.length ? {
        label: `Move "${id}" ${gap} off "${other}"`, patch: [{
          op: 'add', path: `${pointer}/position`,
          value: position.map((v, i) => fileLength(v + PANEL_GAP * normal[i]!, ir.sourceUnits)),
        }],
      } : undefined,
    })
  }
}

// ---- materials and lights: TM501, TM502, TM503 ----

function lintLook({ ir: { world }, sources, pointerTo, report }: Context): void {
  const { lights, environment: { skybox }, primitives, materials } = world
  const used = new Set<Id>()
  for (const { material } of primitives) {
    if (material !== null && Object.hasOwn(materials, material)) used.add(material)
  }
  if (!lights.some(light => light.intensity > 0)) {
    for (const id of used) {
      const { shading, emissive } = materials[id]!
      // The sky lights 'standard' materials if it is told to; a material may also give off its own light
      const lit = shading === 'unlit' || (skybox?.lighting && shading === 'standard') || emissive !== '#000000'
      if (!lit) report({
        severity: 'warning', code: 'TM501', pointer: pointerTo('material', id),
        message: `Material "${id}" is drawn black: it shows only what lights shine on (its shading is "${shading}"), `
          + 'and the world has no light. Add a light, or give the material always the same light ("unlit").',
      })
    }
  }
  if (lights.length && primitives.length && primitives.every(p => materialOf(world, p).shading === 'unlit')) {
    const first = sources['light:0'] ?? '', n = lights.length
    const [what, they] = n === 1 ? ['a light', 'it changes'] : [`${n} lights`, 'they change']
    report({
      severity: 'info', code: 'TM502', pointer: first.slice(0, Math.max(0, first.lastIndexOf('/'))),
      message: `The world has ${what}, but every material in use looks the same in any light, so ${they} nothing. `
        + 'Make those matt ("lambert") or glossy ("standard") that should be lit.',
    })
  }
  // The compiled form holds only what is used; the sources name everything the file has
  const named = (kind: string) => Object.entries(sources).filter(([key]) => key.startsWith(`${kind}:`))
    .map(([key, pointer]) => ({ id: key.slice(kind.length + 1), pointer }))
  const idle = named('material').filter(({ id }) => !used.has(id))
  const drawn = new Set([...used].map(id => materials[id]!.texture))
  for (const { id, pointer } of idle) {
    report({
      severity: 'info', code: 'TM503', pointer, message: `No object uses material "${id}".`,
      fix: { label: `Remove material "${id}"`, patch: [{ op: 'remove', path: pointer }] },
    })
  }
  for (const { id, pointer } of named('texture').filter(texture => !drawn.has(texture.id))) {
    report({
      severity: 'info', code: 'TM503', pointer, message: `No object shows texture "${id}".`,
      // An unused material may still name it, which the compiled form does not say
      fix: idle.length ? undefined : { label: `Remove texture "${id}"`, patch: [{ op: 'remove', path: pointer }] },
    })
  }
}
