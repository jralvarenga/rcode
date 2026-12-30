import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Input } from "@repo/ui/components/input"
import { toast } from "@repo/ui/components/toast"
import { useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useId, useState } from "react"

import { androidWireless } from "@/lib/devices/commands"
import { showError } from "@/lib/errors"

function WirelessForm({ close }: { close: () => void }) {
  const client = useQueryClient()
  const id = useId()
  const [kind, setKind] = useState<"pair" | "connect" | "disconnect">("pair")
  const [address, setAddress] = useState("")
  const [port, setPort] = useState("")
  const [code, setCode] = useState("")
  const [pending, setPending] = useState(false)

  function change(next: typeof kind) {
    setKind(next)
    setPort("")
    setCode("")
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setCode("")
    const endpoint = { address: address.trim(), port: Number(port) }
    try {
      await androidWireless(
        kind === "pair" ? { kind, ...endpoint, code } : { kind, ...endpoint }
      )
      void client.invalidateQueries({ queryKey: ["devices", "android"] })
      if (kind === "pair") {
        change("connect")
        toast.success("Android device paired")
      } else {
        toast.success(
          kind === "connect"
            ? "Android device connected"
            : "Android device disconnected"
        )
        close()
      }
    } catch (error) {
      showError(error, "Wireless debugging failed")
    } finally {
      setPending(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} autoComplete="off">
      <DialogHeader>
        <DialogTitle>Android wireless debugging</DialogTitle>
        <DialogDescription>
          {kind === "pair"
            ? "On your Android device, open Wireless debugging and choose Pair device with pairing code."
            : "Use the IP address and port on the main Wireless debugging screen."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex gap-1">
        {(["pair", "connect", "disconnect"] as const).map((mode) => (
          <Button
            aria-pressed={mode === kind}
            disabled={pending}
            key={mode}
            onClick={() => change(mode)}
            size="sm"
            type="button"
            variant={mode === kind ? "secondary" : "ghost"}
          >
            {mode === "pair"
              ? "Pair"
              : mode === "connect"
                ? "Connect"
                : "Disconnect"}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
        <label className="grid gap-1.5 text-sm" htmlFor={`${id}-address`}>
          IP address
          <Input
            id={`${id}-address`}
            disabled={pending}
            maxLength={80}
            onChange={(event) => setAddress(event.target.value)}
            required
            value={address}
          />
        </label>
        <label className="grid gap-1.5 text-sm" htmlFor={`${id}-port`}>
          {kind === "pair" ? "Pairing port" : "Port"}
          <Input
            id={`${id}-port`}
            disabled={pending}
            inputMode="numeric"
            onChange={(event) => setPort(event.target.value)}
            pattern="[0-9]{1,5}"
            required
            value={port}
          />
        </label>
      </div>
      {kind === "pair" && (
        <label className="grid gap-1.5 text-sm" htmlFor={`${id}-code`}>
          Pairing code
          <Input
            id={`${id}-code`}
            autoComplete="off"
            disabled={pending}
            inputMode="numeric"
            maxLength={6}
            onChange={(event) => setCode(event.target.value)}
            pattern="[0-9]{6}"
            required
            type="password"
            value={code}
          />
        </label>
      )}
      <DialogFooter>
        <Button onClick={close} type="button" variant="outline">
          Cancel
        </Button>
        <Button disabled={pending} type="submit">
          {kind === "pair"
            ? "Pair device"
            : kind === "connect"
              ? "Connect device"
              : "Disconnect device"}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function AndroidWirelessDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <WirelessForm close={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}
