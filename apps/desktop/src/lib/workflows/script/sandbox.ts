import variant from "@jitl/quickjs-singlefile-browser-release-sync"
import {
  DefaultIntrinsics,
  newQuickJSWASMModuleFromVariant,
} from "quickjs-emscripten-core"
import { z } from "zod"
import { compileWorkflow } from "@/lib/workflows/script/compile"
import {
  callSchema,
  type ScriptBatch,
  type ScriptCall,
} from "@/models/workflow"

const MAX_CALLS = 80
const MAX_BATCH = 12
const MAX_VALUE = 24_000
const MAX_JOBS = 4000
const SLICE_MS = 180

interface ReplayInput {
  source: string
  input?: string
  webhook?: Record<string, string>
  now: number
  seed: string
  batches: ScriptBatch[]
  /** Which saved, incomplete pure steps may compute in this pass. */
  pure?: string[]
}

const snapshotSchema = z.object({
  calls: z.array(callSchema).max(MAX_BATCH),
  end: z.discriminatedUnion("status", [
    z.object({ status: z.literal("running") }),
    z.object({ status: z.literal("done"), result: z.string().max(MAX_VALUE) }),
    z.object({ status: z.literal("failed"), error: z.string().max(MAX_VALUE) }),
  ]),
})

export type Replay =
  | { status: "calls"; calls: ScriptCall[] }
  | { status: "waiting"; pure: Record<string, string> }
  | { status: "done"; result: string }

let loading: ReturnType<typeof newQuickJSWASMModuleFromVariant> | undefined

// QuickJS receives and returns only JSON strings. It has no host functions or
// module loader. The workflow module has no lexical access to the journal.
const BOOTSTRAP = `
(function (load, settings) {
  "use strict";
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const str = String;
  const append = Function.call.bind(Array.prototype.push);
  const then = Function.call.bind(Promise.prototype.then);
  const all = Promise.all.bind(Promise);
  const P = Promise;
  const Fail = Error;
  const getPrototype = Object.getPrototypeOf;
  const isArray = Array.isArray;
  const isFinite = Number.isFinite;
  const objectPrototype = Object.prototype;
  const initial = parse(settings);
  for (const prototype of [
    Function.prototype,
    Object.getPrototypeOf(async function () {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ]) {
    Object.defineProperty(prototype, "constructor", { value: undefined });
  }
  Object.defineProperty(globalThis, "eval", { value: undefined });
  Object.defineProperty(globalThis, "Function", { value: undefined });
  Object.defineProperty(Math, "random", { value: undefined });
  Object.freeze(Object.prototype);
  Object.freeze(Array.prototype);
  const imul = Math.imul;
  let seed = 2166136261;
  for (let i = 0; i < initial.seed.length; i++) {
    seed = imul(seed ^ initial.seed.charCodeAt(i), 16777619);
  }
  function random() {
    seed = (seed + 0x6D2B79F5) | 0;
    let n = imul(seed ^ seed >>> 15, 1 | seed);
    n ^= n + imul(n ^ n >>> 7, 61 | n);
    return ((n ^ n >>> 14) >>> 0) / 4294967296;
  }

  let end = { status: "running" };
  let pending = [];
  let calls = [];
  let computing = false;
  let stopped = false;
  function encode(value) {
    const text = stringify(value === undefined ? null : value, (_, item) => {
      if (typeof item === "number" && !isFinite(item)) throw new Fail("Use finite numbers.");
      if (item && typeof item === "object" && !isArray(item) &&
          getPrototype(item) !== objectPrototype && getPrototype(item) !== null)
        throw new Fail("Use plain objects for workflow results and options.");
      if (typeof item === "function" || typeof item === "symbol" || typeof item === "undefined")
        throw new Fail("Use JSON values for workflow results and options.");
      return item;
    });
    if (text.length > initial.maxValue) throw new Fail("A workflow value is too large.");
    return text;
  }

  function call(kind, name, options, compute) {
    if (computing) throw new Fail("A pure step cannot make workflow calls.");
    if (stopped) throw new Fail("A workflow cannot make calls after stop.");
    if (calls.length >= initial.maxBatch) throw new Fail("Too many concurrent workflow calls.");
    append(calls, { name, kind, args: encode(options) });
    return new P((resolve) => append(pending, { resolve, compute }));
  }

  const api = Object.freeze({
    input: initial.input,
    webhook: Object.freeze(initial.webhook),
    now: initial.now,
    random,
    agent: (name, options) => call("agent", name, options),
    script: (name, options) => call("script", name, options),
    approve: (name, options) => call("approve", name, options),
    ask: (name, options) => call("ask", name, options),
    wait: (name, minutes) => call("wait", name, minutes),
    parallel: (name, start) => {
      const marker = call("parallel", name, null);
      return then(all([marker, all(start())]), (results) => results[1]);
    },
    step: (name, compute) => call("step", name, null, compute),
    title: (name, value) => call("title", name, value),
    stop: (name, reason) => {
      const result = call("stop", name, reason);
      stopped = true;
      return result;
    },
  });

  const exports = {};
  load(exports, (body) => body);
  const fail = (error) => {
    end = { status: "failed", error: str(error?.message ?? error) };
  };
  then(exports.default(api), (value) => {
    try {
      end = { status: "done", result: encode(value) };
    } catch (error) {
      fail(error);
    }
  }, fail);

  return (action, payload) => {
    if (action === "read") return stringify({ calls, end });
    if (action === "pure") {
      const index = parse(payload);
      if (typeof pending[index]?.compute !== "function") throw new Fail("A pure step needs a function.");
      computing = true;
      try {
        return encode(pending[index].compute());
      } finally {
        computing = false;
      }
    }
    const results = parse(payload);
    const ready = pending;
    pending = [];
    calls = [];
    for (let index = 0; index < ready.length; index++)
      ready[index].resolve(parse(results[index]));
    return "";
  };
})
`

/** Runs to the next batch, replaying completed batches in registration order. */
export async function replayScript(input: ReplayInput): Promise<Replay> {
  const code = compileWorkflow(input.source)
  loading ??= newQuickJSWASMModuleFromVariant(variant).catch(
    (error: unknown) => {
      loading = undefined
      throw error
    }
  )
  const wasm = await loading
  const runtime = wasm.newRuntime({
    memoryLimitBytes: 16 * 1024 * 1024,
    maxStackSizeBytes: 384 * 1024,
  })
  const deadline = performance.now() + SLICE_MS
  let interrupted = false
  runtime.setInterruptHandler(() => {
    interrupted ||= performance.now() > deadline
    return interrupted
  })
  const vm = runtime.newContext({
    intrinsics: { ...DefaultIntrinsics, Date: false },
  })
  try {
    const settings = JSON.stringify({
      input: input.input ?? "",
      webhook: input.webhook ?? {},
      now: input.now,
      seed: input.seed,
      maxBatch: MAX_BATCH,
      maxValue: MAX_VALUE,
    })
    const source = `${BOOTSTRAP}((exports, defineWorkflow) => {\n"use strict";\n${code}\n}, ${JSON.stringify(settings)})`
    const dispatch = vm.unwrapResult(vm.evalCode(source, "workflow.js"))
    try {
      return walk()
    } finally {
      dispatch.dispose()
    }

    function send(action: string, payload = ""): string {
      const op = vm.newString(action)
      const value = vm.newString(payload)
      try {
        return vm
          .unwrapResult(vm.callFunction(dispatch, vm.undefined, op, value))
          .consume((result) => vm.getString(result))
      } finally {
        op.dispose()
        value.dispose()
      }
    }

    function walk(): Replay {
      const names = new Set<string>()
      let jobs = 0
      for (let index = 0; ; index++) {
        const executed = runtime.executePendingJobs(MAX_JOBS - jobs)
        if (executed.error) vm.unwrapResult(executed)
        else jobs += executed.value
        if (jobs >= MAX_JOBS || performance.now() > deadline) {
          throw new Error("Workflow exceeded its execution budget.")
        }
        const { calls, end } = snapshotSchema.parse(JSON.parse(send("read")))
        for (const call of calls) {
          if (names.has(call.name))
            throw new Error(`Workflow call "${call.name}" was used twice.`)
          names.add(call.name)
          if (names.size > MAX_CALLS)
            throw new Error("Workflow made too many calls.")
        }
        const saved = input.batches[index]
        if (saved && JSON.stringify(saved.calls) !== JSON.stringify(calls)) {
          throw new Error(
            `Workflow replay changed at call "${saved.calls[0]?.name ?? "unknown"}".`
          )
        }
        if (end.status === "done" && index < input.batches.length) {
          throw new Error("Workflow replay ended before its saved calls.")
        }
        if (end.status === "failed") throw new Error(end.error)
        if (end.status === "done") {
          if (calls.length)
            throw new Error("Await every workflow call before returning.")
          return { status: "done", result: end.result }
        }
        if (!calls.length)
          throw new Error("Workflow is waiting without a checkpoint.")
        if (!saved) return { status: "calls", calls }
        if (saved.results) {
          send("release", JSON.stringify(saved.results))
          continue
        }
        const pure = Object.fromEntries(
          calls.flatMap((call, offset) =>
            call.kind === "step" && input.pure?.includes(call.name)
              ? [[call.name, send("pure", String(offset))]]
              : []
          )
        )
        return { status: "waiting", pure }
      }
    }
  } catch (error) {
    if (interrupted || performance.now() > deadline) {
      throw new Error("Workflow exceeded its execution budget.")
    }
    throw error
  } finally {
    // QuickJS can abort while it cleans up after a script it was made to stop.
    // That may not hide how the script ended, and the next one gets a new
    // engine, since what an abort leaves behind can't be trusted.
    try {
      vm.dispose()
      runtime.dispose()
    } catch {
      loading = undefined
    }
  }
}
