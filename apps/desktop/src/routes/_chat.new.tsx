import { createFileRoute } from "@tanstack/react-router"

import { renewDraft } from "@/lib/chat/drafts"

export const Route = createFileRoute("/_chat/new")({ beforeLoad: renewDraft })
