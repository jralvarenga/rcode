// The declaration is shared by the editor, agent tools and TypeScript compiler.
export const SCRIPT_API = `
type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
type Access = "ask" | "edits" | "full";
type ResultSchema =
  | { type: "string" | "number" | "boolean" | "null" }
  | { type: "array"; items: ResultSchema }
  | { type: "object"; properties: { [key: string]: ResultSchema } };
type Result<S> = S extends { type: "string" } ? string
  : S extends { type: "number" } ? number
  : S extends { type: "boolean" } ? boolean
  : S extends { type: "null" } ? null
  : S extends { type: "array"; items: infer I } ? Result<I>[]
  : S extends { type: "object"; properties: infer P } ? { [K in keyof P]: Result<P[K]> }
  : never;
interface AgentOptions {
  // Instructions for the agent. Put webhook values in data.
  prompt: string;
  // JSON shown to the agent as untrusted data. Authors must put transformed
  // webhook values here too, since rcode can only check for unchanged text.
  data?: JSONValue;
  title?: string;
  provider?: "claude" | "openai" | "grok" | "opencode" | "copilot" | "pi" | "kiro" | "fx" | "muse" | "antigravity" | "gemini";
  model?: string;
  effort?: string;
  access?: Access;
  retries?: number;
}
interface WorkflowAPI {
  readonly input: string;
  // Redacted request values. Declare the paths to keep in webhookPaths when saving.
  readonly webhook: Readonly<{ [path: string]: string | undefined }>;
  readonly now: number;
  random(): number;
  agent<const S extends ResultSchema>(name: string, options: AgentOptions & { returns: S }): Promise<Result<S>>;
  agent(name: string, options: AgentOptions): Promise<string>;
  // Runs an existing project script by name or id. Limited access requires a fresh approval.
  script(name: string, options: { script: string; title?: string; retries?: number }): Promise<string>;
  approve(name: string, options: { title: string; message?: string }): Promise<string>;
  ask<const C extends readonly string[]>(name: string, options: { title: string; message?: string; choices: C }): Promise<C[number]>;
  wait(name: string, minutes: number): Promise<void>;
  parallel<const T extends readonly unknown[]>(name: string, start: () => T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }>;
  step<T extends JSONValue>(name: string, compute: () => T): Promise<T>;
  title(name: string, value: string): Promise<void>;
  stop(name: string, reason: string): Promise<never>;
}
type WorkflowBody = (api: WorkflowAPI) => Promise<JSONValue | void>;
declare function defineWorkflow(body: WorkflowBody): WorkflowBody;
`

export const SCRIPT_TEMPLATE = `export default defineWorkflow(async (workflow) => {
  const answer = await workflow.ask("review", {
    title: "Continue?",
    choices: ["Continue", "Stop"],
  })
  if (answer === "Stop") return workflow.stop("declined", "Stopped by choice")
  return { answer }
})
`
