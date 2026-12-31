// Numbers, times, lengths and names as the control window writes them (src/console/words.ts), in the time zone of the PC
// and with whatever a clock that was set back makes of them.
import { afterEach, describe, expect, it } from 'vitest'
import {
  capital, dayWords, fileOf, folderOf, lasting, listed, lower, megabytes, metres, minutes, plural, portsInWords, shortFile, shortName, signed, since, size, stamp, thousands, timeOf, timeOfLine, times,
  water, when, whenExactly
} from '../../../src/console/words.ts'

const HOUR = 3_600_000
const at = (day: number, hour: number, minute = 0, second = 0, ms = 0) => new Date(2026, 11, day, hour, minute, second, ms).getTime()

describe('numbers', () => {
  it('are counted, grouped, and have a real minus sign but no minus zero', () => {
    expect([plural(1, 'trial'), plural(0, 'trial'), plural(2, 'entry', 'entries')]).toEqual(['1 trial', '0 trials', '2 entries'])
    expect([times(1), times(2), times(7)]).toEqual(['once', 'twice', '7 times'])
    expect([signed(-12.34), signed(19.84), signed(-0.04), signed(-0.6, 0)]).toEqual(['\u221212.3', '19.8', '0.0', '\u22121'])
    expect([999, 1000, 7140, 1234567.4].map(thousands)).toEqual(['999', '1\u202f000', '7\u202f140', '1\u202f234\u202f567'])
    expect([listed([]), listed(['a']), listed(['a', 'b']), listed(['a', 'b', 'c'])]).toEqual(['', 'a', 'a and b', 'a, b and c'])
  })

  it('of lengths, files and water have their units', () => {
    expect([size([40, 200]), metres(0), metres(994), metres(995), metres(123_456)]).toEqual(['40\u202f\u00d7\u202f200', '0.0 m', '9.9 m', '10 m', '1\u202f235 m'])
    expect([megabytes(0), megabytes(1_427_000)]).toEqual(['0.00 MB', '1.43 MB'])
    expect([water(7140), water(7140, 71)]).toEqual(['7\u202f140 ms', '507\u202f\u00b5l'])
  })
})

describe('lengths of time', () => {
  it('are seconds, then minutes, also past an hour', () => {
    expect([0, 999, 12_000, 59_999.9, 60_000, 6_244_000, 3 * HOUR + 71_000].map(minutes)).toEqual(['0:00', '0:00', '0:12', '0:59', '1:00', '104:04', '181:11'])
    expect([0, 8999, 59_999.9, 60_000, 65_000, 90 * 60_000].map(lasting)).toEqual(['0 s', '8 s', '59 s', '1:00 min', '1:05 min', '90:00 min'])
    expect([minutes(4999.9999), lasting(4999.9999)]).toEqual(['0:05', '5 s']) // a sum of fractions
  })

  it('are none, and not less, when a clock was set back', () => {
    expect([minutes(-HOUR), lasting(-HOUR)]).toEqual(['0:00', '0 s'])
    // Since when nobody can say once it lies ahead by more than two clocks differ
    expect([12_000, 0, -5000, -5001, -HOUR].map(ago => since(at(24, 12), at(24, 12) + ago))).toEqual(['0:12', '0:00', '0:00', null, null])
  })
})

describe('moments', () => {
  afterEach(() => { delete process.env.TZ })

  it('are told with or without the seconds, and as the data files are named', () => {
    const one = at(24, 21, 5, 9, 7)
    expect([timeOf(one), timeOf(one, false), timeOfLine(one), stamp(one)]).toEqual(['21:05:09', '21:05', '21:05:09.007', '20261224-210509'])
  })

  it('are of today, of yesterday, or of a day', () => {
    const now = at(24, 21, 30)
    expect([at(24, 0, 1), at(23, 23, 59), at(22, 23, 59)].map(one => when(one, now))).toEqual(['today 00:01', 'yesterday 23:59', '22 Dec'])
    expect([at(23, 23, 59), at(22, 23, 59)].map(one => whenExactly(one, now))).toEqual(['yesterday 23:59', '22 Dec 23:59'])
    // The clock was set back since: it lies ahead
    expect([when(at(25, 9), now), whenExactly(at(25, 9), now)]).toEqual(['25 Dec', '25 Dec 09:00'])
    expect([dayWords(at(24, 9)), dayWords(new Date(2025, 11, 24).getTime(), now), when(new Date(2026, 0, 3).getTime(), now)]).toEqual(['24 Dec', '24 Dec 2025', '3 Jan 2026'])
  })

  it('are of yesterday also when the day had 23 or 25 hours', () => {
    process.env.TZ = 'Europe/Berlin'
    for (const [month, day] of [[2, 29], [9, 25]] as const) { // the clocks change in the night to this day
      const now = new Date(2026, month, day, 23, 50).getTime()
      expect(when(new Date(2026, month, day - 1, 0, 5).getTime(), now)).toBe('yesterday 00:05')
      expect(when(new Date(2026, month, day, 0, 5).getTime(), now)).toBe('today 00:05')
    }
  })

  it('are told in the time zone of the PC', () => {
    const one = Date.UTC(2026, 11, 25, 5, 30, 15)
    const told = ['America/Los_Angeles', 'Asia/Shanghai', 'Asia/Kolkata'].map((zone) => {
      process.env.TZ = zone
      return [timeOf(one), dayWords(one), stamp(one)].join(' ')
    })
    expect(told).toEqual(['21:30:15 24 Dec 20261224-213015', '13:30:15 25 Dec 20261225-133015', '11:00:15 25 Dec 20261225-110015'])
  })
})

describe('names', () => {
  it('of files are told without their folders, and those of experiments without what all have', () => {
    const file = 'D:\\three-maze-data\\hallway04_experiment-20261224-213015.txt'
    expect([fileOf(file), folderOf(file), shortFile(file)]).toEqual(['hallway04_experiment-20261224-213015.txt', 'D:\\three-maze-data', '20261224-213015.txt'])
    expect(shortFile(file.replace('.txt', '.operator.jsonl'))).toBe('\u2026213015.operator.jsonl')
    expect([fileOf('public/mazes/T.json'), folderOf('public/mazes/T.json')]).toEqual(['T.json', 'public/mazes'])
    expect([fileOf(undefined), folderOf(null), shortFile(undefined)]).toEqual(['', '', '']) // no file yet
    expect(['hallway04_experiment.py', 'open_field.py', '\u4e09\u89d2\u8ff7\u5bab_experiment.py'].map(shortName)).toEqual(['hallway04', 'open_field', '\u4e09\u89d2\u8ff7\u5bab'])
  })

  it('stand in a sentence as they are, and a sentence begins with a large letter', () => {
    expect([lower('No samples'), lower('COM3 is gone'), lower(''), capital('the maze moves'), capital('')]).toEqual(['no samples', 'COM3 is gone', '', 'The maze moves', ''])
  })

  it('of ports have what Windows says of them, once', () => {
    expect(portsInWords([])).toBe('no serial port')
    expect(portsInWords([{ name: 'COM4', description: 'USB Serial Device (COM4)' }, { name: 'COM1', description: 'n/a' }, { name: 'COM7' }])).toBe('COM4 (USB Serial Device), COM1 and COM7')
  })
})
