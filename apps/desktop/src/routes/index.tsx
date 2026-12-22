import { createFileRoute } from "@tanstack/react-router"

import { renewDraft } from "@/lib/chat/drafts"
import { HomePage } from "@/pages/home-page"

// Home's composer writes the next new chat, so it starts empty too.
export const Route = createFileRoute("/")({
  beforeLoad: renewDraft,
  component: HomePage,
})
