// How the window looks: light, dark or as the system. Electron's main process keeps the choice for every window of the program and says
// it to them as prefers-color-scheme; in a browser it holds as long as the page.
import { computed, onScopeDispose, ref, watchEffect } from 'vue'
import type { Theme } from '../../electron.d.ts'

export function createTheme() {
  const chosen = ref<Theme>('system'), dark = matchMedia('(prefers-color-scheme: dark)'), isNight = ref(dark.matches)
  const look = () => { isNight.value = dark.matches }
  dark.addEventListener('change', look)
  onScopeDispose(() => dark.removeEventListener('change', look))
  void window.electron?.getTheme?.().then((theme) => { chosen.value = theme })
  const seen = computed(() => chosen.value === 'system' ? isNight.value ? 'dark' : 'light' : chosen.value)
  watchEffect(() => { document.documentElement.dataset.theme = seen.value })
  return {
    chosen,
    choose(theme: Theme): void {
      chosen.value = theme
      void window.electron?.setTheme?.(theme)
    },
  }
}

/** Light or dark as the control window, for the pages of the other windows: the main process says it to every window so. Ends with `signal` */
export function followTheme(signal: AbortSignal): void {
  const dark = matchMedia('(prefers-color-scheme: dark)'), look = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light' }
  dark.addEventListener('change', look, { signal })
  look()
}
export type ThemeChoice = ReturnType<typeof createTheme>
