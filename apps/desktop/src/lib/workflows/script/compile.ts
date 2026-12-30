import ts from "workflow-typescript"

import { SCRIPT_API } from "@/lib/workflows/script/api"

import { MAX_SOURCE } from "@/models/workflow"

// A virtual standard library for the supported, deterministic guest APIs. The
// compiler has no access to node_modules, the project, or browser declarations.
const LIB = `
interface Object {}
interface Function {}
interface CallableFunction extends Function {}
interface NewableFunction extends Function {}
interface IArguments { readonly length: number; [index: number]: unknown }
interface Boolean {}
interface Number { toFixed(digits?: number): string; toString(radix?: number): string }
interface RegExp { test(value: string): boolean }
interface String {
  readonly length: number;
  [index: number]: string;
  includes(value: string): boolean;
  startsWith(value: string): boolean;
  endsWith(value: string): boolean;
  slice(start?: number, end?: number): string;
  split(separator: string | RegExp, limit?: number): string[];
  replace(search: string | RegExp, replacement: string): string;
  trim(): string;
  repeat(count: number): string;
  toLowerCase(): string;
  toUpperCase(): string;
}
declare const Symbol: { readonly iterator: unique symbol };
interface Iterator<T, TReturn = unknown, TNext = unknown> { next(...args: [] | [TNext]): { done?: false; value: T } | { done: true; value: TReturn } }
interface ReadonlyArray<T> {
  readonly length: number;
  readonly [index: number]: T;
  [Symbol.iterator](): Iterator<T>;
  at(index: number): T | undefined;
  includes(value: T): boolean;
  join(separator?: string): string;
  slice(start?: number, end?: number): T[];
  map<U>(fn: (value: T, index: number) => U): U[];
  filter(fn: (value: T, index: number) => unknown): T[];
  some(fn: (value: T, index: number) => unknown): boolean;
  every(fn: (value: T, index: number) => unknown): boolean;
  find(fn: (value: T, index: number) => unknown): T | undefined;
  reduce<U>(fn: (value: U, item: T, index: number) => U, start: U): U;
}
interface Array<T> extends ReadonlyArray<T> {
  [index: number]: T;
  push(...items: T[]): number;
  pop(): T | undefined;
  sort(compare?: (a: T, b: T) => number): this;
}
declare const Array: { isArray(value: unknown): value is unknown[] };
type Awaited<T> = T extends null | undefined ? T
  : T extends { then(onfulfilled: (value: infer V) => unknown): unknown } ? Awaited<V>
  : T;
type Readonly<T> = { readonly [K in keyof T]: T[K] };
type Record<K extends string, T> = { [P in K]: T };
interface PromiseLike<T> {
  then<A = T, B = never>(
    onfulfilled?: ((value: T) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): PromiseLike<A | B>;
}
interface Promise<T> extends PromiseLike<T> {}
declare const Promise: {
  resolve<T>(value: T): Promise<Awaited<T>>;
  all<T extends readonly unknown[]>(values: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
};
interface Error { message: string }
declare const Error: { new(message?: string): Error };
declare const JSON: { stringify(value: unknown): string; parse(text: string): unknown };
declare const Object: {
  keys(value: object): string[];
  entries<T>(value: { [key: string]: T }): [string, T][];
};
declare const Math: {
  abs(value: number): number;
  ceil(value: number): number;
  floor(value: number): number;
  max(...values: number[]): number;
  min(...values: number[]): number;
  round(value: number): number;
};
declare const Number: { (value?: unknown): number; isFinite(value: unknown): boolean };
declare const String: { (value?: unknown): string };
declare const Boolean: { (value?: unknown): boolean };
`

const cache = new Map<string, string>()

export function compileWorkflow(source: string): string {
  const cached = cache.get(source)
  if (cached) return cached
  if (source.length > MAX_SOURCE) throw new Error("Workflow code is too long.")
  const entry = "/workflow.ts"
  const files = new Map([
    [entry, source],
    ["/lib.d.ts", LIB + SCRIPT_API],
    [
      "/check.ts",
      'import run from "./workflow"; const checked: WorkflowBody = run;',
    ],
  ])
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    strict: true,
    noLib: true,
    types: [],
  }
  let code = ""
  const program = ts.createProgram([...files.keys()], options, {
    getSourceFile: (name, version) => {
      const content = files.get(name)
      return content === undefined
        ? undefined
        : ts.createSourceFile(name, content, version)
    },
    getDefaultLibFileName: () => "/lib.d.ts",
    writeFile: (name, output) => {
      if (name === "/workflow.js") code = output
    },
    getCurrentDirectory: () => "/",
    getDirectories: () => [],
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name),
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  })
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .filter(({ category }) => category === ts.DiagnosticCategory.Error)
  if (diagnostics.length) {
    throw new Error(
      diagnostics
        .slice(0, 8)
        .map((diagnostic) => {
          const message = ts.flattenDiagnosticMessageText(
            diagnostic.messageText,
            "\n"
          )
          if (
            diagnostic.file?.fileName !== entry ||
            diagnostic.start === undefined
          )
            return message
          const point = diagnostic.file.getLineAndCharacterOfPosition(
            diagnostic.start
          )
          return `Line ${point.line + 1}, column ${point.character + 1}: ${message}`
        })
        .join("\n")
    )
  }
  program.emit()
  if (!code) throw new Error("The workflow could not be compiled.")
  if (cache.size >= 12) cache.delete(cache.keys().next().value ?? "")
  cache.set(source, code)
  return code
}
