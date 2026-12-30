/**
 * What the chats' code expects of a browser, for a page without one. It's
 * imported before everything else, since modules read some of it as they load.
 */
const stored = new Map<string, string>()

/** Only until the engine ends. What has to stay is in the shared storage. */
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
}

const ignore = () => undefined

Object.assign(globalThis, {
  window: globalThis,
  localStorage: storage,
  sessionStorage: storage,
  // Nobody opens, closes or comes back to it.
  addEventListener: ignore,
  removeEventListener: ignore,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 16),
  cancelAnimationFrame: clearTimeout,
  // The commands are there, only behind a socket.
  isTauri: true,
})
