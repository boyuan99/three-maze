// Every part of the interface (src/ui/parts) on one page, to look at them: start Vite (npx vite) and open
// /test/ui/parts.html?theme=dark
import { createApp } from 'vue'
import PartsPage from './PartsPage.vue'

document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'
await Promise.all(['400 13px Geist', '500 13px Geist', '600 13px Geist', '400 12px "Geist Mono"', '400 30px "Instrument Serif"'].map(font => document.fonts.load(font)))
createApp(PartsPage).mount('#app')
document.body.dataset.ready = '1'
