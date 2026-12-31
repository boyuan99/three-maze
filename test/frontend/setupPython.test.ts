// What npm install runs (setup/setup-python.js), in a folder of its own, with a Python environment whose pip
// installs nothing and only says what it was asked for. Nothing is fetched.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { REPO_ROOT } from './v0Reference/harness.ts'

const run = promisify(execFile)
const BIN = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python3']
const PYTHON = path.join(REPO_ROOT, '.venv', ...BIN)
const hasPython = fs.existsSync(PYTHON)
if (!hasPython && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

describe.runIf(hasPython)('the setup of Python', () => {
  let home: string, root: string, packages: string
  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-python-'))
    root = path.join(home, '跑道 ł')
    fs.mkdirSync(path.join(root, 'setup'), { recursive: true })
    for (const file of ['setup/setup-python.js', 'requirements.txt', 'requirements-dev.txt']) {
      fs.copyFileSync(path.join(REPO_ROOT, file), path.join(root, file))
    }
    fs.writeFileSync(path.join(root, 'package.json'), '{ "type": "module" }')
    const venv = path.join(root, '.venv')
    await run(PYTHON, ['-m', 'venv', '--without-pip', venv], { windowsHide: true })
    const where = 'import os, sys, sysconfig; print(os.path.relpath(sysconfig.get_path("purelib"), sys.prefix))'
    packages = path.join(venv, (await run(path.join(venv, ...BIN), ['-c', where], { windowsHide: true })).stdout.trim())
    fs.mkdirSync(path.join(packages, 'pip'))
    fs.writeFileSync(path.join(packages, 'pip', '__main__.py'), 'import sys\nprint("pip was asked to", *sys.argv[1:])\n')
  })
  afterEach(() => { fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })

  /** Its exit code and all it said */
  const setUp = async () => {
    // As on a computer where nobody has told Python how to write
    const { PYTHONIOENCODING, PYTHONUTF8, ...env } = process.env
    return run(process.execPath, [path.join(root, 'setup', 'setup-python.js')], { env, windowsHide: true })
      .then(({ stdout, stderr }) => ({ code: 0, said: stdout + stderr }),
        ({ code, stdout, stderr }) => ({ code, said: stdout + stderr }))
  }

  it('works in a folder whose name the code page of Windows cannot write', async () => {
    const { code, said } = await setUp()
    expect(said).toContain(`pip was asked to install -r ${path.join(root, 'requirements-dev.txt')}`)
    expect(code).toBe(0)
  })

  it.each([[[3, 10, 4], false], [[3, 11, 0], true], [[3, 14, 1], true], [[3, 15, 0], false]])(
    'of the version %j: there are packages for it: %s', async (version, isRight) => {
      fs.writeFileSync(path.join(packages, 'sitecustomize.py'), `import sys\nsys.version_info = (${version})\n`)
      const { code, said } = await setUp()
      expect(code).toBe(isRight ? 0 : 1)
      if (!isRight) expect(said).toContain(`Python ${version.join('.')}; three-maze needs Python 3.11 to 3.14 (3.12 recommended)`)
      expect(said.includes('pip was asked to')).toBe(isRight)
    })
})
