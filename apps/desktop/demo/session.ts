import type { Channel } from "@tauri-apps/api/core"

import type {
  AgentTool,
  FileDiff,
  SessionAnswer,
  SessionEvent,
} from "@/models/agents/session"
import type { AgentId } from "@/models/chat"

import { inside } from "./data/diffs"
import { recordEdit } from "./data/git"

/** Thrown inside a reply once someone stops it. */
class Stopped extends Error {}

const FRAME_MS = 32

/** Calls one of rcode's own tools, as an agent does over MCP. */
export type CallTool = (
  chatId: string,
  tool: string,
  input: unknown
) => Promise<string>

/** What a script does with a reply while it's being written. */
export class Reply {
  private readonly changed: FileDiff[] = []
  private readonly session: Session
  private readonly signal: AbortSignal
  readonly prompt: string

  constructor(session: Session, prompt: string, signal: AbortSignal) {
    this.session = session
    this.prompt = prompt
    this.signal = signal
  }

  get folder(): string {
    return this.session.folder
  }

  wait(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.signal.aborted) return reject(new Stopped())
      const stop = () => {
        clearTimeout(timer)
        reject(new Stopped())
      }
      const timer = setTimeout(() => {
        this.signal.removeEventListener("abort", stop)
        resolve()
      }, ms)
      this.signal.addEventListener("abort", stop, { once: true })
    })
  }

  think(text: string): Promise<void> {
    return this.stream("thinking", text, 3)
  }

  say(text: string): Promise<void> {
    return this.stream("text", text, 7)
  }

  /** Writes a few characters each frame, as they come from a real model. */
  private async stream(
    type: "text" | "thinking",
    text: string,
    size: number
  ): Promise<void> {
    const id = crypto.randomUUID()
    for (let at = 0; at < text.length; at += size) {
      this.session.emit({ type, id, delta: text.slice(at, at + size) })
      await this.wait(FRAME_MS)
    }
    await this.wait(250)
  }

  async read(path: string): Promise<void> {
    await this.use({ kind: "read", subject: `${this.folder}/${path}` }, 1100)
  }

  async search(subject: string, output: string): Promise<void> {
    await this.use({ kind: "search", subject }, 1200, { output })
  }

  async edit(diff: FileDiff): Promise<void> {
    this.changed.push(diff)
    const diffs = inside(this.folder, [diff])
    const subject = `${this.folder}/${diff.path}`
    await this.use({ kind: "edit", subject }, 1500, { diffs })
    recordEdit(this.folder, diff)
  }

  async run(subject: string, output: string, ms = 2000): Promise<void> {
    await this.use({ kind: "command", subject }, ms, { output })
  }

  private async use(
    call: Pick<AgentTool, "kind" | "subject">,
    ms: number,
    result: Partial<AgentTool> = {}
  ): Promise<void> {
    const id = this.start(call)
    try {
      await this.wait(ms)
    } catch (error) {
      this.finish(id, call, { status: "failed" })
      throw error
    }
    this.finish(id, call, result)
    await this.wait(350)
  }

  private start(call: Pick<AgentTool, "kind" | "subject">): string {
    const id = crypto.randomUUID()
    this.finish(id, call, { status: "running" })
    return id
  }

  private finish(
    id: string,
    call: Pick<AgentTool, "kind" | "subject">,
    result: Partial<AgentTool>
  ): void {
    const tool: AgentTool = {
      id,
      status: "done",
      output: null,
      diffs: [],
      parentId: null,
      ...call,
      ...result,
    }
    this.session.emit({ type: "tool", tool })
  }

  /** Runs a command only if the person allows it, and says if they did. */
  async ask(subject: string, reason: string, output: string) {
    const call = { kind: "command", subject } as const
    const toolId = this.start(call)
    const answer = await this.session.request(
      {
        type: "permission",
        request: {
          id: crypto.randomUUID(),
          toolId,
          kind: "command",
          subject,
          reason,
          diffs: [],
          canAlwaysAllow: false,
        },
      },
      this.signal
    )
    const isAllowed = answer.type === "allow" || answer.type === "alwaysAllow"
    if (isAllowed) await this.wait(900)
    this.finish(toolId, call, isAllowed ? { output } : { status: "declined" })
    await this.wait(300)
    return isAllowed
  }

  /** Hands a task to another agent with rcode's real tool for it. */
  async delegate(input: {
    title: string
    task: string
    target: { provider: AgentId }
    workspace: "shared" | "worktree"
  }): Promise<void> {
    const call = { kind: "other", subject: "rcode · delegate_task" } as const
    const id = this.start(call)
    const { chatId, callTool } = this.session
    const output = await callTool(chatId, "delegate_task", input)
    this.finish(id, call, { output })
    await this.wait(500)
  }

  suggest(text: string): void {
    this.session.suggestion = text
  }

  /** The files it changed, as the desktop side compares them after a turn. */
  get changes(): readonly FileDiff[] {
    return this.changed
  }
}

export type Script = (reply: Reply) => Promise<void>

interface SessionOptions {
  chatId: string
  provider: AgentId
  folder: string
  events: Channel<unknown>
  findScript: (session: Session, prompt: string) => Script
  callTool: CallTool
}

/** A made-up agent with the events a real one's CLI is turned into. */
export class Session {
  readonly chatId: string
  readonly provider: AgentId
  readonly folder: string
  readonly callTool: CallTool
  suggestion: string | undefined
  private readonly events: Channel<unknown>
  private readonly findScript: SessionOptions["findScript"]
  private readonly answers = new Map<string, (answer: SessionAnswer) => void>()
  private turn: AbortController | undefined
  private usedTokens = 38_400
  private batches = 0

  constructor(options: SessionOptions) {
    this.chatId = options.chatId
    this.provider = options.provider
    this.folder = options.folder
    this.events = options.events
    this.findScript = options.findScript
    this.callTool = options.callTool
    this.emit({ type: "ready", nativeId: `demo-${options.chatId}` })
  }

  emit(event: SessionEvent): void {
    this.batches += 1
    this.events.onmessage({ seq: this.batches, events: [event] })
  }

  async send(prompt: string): Promise<void> {
    const turn = new AbortController()
    this.turn = turn
    this.suggestion = undefined
    this.emit({ type: "turnStarted" })
    const reply = new Reply(this, prompt, turn.signal)
    let outcome: "completed" | "interrupted" | "failed" = "completed"
    let message: string | null = null
    try {
      await reply.wait(900)
      await this.findScript(this, prompt)(reply)
    } catch (error) {
      outcome = error instanceof Stopped ? "interrupted" : "failed"
      if (outcome === "failed") message = String(error)
    }
    if (reply.changes.length) {
      this.emit({ type: "changes", diffs: [...reply.changes] })
    }
    this.usedTokens += 6200
    this.emit({
      type: "context",
      usedTokens: this.usedTokens,
      maxTokens: 200_000,
      segments: [],
    })
    this.emit({ type: "turnEnded", outcome, message })
    if (this.turn === turn) this.turn = undefined
    if (outcome === "completed" && this.suggestion) {
      this.emit({ type: "suggestion", text: this.suggestion })
    }
  }

  stop(): void {
    this.turn?.abort()
  }

  request(
    event: Extract<SessionEvent, { type: "permission" }>,
    signal: AbortSignal
  ): Promise<SessionAnswer> {
    const { id } = event.request
    this.emit(event)
    return new Promise<SessionAnswer>((resolve, reject) => {
      this.answers.set(id, resolve)
      signal.addEventListener("abort", () => reject(new Stopped()), {
        once: true,
      })
    }).finally(() => {
      this.answers.delete(id)
      this.emit({ type: "requestClosed", id })
    })
  }

  answer(requestId: string, answer: SessionAnswer): void {
    this.answers.get(requestId)?.(answer)
  }
}
