// What a window does when a script of its page does not arrive. Pages are loaded on first use, so the
// window would stay empty without a word. It tries once more from the beginning, because a browser
// may keep a failed import for as long as the page lives; then it says what happened.

const KEY = 'pageReloadedFor' // in sessionStorage, which every window has to itself

export function watchPageLoads(router, win = window) {
  const { sessionStorage, location, document } = win
  let reloading = false

  router.onError((error, to) => {
    if (reloading) return // setting the address makes the router try, and fail, again before the page goes
    if (sessionStorage.getItem(KEY) !== to.fullPath) {
      reloading = true
      console.warn(`${to.fullPath} did not load, trying once more:`, error)
      sessionStorage.setItem(KEY, to.fullPath)
      location.href = router.resolve(to).href // the address changes only after a page has loaded
      location.reload()
      return
    }
    sessionStorage.removeItem(KEY)
    const message = document.createElement('p')
    message.setAttribute('role', 'alert')
    // On a ground of its own: that of the window can be light or dark
    message.style.cssText = 'position: fixed; inset: 0; margin: auto; width: 60ch; max-width: 90%; height: fit-content; ' +
      'padding: 1em; background: #1a1a1a; color: #ddd; font: 18px/1.5 sans-serif; text-align: center'
    message.textContent = 'This page could not be loaded. Close the window and open it again; if that does not help, ' +
      `restart three-maze. (${error?.message ?? error})`
    document.body.append(message)
  })

  router.afterEach((to, from, failure) => {
    if (!failure) sessionStorage.removeItem(KEY)
  })
}
