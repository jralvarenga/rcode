import { createFileRoute } from "@tanstack/react-router"

import { renewDraft } from "@/lib/chat/store"

export const Route = createFileRoute("/_chat/")({ beforeLoad: renewDraft })
