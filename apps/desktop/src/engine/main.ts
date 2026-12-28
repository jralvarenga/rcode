/** The page without a window, which runs the chats while none is open
 * (FR-RM-2). The server starts it, and a window that opens takes its place. */
import "@/engine/globals"

import { connectHost, useHost } from "@/lib/host/host"
import { startChats } from "@/lib/start-chats"

const address = process.env.RCODE_ENGINE_ADDRESS
if (!address) {
  console.error("rcode’s server starts this. Run `rcode serve` instead.")
  process.exit(2)
}
// The agents’ commands have no use for it, and it lets anyone in.
delete process.env.RCODE_ENGINE_ADDRESS

// As in a window, a promise nobody waited for doesn't end every chat.
for (const failure of ["unhandledRejection", "uncaughtException"]) {
  process.on(failure, (error: unknown) =>
    console.error("rcode’s engine goes on after an error:", error)
  )
}

// The server holds this open, so it ends however the server does.
process.stdin.on("end", () => process.exit(0))
process.stdin.on("error", () => process.exit(0))
process.stdin.resume()

useHost.subscribe(({ status, error }) => {
  if (status !== "lost") return
  console.error(error ?? "rcode’s engine lost its server.")
  process.exit(1)
})
void connectHost(
  async () => address,
  // Everything is saved by now, and a window goes on with it.
  () => process.exit(0)
)
void startChats(() => undefined)
