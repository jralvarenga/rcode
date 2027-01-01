import { expect, mock, test } from "bun:test"
import * as quickjs from "quickjs-emscripten-core"

// The real engine, whose first runtime aborts while it's cleaned up, as
// QuickJS does now and then after a script it was made to stop.
const load = quickjs.newQuickJSWASMModuleFromVariant
let engines = 0
mock.module("quickjs-emscripten-core", () => ({
  ...quickjs,
  newQuickJSWASMModuleFromVariant: async (
    variant: Parameters<typeof load>[0]
  ) => {
    engines++
    const engine = await load(variant)
    if (engines > 1) return engine
    const newRuntime = engine.newRuntime.bind(engine)
    engine.newRuntime = (options) => {
      const runtime = newRuntime(options)
      runtime.dispose = () => {
        throw new Error("Aborted(Assertion failed)")
      }
      return runtime
    }
    return engine
  },
}))
const { replayScript } = await import("@/lib/workflows/script/sandbox")

const run = (body: string) =>
  replayScript({
    source: `export default defineWorkflow(async (wf) => { ${body} })`,
    now: 7,
    seed: "run",
    batches: [],
  })

test("an engine that aborts hides no error and isn't used again", async () => {
  await expect(run("while (true) {}")).rejects.toThrow("budget")
  expect(await run("return 5")).toEqual({ status: "done", result: "5" })
  expect(engines).toBe(2)
  // One that cleans up well is kept.
  await run("return 6")
  expect(engines).toBe(2)
})
