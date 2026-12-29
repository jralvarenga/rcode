import { Button } from "@repo/ui/components/button"
import { LoaderCircle } from "lucide-react"

import { useInstallHub } from "@/hooks/devices/use-device-hub"

/** Offers the download that makes devices live. Only a person can start it. */
export function LiveSetup() {
  const { isInstalling, install } = useInstallHub()
  return (
    <Button
      disabled={isInstalling}
      onClick={install}
      size="sm"
      variant="outline"
    >
      {isInstalling && <LoaderCircle className="motion-safe:animate-spin" />}
      {isInstalling ? "Setting up…" : "Set up"}
    </Button>
  )
}
