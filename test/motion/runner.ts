// Runs the tests of the full tier. Each of these calculates for up to two minutes without a break, and meanwhile
// their process hears nothing. Vitest tells its main process of every test that begins and waits 60 s for the answer: if
// the calculation began before that had come, the run ended with 'Timeout calling "onTaskUpdate"' and exit code 1 though
// all tests had passed, now and then, as it goes by the speed of the computer. So a test begins once the answer is there.
import { setTimeout as pause } from 'node:timers/promises'
import { VitestTestRunner } from 'vitest/runners'

/** Vitest holds its messages back for up to 100 ms. */
const ANSWERED_MS = 500

export default class extends VitestTestRunner {
  override async onBeforeTryTask(...args: Parameters<VitestTestRunner['onBeforeTryTask']>): Promise<void> {
    super.onBeforeTryTask(...args)
    await pause(ANSWERED_MS)
  }
}
