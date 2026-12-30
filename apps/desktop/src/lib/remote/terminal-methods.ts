import { readInput } from "@/lib/remote/git-errors"
import type { PartialHandlers } from "@/lib/remote/git-methods"
import { refuseFor } from "@/lib/remote/rpc"
import {
  clearTerminal,
  closeTerminalFor,
  openTerminalFor,
  resizeTerminal,
  terminalListStream,
  terminalStream,
  type Views,
  writeTerminal,
} from "@/lib/remote/terminals"
import {
  terminalAttachSchema,
  terminalCloseSchema,
  terminalOpenSchema,
  terminalPlaceSchema,
  terminalResizeSchema,
  terminalWriteSchema,
} from "@/models/remote-terminal"

/** The terminals of chats, for one connection of a device that may use them. */
export function createTerminalHandlers(canUse: boolean): PartialHandlers {
  const views: Views = new Map()

  const requireUse = () => {
    if (canUse) return
    throw refuseFor(
      "terminal:operate",
      "This device can’t use terminals. Pair it again in rcode’s settings."
    )
  }

  return {
    open: (method, payload) => {
      switch (method) {
        case "subscribeTerminalMetadata":
          requireUse()
          return terminalListStream()
        case "terminal.attach":
          requireUse()
          return terminalStream(readInput(terminalAttachSchema, payload), views)
        case "terminal.observe":
          requireUse()
          return terminalStream(
            readInput(terminalAttachSchema, payload),
            views,
            true
          )
        default:
          return undefined
      }
    },
    call: (method, payload) => {
      switch (method) {
        case "terminal.open":
          requireUse()
          return openTerminalFor(readInput(terminalOpenSchema, payload))
        case "terminal.write":
          requireUse()
          return writeTerminal(readInput(terminalWriteSchema, payload), views)
        case "terminal.resize":
          requireUse()
          return resizeTerminal(readInput(terminalResizeSchema, payload), views)
        case "terminal.clear":
          requireUse()
          return clearTerminal(readInput(terminalPlaceSchema, payload))
        case "terminal.close":
          requireUse()
          closeTerminalFor(readInput(terminalCloseSchema, payload))
          return Promise.resolve()
        default:
          return undefined
      }
    },
  }
}
