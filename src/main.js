import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { createPinia } from 'pinia'
import App from './App.vue'
import { generateRoutes } from './scenes'
import { watchPageLoads } from './pageLoads.js'

const router = createRouter({ history: createWebHashHistory(), routes: generateRoutes() })
watchPageLoads(router)

createApp(App).use(createPinia()).use(router).mount('#app')
