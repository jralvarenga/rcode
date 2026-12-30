import type { Channel } from "@tauri-apps/api/core"

import { branches, checkedOut, files, HOME } from "./data/projects"

const encoder = new TextEncoder()
const GREEN = "\x1b[32m"
const BLUE = "\x1b[34m"
const DIM = "\x1b[2m"
const RESET = "\x1b[0m"

/** A small shell that knows a handful of commands. */
export class Shell {
  private line = ""
  readonly startedAt = Date.now()

  readonly folder: string
  readonly scope: string
  private readonly events: Channel<unknown>

  constructor(folder: string, scope: string, events: Channel<unknown>) {
    this.folder = folder
    this.scope = scope
    this.events = events
    this.write(
      `${DIM}This terminal is part of the demo. Try ls, git status, bun test or meow.${RESET}\r\n\r\n`
    )
    this.prompt()
  }

  type(data: string): void {
    // Arrow keys and the like come as escape sequences.
    if (data.startsWith("\x1b")) return
    for (const key of data) this.press(key)
  }

  private press(key: string): void {
    if (key === "\r") {
      this.write("\r\n")
      const output = this.run(this.line.trim())
      this.line = ""
      if (output) this.write(`${output.replaceAll("\n", "\r\n")}\r\n`)
      this.prompt()
    } else if (key === "\x7f") {
      if (!this.line) return
      this.line = this.line.slice(0, -1)
      this.write("\b \b")
    } else if (key === "\x03") {
      this.line = ""
      this.write("^C\r\n")
      this.prompt()
    } else if (key >= " ") {
      this.line += key
      this.write(key)
    }
  }

  private run(command: string): string {
    const branch = checkedOut.get(this.folder) ?? "main"
    const [name = ""] = command.split(" ")
    if (!command) return ""
    if (command === "clear") return "\x1b[2J\x1b[H"
    if (command === "pwd") return this.folder
    if (name === "ls") {
      return [...new Set(files.map((file) => file.split("/")[0]))].join("  ")
    }
    if (command === "git status") {
      return `On branch ${branch}\nnothing to commit, working tree clean`
    }
    if (command === "git branch") {
      return (branches[this.folder] ?? [branch])
        .map((each) =>
          each === branch ? `* ${GREEN}${each}${RESET}` : `  ${each}`
        )
        .join("\n")
    }
    if (/^bun (run )?test/.test(command)) {
      return `${GREEN}212 pass${RESET}\n0 fail\nRan 212 tests across 31 files. [1.84s]`
    }
    if (name === "meow") return "mrrrow"
    if (name === "echo") return command.slice(5)
    return `${name}: the demo doesn’t have that one. rcode’s terminal runs your own shell.`
  }

  private prompt(): void {
    const place = this.folder.replace(HOME, "~")
    this.write(`${BLUE}${place}${RESET} ${GREEN}❯${RESET} `)
  }

  private write(text: string): void {
    this.events.onmessage(encoder.encode(text).buffer)
  }
}
