// Whether a session folder is as the session left it (docs/data-format-v1.md, section 10): by the hashes that
// session.json has of its files, and by what the tables have to be to each other. A session whose runtime was
// killed has no hashes; for it this is all there is.
import fs from 'node:fs'
import path from 'node:path'
import { isWhole, openTable, sha256Of } from './folder.ts'
import type { SessionFolder } from './folder.ts'
import { createStatistics, displacement, isLater } from './recorder.ts'
import { apart, many, shown } from './words.ts'

/** Says what is not as it was, or not as it should be: a sentence or two for each */
export function checkFolder({ dir, record, matrix, experiment }: SessionFolder): string[] {
  const { recording, rig, statistics, devices } = record, files = recording?.files ?? {}
  const found: string[] = []
  if (!experiment.isAsRun) {
    found.push('experiment.json says what it said, but is another file than the one that the session ran: its hash is another.')
  }
  const hashes = { 'rig.json': rig.sha256, ...Object.fromEntries(Object.entries(files).map(([file, { sha256 }]) => [file, sha256])) }
  for (const [file, hash] of Object.entries(hashes)) {
    if (hash === null) continue // it could not be written to its end, which the replay says
    const place = path.join(dir, file)
    if (!fs.existsSync(place)) found.push(`${file} is missing.`)
    else if (sha256Of(place) !== hash) found.push(`${file} has been changed since the session: its hash is not the one in session.json.`)
  }

  const samples = openTable(dir, 'samples.tsv', ['seq', 'dt_us', 'gap', 'd_fwd_cm', 'd_left_cm', 'd_yaw_rad'])
  const poses = openTable(dir, 'pose.tsv', ['seq', 'epoch', 'x_cm', 'z_cm', 'contact'])
  const counts = samples.columns.filter(name => /^raw_\d+_counts$/.test(name))
  const isNumberedByDevice = devices[rig.bindings.motion]?.seq_source !== 'host'
  const counted = createStatistics()
  const countPose = () => counted.pose(poses.number('seq'), poses.number('epoch'), poses.number('x_cm'),
    poses.number('z_cm'), poses.number('contact') === 1)
  let jumps = 0, jump = '', misfits = 0, misfit = '', before: number | null = null, isMore = poses.next()
  while (samples.next()) {
    const seq = samples.number('seq'), gap = samples.number('gap')
    const d = [samples.number('d_fwd_cm'), samples.number('d_left_cm'), samples.number('d_yaw_rad')]
    counted.sample(seq, samples.number('dt_us'), gap, d[0]!, d[1]!)
    for (; isMore && !isLater(poses.number('seq'), seq); isMore = poses.next()) countPose()
    const lost = isNumberedByDevice ? gap : 0
    if (seq !== (before === null ? lost : (before + 1 + lost) >>> 0) && ++jumps === 1) {
      jump = `line ${samples.line}: sample ${seq} comes ${before === null ? 'first' : `after sample ${before}`}, with a gap of ${gap}`
    }
    before = seq
    const raw = counts.map(samples.number), ran = displacement(matrix, raw)
    if (ran.some((way, i) => way !== d[i]) && ++misfits === 1) {
      misfit = `line ${samples.line}: the calibration in rig.json makes ${shown(ran)} of the counts ${shown(raw)}, and not ${shown(d)}`
    }
  }
  for (; isMore; isMore = poses.next()) countPose()

  if (jumps > (recording?.seq_mismatches ?? 0)) found.push(`samples.tsv, ${jump}. ${many(jumps, 'sample does', 'samples do')} not follow the one before.`)
  if (misfits) found.push(`samples.tsv, ${misfit}. It is so in ${many(misfits, 'sample')}.`)
  // A table that lacks lines says less than was counted
  if (statistics && isWhole(record, 'samples.tsv') && isWhole(record, 'pose.tsv')) {
    const differs = apart(statistics, counted.summary(), ['in session.json', 'by the tables'])
    if (differs) found.push(`The statistics are not those of the tables: ${differs}.`)
  }
  return found
}
