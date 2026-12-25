import { beforeEach, expect, test } from "bun:test"

// The query client listens to the window as soon as it's imported.
const hasWindow = "window" in globalThis
if (!hasWindow) {
  Object.assign(globalThis, { window: { addEventListener: () => undefined } })
}
const { toast } = await import("@repo/ui/components/toast")
const { QueryObserver } = await import("@tanstack/react-query")
const { clearError, showError, showWarning } = await import("@/lib/errors")
const { queryClient } = await import("@/lib/query-client")
if (!hasWindow) Reflect.deleteProperty(globalThis, "window")

beforeEach(() => {
  toast.dismiss()
  queryClient.clear()
})

/** What the toasts say, newest first. */
function shown() {
  return toast.toasts().map(({ title, description }) => [title, description])
}

function fail(message: string) {
  return () => Promise.reject(new Error(message))
}

test("a short message is the title, and a long one goes under a title", () => {
  showError("The disk is full.")
  showError(`error: ${"a.txt ".repeat(40)}`)
  expect(shown()).toEqual([
    ["Something went wrong", `error: ${"a.txt ".repeat(40)}`.trim()],
    ["The disk is full.", undefined],
  ])
})

test("the same problem stays one toast", () => {
  showError("No network.")
  showError(new Error("No network."), "Couldn’t read GitHub")
  expect(shown()).toEqual([["Couldn’t read GitHub", "No network."]])
})

test("an ongoing problem stays until it's over", () => {
  showError("Locked.", "Not saved", { id: "history", isOngoing: true })
  expect(toast.toasts()[0]?.duration).toBe(Number.POSITIVE_INFINITY)
  clearError("history")
  expect(shown()).toEqual([])
})

test("a warning offers what fixes it, until it's over", () => {
  const action = { label: "Free up space", onAction: () => undefined }
  showWarning("Almost full", "2 GB left.", { id: "disk", action })
  expect(shown()).toEqual([["Almost full", "2 GB left."]])
  expect(toast.toasts()[0]?.type).toBe("warning")
  clearError("disk")
  expect(shown()).toEqual([])
})

test("every failed mutation says why", async () => {
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationFn: fail("Your local changes would be overwritten."),
    meta: { errorTitle: "Couldn’t switch the branch" },
  })
  await mutation.execute(undefined).catch(() => undefined)
  expect(shown()).toEqual([
    ["Couldn’t switch the branch", "Your local changes would be overwritten."],
  ])
})

test("a read nobody waits for fails quietly", async () => {
  await queryClient.prefetchQuery({
    queryKey: ["background"],
    queryFn: fail("No network."),
    meta: { errorTitle: "Couldn’t read it" },
  })
  expect(shown()).toEqual([])
})

test("a polled read says it once, and again after it worked", async () => {
  let isDown = true
  const observer = new QueryObserver(queryClient, {
    queryKey: ["polled"],
    queryFn: () => (isDown ? fail("No network.")() : Promise.resolve(1)),
    meta: { errorTitle: "Couldn’t read it", reportsRefresh: true },
    retry: false,
  })
  const stop = observer.subscribe(() => undefined)
  await observer.refetch()
  expect(shown()).toHaveLength(1)

  toast.dismiss()
  await observer.refetch()
  expect(shown()).toEqual([])

  isDown = false
  await observer.refetch()
  isDown = true
  await observer.refetch()
  expect(shown()).toHaveLength(1)
  stop()
})

test("a failed refresh stays quiet while the last answer shows", async () => {
  queryClient.setQueryData(["kept"], 1)
  const observer = new QueryObserver(queryClient, {
    queryKey: ["kept"],
    queryFn: fail("No network."),
    meta: { errorTitle: "Couldn’t read it" },
    retry: false,
  })
  const stop = observer.subscribe(() => undefined)
  await observer.refetch()
  expect(shown()).toEqual([])
  stop()
})
