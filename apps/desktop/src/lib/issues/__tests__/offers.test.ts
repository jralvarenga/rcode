import { afterAll, beforeEach, expect, test } from "bun:test"

import type { IssueAccount } from "@/models/issue"

const stubs = {
  localStorage: { getItem: () => null, setItem: () => undefined },
}
const before = Object.keys(stubs).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
)
Object.assign(globalThis, stubs)

afterAll(() => {
  for (const [key, descriptor] of before) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

// Loaded after the stubs, since the preferences are kept there.
const { usePreferences } = await import("@/lib/chat/preferences")
const { trackersReading } = await import("@/lib/issues/accounts")
const { offeredTracker, offerOf, setTrackerOffer } = await import(
  "@/lib/issues/offers"
)

const jira: IssueAccount = {
  tracker: "jira",
  host: "acme.atlassian.net",
  login: "me",
  email: "me@example.com",
  reference: { account: "WORK", reference: "op://Work/Jira/token" },
}

const trackers = () => usePreferences.getState().trackers

beforeEach(() => usePreferences.setState({ trackers: {} }))

test("offers where the key is, without the 1Password account", () => {
  expect(offerOf(jira)).toEqual({
    reference: "op://Work/Jira/token",
    site: "acme.atlassian.net",
    email: "me@example.com",
  })
  expect(offerOf({ ...jira, tracker: "linear", email: null })).toEqual({
    reference: "op://Work/Jira/token",
  })
})

test("finds the trackers that read their key with an account", () => {
  expect(trackersReading("WORK", [jira])).toEqual(["Jira"])
  expect(trackersReading("ME", [jira])).toEqual([])
})

test("a typed key is never offered", () => {
  expect(offerOf({ ...jira, reference: null })).toBeUndefined()
})

test("taking one back leaves the others", () => {
  setTrackerOffer("jira", offerOf(jira))
  setTrackerOffer("linear", { reference: "op://a/b/c" })
  setTrackerOffer("jira", undefined)
  expect(trackers()).toEqual({ linear: { reference: "op://a/b/c" } })
})

test("only a 1Password reference is taken from the repository", () => {
  const read = (value: unknown) => offeredTracker({ linear: value }, "linear")
  expect(read({ reference: "op://a/b/c" })?.reference).toBe("op://a/b/c")
  expect(read({ reference: "lin_api_123" })).toBeUndefined()
  expect(read({ token: "lin_api_123" })).toBeUndefined()
  expect(offeredTracker({}, "jira")).toBeUndefined()
})
