// What the page tests use of the app and of its packages, as one module: host.ts builds it.
export { createRenderer, h } from 'vue'
export { createPinia } from 'pinia'
export { createMemoryHistory, createRouter, RouterView } from 'vue-router'
export { generateRoutes } from '../../../src/scenes/index.js'
