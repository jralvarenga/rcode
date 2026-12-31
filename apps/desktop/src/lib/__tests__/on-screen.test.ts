import { afterEach, expect, test } from "bun:test"
import {
  environmentManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query"

// Without a window it takes this for a server, which never polls.
environmentManager.setIsServer(() => false)

let focused = true
Object.assign(globalThis, { document: { hasFocus: () => focused } })

const { focusedPace, isReadOnScreen, startOnScreenReads, whileFocused } =
  await import("@/lib/on-screen")

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  focused = true
})

/** A focus source tests can blur and focus. */
function fakeFocus() {
  let onChange = () => {}
  return {
    subscribe: (listener: () => void) => {
      onChange = listener
      return () => {}
    },
    isFocused: () => focused,
    change: (isFocused: boolean) => {
      focused = isFocused
      onChange()
    },
  }
}

/** Watches a query that counts its reads, the way a mounted component does. */
function watch(client: QueryClient, refetchInterval: unknown, staleTime = 0) {
  let reads = 0
  const observer = new QueryObserver(client, {
    queryKey: ["read", String(Math.random())],
    queryFn: () => ++reads,
    refetchInterval: refetchInterval as number,
    staleTime,
    refetchOnWindowFocus: false,
  })
  stops.push(observer.subscribe(() => {}))
  return { reads: () => reads, observer }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 80))

test("polls at its pace while focused, and at the slow one or not at all away", () => {
  expect(focusedPace(true, 2000, false)).toBe(2000)
  expect(focusedPace(false, 2000, false)).toBe(false)
  expect(focusedPace(false, 30_000, 300_000)).toBe(300_000)
})

test("the interval follows the focus each time it's worked out", () => {
  const interval = whileFocused(4000, 60_000)
  expect(interval()).toBe(4000)
  focused = false
  expect(interval()).toBe(60_000)
  expect(whileFocused(4000)()).toBe(false)
})

test("only reads polled while focused are read again on focus", async () => {
  const client = new QueryClient()
  const onScreen = watch(client, whileFocused(60_000))
  const background = watch(client, 60_000)
  await settle()
  expect(onScreen.reads()).toBe(1)
  expect(background.reads()).toBe(1)

  const focus = fakeFocus()
  stops.push(startOnScreenReads(client, focus))
  focus.change(false)
  await settle()
  focus.change(true)
  await settle()

  expect(onScreen.reads()).toBe(2)
  expect(background.reads()).toBe(1)
  const [onScreenQuery, backgroundQuery] = client.getQueryCache().getAll()
  expect(onScreenQuery && isReadOnScreen(onScreenQuery)).toBe(true)
  expect(backgroundQuery && isReadOnScreen(backgroundQuery)).toBe(false)
})

test("what is still fresh isn't read on focus, and is polled again", async () => {
  const client = new QueryClient()
  const { reads } = watch(client, whileFocused(300), 60_000)
  const focus = fakeFocus()
  stops.push(startOnScreenReads(client, focus))
  focus.change(false)
  // The poll that was due is the last one while away.
  await new Promise((resolve) => setTimeout(resolve, 700))
  const whileAway = reads()

  focus.change(true)
  await settle()
  expect(reads()).toBe(whileAway)
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(reads()).toBeGreaterThan(whileAway)
})

test("moving between rcode's windows isn't coming back", async () => {
  const client = new QueryClient()
  const onScreen = watch(client, whileFocused(60_000))
  await settle()
  const focus = fakeFocus()
  stops.push(startOnScreenReads(client, focus))
  // One window blurs and the other is focused right after.
  focus.change(false)
  focus.change(true)
  await settle()
  expect(onScreen.reads()).toBe(1)
})

test("a read that isn't enabled isn't read on focus", async () => {
  const client = new QueryClient()
  let reads = 0
  const observer = new QueryObserver(client, {
    queryKey: ["off"],
    queryFn: () => ++reads,
    enabled: false,
    refetchInterval: whileFocused(1000),
  })
  stops.push(observer.subscribe(() => {}))
  const focus = fakeFocus()
  stops.push(startOnScreenReads(client, focus))
  focus.change(false)
  await settle()
  focus.change(true)
  await settle()
  expect(reads).toBe(0)
})

test("a pace worked out from the query is kept while focused", () => {
  const interval = whileFocused((query: { quick: boolean }) =>
    query.quick ? 4000 : 300_000
  )
  expect(interval({ quick: true })).toBe(4000)
  expect(interval({ quick: false })).toBe(300_000)
  focused = false
  expect(interval({ quick: true })).toBe(false)
})
