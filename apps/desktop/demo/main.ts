// The real app, with `backend.ts` standing in for its Rust side. The landing
// page shows it in a frame.
import "./setup"
import "./demo.css"

import { createMemoryHistory } from "@tanstack/react-router"

import { OPEN_CHAT } from "./data/chats"

// What it imports reads the platform and what was saved, so `setup` goes first.
const { router } = await import("@/router")
router.update({
  ...router.options,
  // The frame's address, and the page's back button, stay as they are.
  history: createMemoryHistory({ initialEntries: [`/chats/${OPEN_CHAT}`] }),
})
await import("@/main")

const { startPlaying } = await import("./play")
await startPlaying()
