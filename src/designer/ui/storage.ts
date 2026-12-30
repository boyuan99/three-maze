// What the page remembers between sessions, under one key for each thing. A browser can forbid it (a
// private window, blocked cookies); then already asking for the storage throws, and things are
// remembered until the page is closed.
const forNow = new Map<string, string>()

export function pageStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  try {
    return localStorage
  } catch {
    return { getItem: key => forNow.get(key) ?? null, setItem: (key, value) => { forNow.set(key, value) } }
  }
}
