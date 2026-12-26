import { createFileRoute } from "@tanstack/react-router"

import { DevicesPage } from "@/pages/devices-page"

export const Route = createFileRoute("/devices")({
  component: DevicesPage,
})
