// Vitest runs the unit tests in test/frontend/ and the fast tier of the motion suite in
// test/motion/fast/ (`npm test`). It shares the app's Vite settings (the `@` alias for src/, the
// Vue plugin) so tests resolve modules the way the app does.
// The full tier of the motion suite has its own configuration (test/motion/vitest.config.mjs,
// `npm run test:motion`). The end-to-end bench (test/e2e/, `npm run test:e2e`) and the backend
// tests (test/backend/) have their own runners and are not collected here.
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'

// The one holds the heartbeats of the motion worker to 0.1 s, and the other plays whole sessions in their own time:
// both come out otherwise while the other tests keep every processor busy. So each runs after them, by itself
const BY_THEMSELVES = { runtime: 'test/frontend/motion/runtime.test.ts', replay: 'test/frontend/replay/replay.test.ts' }

export default mergeConfig(viteConfig, defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'all',
          include: ['test/frontend/**/*.test.{js,mjs,ts,mts}', 'test/motion/fast/**/*.test.{js,mjs,ts,mts}'],
          exclude: [...configDefaults.exclude, ...Object.values(BY_THEMSELVES)]
        }
      },
      ...Object.entries(BY_THEMSELVES).map(([name, file], i) => (
        { extends: true, test: { name, include: [file], sequence: { groupOrder: i + 1 } } }))
    ],
    environment: 'node',
    globalSetup: 'test/frontend/ownTemp.ts',
    // A limit is there to end what hangs. Vitest's own, 5 s for a test and 10 s for a hook, also end a test
    // of a few tenths of a second while other programs use the whole computer, and a hook that builds the pages
    testTimeout: 60_000,
    hookTimeout: 300_000
  }
}))
