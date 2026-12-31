// What the backend says when something does not work, in words (src/console/failures.ts). The texts are those that
// pyserial 3.5, Python 3.12 and nidaqmx 1.3 have made on Windows, and those of backend/src/.
import { describe, expect, it } from 'vitest'
import { failureOf, isPortLost, shortly, valveTrouble, warningWords } from '../../../src/console/failures.ts'
import { read } from '../repositoryFiles.ts'

const open = (error: string) => `could not open port 'COM3': ${error}`
const BUSY = "PermissionError(13, 'Access is denied.', None, 5)"
const PORTS = [{ name: 'COM4', description: 'USB Serial Device (COM4)' }, { name: 'COM1', description: 'Communications Port (COM1)' }]
const said = (error: string) => {
  const { title, part, value, inFile, help } = failureOf(error, 'COM3', PORTS)
  return [title, part, value, help ?? inFile]
}

describe('a start that failed', () => {
  it.each([
    [open(BUSY), 'COM3 is in use', 'port', 'in use', false],
    [open("PermissionError(13, '\u62d2\u7edd\u8bbf\u95ee\u3002', None, 5)"), 'COM3 is in use', 'port', 'in use', false], // Windows in Chinese
    [`${open(BUSY)}. A Serial Monitor window has this port open: close it there first`, 'COM3 is in use', 'port', 'in use', false],
    [open("FileNotFoundError(2, 'The system cannot find the file specified.', None, 2)"), 'COM3 is not there', 'port', 'not there', 'port'],
    [open("OSError(22, 'The semaphore timeout period has expired.', None, 121)"), 'COM3 does not answer', 'port', 'does not answer', false],
    [open("PermissionError(13, 'A device attached to the system is not functioning.', None, 31)"), 'COM3 does not answer', 'port', 'does not answer', false],
    ["Cannot configure port, something went wrong. Original message: OSError(22, 'The parameter is incorrect.', None, 87)", 'COM3 does not answer', 'port', 'does not answer', false],
    ['Write timeout', 'COM3 does not answer', 'port', 'does not answer', false],
    ["[WinError 3] The system cannot find the path specified: 'D:\\\\'", 'The data folder is not there', 'data', 'not there', 'folder'],
    ["[Errno 2] No such file or directory: 'D:\\\\three-maze-data\\\\hallway04_experiment-20261225-213015.txt'", 'The data folder is not there', 'data', 'not there', 'folder'],
    ["[WinError 53] The network path was not found: '\\\\\\\\nas\\\\share\\\\'", 'The data folder is not there', 'data', 'not there', 'folder'],
    ["[WinError 5] Access is denied: 'D:\\\\three-maze-data'", 'No data can be written', 'data', 'cannot be written to', 'folder'],
    ["[WinError 5] \u62d2\u7edd\u8bbf\u95ee\u3002: 'D:\\\\three-maze-data'", 'No data can be written', 'data', 'cannot be written to', 'folder'],
    // A damaged disk, a server that cannot be reached, a locked drive, a folder that cannot have this name
    ["[WinError 1117] The request could not be performed because of an I/O device error: 'D:\\\\three-maze-data'", 'No data can be written', 'data', 'cannot be used', 'folder'],
    ["[WinError 1231] Die Netzwerkadresse ist nicht erreichbar: '\\\\\\\\nas\\\\share\\\\'", 'No data can be written', 'data', 'cannot be used', 'folder'],
    ["[WinError -2144272384] This drive is locked by BitLocker Drive Encryption: 'E:\\\\three-maze-data'", 'No data can be written', 'data', 'cannot be used', 'folder'],
    ["[Errno 22] Invalid argument: 'D:\\\\a|b\\\\hallway04_experiment-20261225-213015.txt'", 'No data can be written', 'data', 'cannot be used', 'folder'],
    ['[Errno 28] No space left on device', 'The disk is full', 'data', 'the disk is full', 'folder'],
    ["[WinError 112] Es steht nicht genug Speicherplatz auf dem Datentr\u00e4ger zur Verf\u00fcgung: 'D:\\\\three-maze-data'", 'The disk is full', 'data', 'the disk is full', 'folder'],
    ['Request timeout: experiment_register', 'It did not start in time', null, '', false],
    ['The backend did not answer: connection to ws://127.0.0.1:8765 refused', 'It did not start', null, '', false],
    ['The Python backend does not answer', 'It did not start', null, '', false],
    ['Backend is shutting down', 'It did not start', null, '', false],
    ['The backend stopped during this session and was started again. The data file has what was written until then.', 'It did not start', null, '', false],
    ['Connection closed', 'It did not start', null, '', false],
    ['The backend is still busy with the start before this one', 'It did not start', null, '', false],
    ['The window was closed before its page was loaded.', 'It did not start', 'stimulus', 'closed', false],
    ['The page of the window could not be loaded (ERR_FILE_NOT_FOUND).', 'It did not start', 'stimulus', 'did not open', false],
    ['The window could not be opened: no answer', 'It did not start', 'stimulus', 'did not open', false],
    ['The window of the stimulus did not open', 'It did not start', 'stimulus', 'did not open', false],
    ['This is no longer on the list.', 'It did not start', null, '', false],
    ['hallway04 runs in Hallway02 now, and no longer in Hallway04. Start it again if that is right.', 'It did not start', null, '', false],
    ['The window of a session is open already (hallway04_experiment.py). Close it first.', 'Another one still runs', null, '', false],
    ['Another experiment is already active', 'Another one still runs', null, '', false],
    ['A rehearsal is still running: close its window first', 'Another one still runs', null, '', false],
    ['Experiment was stopped while it was loading', 'It did not start', 'stimulus', 'closed', false],
    ['The stimulus window was closed during the start', 'It did not start', 'stimulus', 'closed', false],
    ['This experiment cannot be rehearsed: x.py imports serial in line 12, and could open a device with it.', 'It cannot be rehearsed', null, '', true],
    ['x.py cannot be rehearsed: it does not build on backend/src/hallway_base.py but brings its own code', 'It cannot be rehearsed', null, '', true],
    ['initialize() of the experiment is still not over after 25 s. If it waits for the Teensy: the stand-in for it gives no answer', 'It cannot be rehearsed', null, '', true],
    ['Experiment file not found: hallway09_experiment.py', 'Its file is not there', null, '', false],
    ['No experiment found in x.py: it needs a class of its own with the methods initialize, get_state and terminate', 'It is no experiment', null, '', true],
    ['The stand-in for the serial port has no flush: it does only what backend/src/hallway_base.py needs of a serial port', 'It cannot be rehearsed', null, '', true],
    ['In a rehearsal nothing opens the serial port or the valve. The stand-ins for them serve the experiment itself, not another one that it starts', 'It cannot be rehearsed', null, '', true],
    ["old.py builds on ExperimentBase or sets HARDWARE_MODE to 'managed' or 'autonomous', which three-maze can no longer run. Build its class on HallwayExperiment", 'It is of an older kind', null, '', true],
    ['Experiments run in the program three-maze, not in a browser.', 'It did not start', null, '', false],
    ['It cannot begin with these settings. Reward: from 40 to 300 ms, not 500', 'It did not start', null, '', false],
    ["NameError in x.py, line 24: name 'TRIAL_END' is not defined", 'It did not start', null, '', true],
    ["SerialException in x.py, line 30: could not open port 'COM3': FileNotFoundError(2, 'x', None, 2)", 'COM3 is not there', 'port', 'not there', true], // by code of its own
    ['SerialTimeoutException in x.py, line 30: Write timeout', 'COM3 does not answer', 'port', 'does not answer', false],
    ["FileNotFoundError in x.py, line 31: [WinError 3] The system cannot find the path specified: 'D:\\\\'", 'The data folder is not there', 'data', 'not there', true],
    ["name 'TRIAL_END' is not defined", 'It did not start', null, '', true],
    ['invalid syntax (experiments/hallway04_experiment.py, line 24)', 'It did not start', null, '', true]
  ])('%s', (error, ...told) => {
    expect(said(error)).toEqual(told)
  })

  it('says where another port or folder is chosen: on the page, unless the file opens something with a line of its own', () => {
    const missing = open("FileNotFoundError(2, 'x', None, 2)"), gone = "[WinError 3] The system cannot find the path specified: 'D:\\\\'"
    const adviceOf = (error: string) => failureOf(error, 'COM3', PORTS).advice
    expect([missing, gone].map(adviceOf)).toEqual([
      'Is the Teensy\u2019s cable in? If it has another port now, choose it on the page of the experiment, beside Ball.', 'Is its disk there? For another folder, choose it on the page of the experiment, beside Data.'
    ])
    expect([`SerialException in x.py, line 30: ${missing}`, `FileNotFoundError in x.py, line 31: ${gone}`].map(adviceOf)).toEqual([
      'Is the Teensy\u2019s cable in? If it has another port now, change it in the experiment\u2019s file.', 'Is its disk there? For another folder, change it in the experiment\u2019s file.'
    ])
  })

  it('has one piece of advice, and says what Windows has or who has the port', () => {
    const missing = failureOf(open("FileNotFoundError(2, 'x', None, 2)"), null, PORTS)
    expect([missing.title, missing.more]).toEqual(['COM3 is not there', 'Windows has COM4 (USB Serial Device) and COM1 (Communications Port)'])
    expect(failureOf(open("FileNotFoundError(2, 'x', None, 2)"), null).more).toBe('Windows has no serial port')
    expect(failureOf(open("FileNotFoundError(2, 'x', None, 2)"), null, null).more).toBe('') // nobody knows which it has
    expect(failureOf(open(BUSY)).more).toBe('by another program')
    expect(failureOf(`${open(BUSY)}. The running experiment has this port open`).more).toBe('by the session that runs')
    expect(failureOf(`${open(BUSY)}. A Serial Monitor window has this port open: close it there first`).more).toBe('by a window of the serial monitor')
    expect(failureOf('Write timeout').title).toBe('The port does not answer')
    expect(failureOf("[WinError 5] Access is denied: 'D:\\\\three-maze-data'").more).toBe('D:\\three-maze-data')
    expect(failureOf('Experiment file not found: hallway09_experiment.py').advice).toBe('hallway09_experiment.py is no longer in the folder of the experiments.')
    expect(failureOf('A rehearsal is still running: close its window first').advice).toMatch(/^A rehearsal is still open/)
    expect(failureOf('The window of a rehearsal is open already (x.py). Close it first.').advice).toMatch(/^A rehearsal is still open/)
    expect(failureOf('The window of a session is open already (x.py). Close it first.').advice).toMatch(/^Another session is still open/)
    // What Python cannot read says little by itself
    for (const text of ["(unicode error) 'utf-8' codec can't decode byte 0xc5 in position 0: invalid continuation byte (x.py, line 1)", 'source code string cannot contain null bytes']) {
      expect(failureOf(text)).toMatchObject({ inFile: true, advice: 'The experiment\u2019s file is not saved as UTF-8. Save it so in the editor, then try again.' })
    }
    expect(failureOf("(unicode error) 'unicodeescape' codec can't decode bytes in position 2-3: truncated \\UXXXXXXXX escape (x.py, line 4)"))
      .toMatchObject({ inFile: true, advice: 'A folder in the experiment\u2019s file needs an r before its quotes, as in r"D:\\Data". Put it there, then try again.' })
    // A text that names a port goes by that, and not by the one that the experiment names
    expect(failureOf("could not open port 'COM7': PermissionError(13, 'x', None, 5)", 'COM3').title).toBe('COM7 is in use')
  })

  it('with a line of the experiment\u2019s file is a mistake there, whatever the words of the error are', () => {
    for (const words of ['', ": 'gate'", ': The lamp does not answer', ": [Errno 2] No such file or directory: 'params.json'", ': The pump is still running', ': cannot be rehearsed\nat all']) {
      expect(failureOf(`RuntimeError in helper.py, line 7${words}`), words).toMatchObject({
        title: 'It did not start', part: null, inFile: true, advice: 'The line below says what is wrong in the experiment\u2019s file, and where. Mend it, then try again.'
      })
    }
    expect(read('backend/src/experiment_loader.py')).toContain('{type(error).__name__} in {os.path.basename(place[0])}, line {place[1]}')
  })

  it('that nobody knows is no guess: the title says only that it did not start, and the text stands below', () => {
    const { title, advice, part, inFile } = failureOf('KeyError: gate')
    expect([title, part, inFile]).toEqual(['It did not start', null, true])
    expect(advice).toBe('The line below is what the backend says of it. Often that is a mistake in the experiment\u2019s file.')
    // An experiment's own files are not the data: their errors are its own
    expect(said("[Errno 2] No such file or directory: 'params.json'")).toEqual(['It did not start', null, '', true])
    expect(said("[Errno 13] Permission denied: 'params.json'")).toEqual(['It did not start', null, '', true])
    expect(said('[WinError 5] Access is denied')).toEqual(['It did not start', null, '', true])
    expect([failureOf('').title, failureOf('').advice]).toEqual(['It did not start', 'The backend does not say why. Often that is a mistake in the experiment\u2019s file.'])
  })

  it('knows the texts that the backend and the program have in their code', () => {
    const code = ['main', 'experiment_loader', 'rehearsal', 'operator_console'].map(name => read(`backend/src/${name}.py`)).join('\n').replace(/"\s*\n\s*f?"/g, '')
    const program = ['electron/sceneWindows.cjs', 'src/stores/library.ts'].map(read).join('\n')
    for (const text of ['is open already (', 'The window was closed before its page was loaded.', 'The page of the window could not be loaded (', 'The window could not be opened: ', 'This is no longer on the list.', 'Start it again if that is right.', 'not in a browser.']) {
      expect(program, text).toContain(text)
    }
    for (const text of [
      'The stand-in for the ',
      'Backend is shutting down', 'A rehearsal is still running: close its window first', 'Another experiment is already active', 'Experiment was stopped while it was loading',
      'A Serial Monitor window has this port open', 'The running experiment has this port open', 'Experiment file not found: ', 'No experiment found in ', 'This experiment cannot be rehearsed: ',
      ' cannot be rehearsed: ', 'builds on ExperimentBase', 'is still not over after', 'In a rehearsal nothing opens', 'It cannot begin with these settings'
    ]) expect(code, text).toContain(text)
  })
})

describe('a port that was open', () => {
  const GONE = "ClearCommError failed (PermissionError(13, 'The device does not recognize the command.', None, 22))"
  it('is gone when a call of Windows on it fails, and not in use by another program', () => {
    expect(said(GONE)).toEqual(['COM3 is gone', 'port', 'gone', false])
    expect(said("GetOverlappedResult failed (PermissionError(13, 'Access is denied.', None, 5))")).toEqual(['COM3 is gone', 'port', 'gone', false])
    expect([isPortLost(`Serial read error: ${GONE}`), isPortLost("Serial read error: 'utf-8' codec can't decode byte 0xff in position 0: invalid start byte"), isPortLost(GONE)])
      .toEqual([true, false, false])
  })
})

describe('a valve that does not answer', () => {
  it.each([
    ['Device identifier is invalid.\nDevice Specified: Dev1\nSuggested Device(s): Dev2\n\nStatus Code: -200220', 'The card Dev1 does not answer: is it plugged in and switched on?'],
    ['Device cannot be accessed.  Possible causes: ...\n\nStatus Code: -201003', 'The card does not answer: is it plugged in and switched on?'],
    ['The specified resource is reserved. The operation could not be completed as specified.\nTask Name: _unnamedTask<0>\n\nStatus Code: -50103',
      'Another program has the card. Close it there, then start again.'],
    // German and Chinese: the words are other ones, the number is the same
    ['Ger\u00e4tekennung ist ung\u00fcltig.\nAngegebenes Ger\u00e4t: Dev1\n\nStatuscode: -200220', 'The card does not answer: is it plugged in and switched on?'],
    ['\u8bbe\u5907\u6807\u8bc6\u7b26\u65e0\u6548\u3002\n\n\u72b6\u6001\u4ee3\u7801: -200220', 'The card does not answer: is it plugged in and switched on?'],
    // Pulled out while the session runs
    ['Task was aborted during execution, or the device was removed from the system.\n\nStatus Code: -88709', 'The card does not answer: is it plugged in and switched on?'],
    ['Physical channel specified does not exist on this device.\nDevice: Dev1\nPhysical Channel Name: ao5\n\nStatus Code: -200170',
      'The card has no such output: choose another one on the page of the experiment, beside Water.'],
    ['Attempted writing analog data that is too large or too small.\nRequested Value: 6.0\n\nStatus Code: -200561', 'The card does not give so many volts: change WATER_VOLTAGE in the experiment\u2019s file.'],
    ["No module named 'nidaqmx'", 'The Python package nidaqmx is not installed on this PC.'],
    ['Could not find an installation of NI-DAQmx. Please ensure that NI-DAQmx is installed on this machine', 'NI-DAQmx is not installed on this PC.'],
    ['Something else', '']
  ])('%s', (reason, words) => {
    expect(valveTrouble(reason)).toBe(words)
  })
})

it('warnings of the backend have room in a line of the list of events', () => {
  expect(warningWords("Serial read error: ClearCommError failed (PermissionError(13, 'x', None, 22))", 'COM3')).toBe('COM3 is gone: its cable was pulled out, or the Teensy has started anew')
  expect(warningWords('DAQ not available: Device identifier is invalid.\nDevice Specified: Dev1\n\nStatus Code: -200220', 'COM3'))
    .toBe('No valve. The card Dev1 does not answer: is it plugged in and switched on?')
  expect(warningWords('DAQ not available: The card\n is on fire', 'COM3')).toBe('No valve. The card is on fire')
  expect(warningWords('The water bottle\nis empty', null)).toBe('The water bottle is empty')
  expect(warningWords("Serial read error: ReadFile failed (OSError(22, 'x', None, 433))", null)).toMatch(/^The port is gone: /)
})

it('the reasons why a step cannot be done have room below its button', () => {
  const store = read('src/stores/session.js'), link = read('src/console/sessionLink.js'), console_ = read('backend/src/operator_console.py'), base = read('backend/src/hallway_base.py')
  for (const [why, words, code] of [
    ['There is no water valve: Device identifier is invalid', 'no valve', store], ['There is no news of the session', 'no news', store], ['The session is over', 'over', store],
    ['The session is still starting', 'starting', store], ['The session is ending', 'over', store], ['This experiment does not offer it', 'not offered', store],
    ['The answer to the last one has not come yet', 'waiting', store], ['There is no link to the backend', 'no link', store],
    ['The valve is open already', 'still open', base], ['At most two rewards a second', 'too soon', base], ['There is no valve: the experiment has opened none', 'no valve', base],
    ['No position came from the stimulus window for 2 s', 'no position', base], ['The session ended before this was done', 'over', console_],
    ['The backend does not answer', 'no link', link], ['This was sent 4.2 s ago. After 3 s a step is not done any more', 'too late', console_],
    ['This was meant for trial 5, but now trial 6 runs', 'trial over', console_], ["The experiment offers no setting 'gain'", 'not offered', console_],
    [' cannot do this: it does not build on backend/src/hallway_base.py', 'not offered', console_]
  ] as const) {
    expect(shortly(why), why).toBe(words)
    expect(code).toContain(why.split(/: | for \d| \d| '/)[0])
  }
  expect([shortly('Somebody has shut off the water by hand'), shortly('The valve may be open'), shortly('Reward: from 30 to 300 ms, not 5')]).toEqual(['shut off', 'may be open', 'not now'])
})

describe('a session of v1 that could not start', () => {
  it.each([
    ['No rig file is chosen. It says where the ball, the valve and the data are.', 'rig'], ['The rig file rig-a cannot be used. /safety/reward: missing.', 'rig'],
    ["Arming failed: ball: could not open port 'COM5': FileNotFoundError(2, 'x', None, 2)", 'port'], ["Arming failed: device 'ball' does not match the rig file: period_us is 4000, not 1000", 'rig'],
    ["Arming failed: device 'valve': the output Dev1 ao0 cannot be used: Device identifier is invalid (this computer has Dev2).", 'output'],
    ['The data folder F:\\data cannot be written: The system cannot find the path specified. Another one can be chosen on the page of the experiment, beside Data.', 'folder'],
    ['The experiment Mine cannot run. Its file is not there: D:\\mine.experiment.json.', 'design'], ['The stimulus window cannot show the experiment: Unknown texture.', 'design'],
    ['The frame clock did not pass its self-test: 47 frames per second on a display of 60 Hz.', 'clock'],
    ['The self-test of the frame clock has given no result within 15 s: the window hardly draws any frames.', 'clock'],
    // There to try again is all
    ["Arming failed: device 'ball' did not answer hello within 5 s.", undefined], ['Arming failed: [Errno 28] No space left on device', 'folder'], ['The stimulus window was closed.', undefined], ['The rig runtime did not start (exit code 1): No module named threemaze.', undefined]
  ])('says what else helps than to try again: %s', (error, help) => {
    expect(failureOf(error).help).toBe(help)
  })

  it('for what was said of the animal says so, and not that the program has failed', () => {
    expect(failureOf('The rig runtime could not be told which animal it is (ENOSPC). Is the disk full on which three-maze keeps its files?').advice).toBe('Is the disk full on which three-maze keeps its own files? Make room there, then try again.')
    expect(failureOf('The rig runtime did not start (exit code 2): cannot configure the session: what is said of the animal cannot be used: weight_g has to be more than 0.').advice).toBe('The line below says what is wrong with what was said of the animal. Correct it, then try again.')
  })
})
