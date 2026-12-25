import { create } from "zustand"

import type { ListedTerminal, TakeoverPlan } from "@/models/terminal"

/** Something about a terminal that waits for the person to confirm it. */
export type TerminalRequest =
  /** Ends the command and leaves the terminal open. */
  | { kind: "stop"; terminal: ListedTerminal }
  /** Ends the terminal with everything in it. */
  | { kind: "kill"; terminal: ListedTerminal }
  /** Ends it there and goes on in rcode. */
  | { kind: "move"; terminal: ListedTerminal; plan: TakeoverPlan }

export const useTerminalRequest = create<{
  asking: TerminalRequest | undefined
}>(() => ({ asking: undefined }))

export function askFirst(asking: TerminalRequest | undefined): void {
  useTerminalRequest.setState({ asking })
}
