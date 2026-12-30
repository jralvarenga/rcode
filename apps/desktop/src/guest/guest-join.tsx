import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { toast } from "@repo/ui/components/toast"
import { MessagesSquare } from "lucide-react"
import { useId, useState } from "react"

import { GuestError, redeem } from "@/guest/api"
import { GUEST_LIMITS } from "@/models/guest"

interface Props {
  token: string
  onJoined: (shareId: string) => void
  onRefused: (reason: string) => void
}

/** Asks the guest's name, then opens the chat in this browser. */
export function GuestJoin({ token, onJoined, onRefused }: Props) {
  const id = useId()
  const [name, setName] = useState("")
  const [isJoining, setJoining] = useState(false)

  async function join(): Promise<void> {
    setJoining(true)
    try {
      onJoined(await redeem(token, name.trim()))
    } catch (error) {
      setJoining(false)
      const reason = error instanceof GuestError ? error.reason : ""
      if (reason === "used" || reason === "invalid") onRefused(reason)
      else
        toast.error("Couldn’t open the chat", {
          description: error instanceof Error ? error.message : undefined,
        })
    }
  }

  return (
    <main className="grid min-h-svh place-items-center p-6">
      <form
        className="flex w-full max-w-sm flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim()) void join()
        }}
      >
        <div className="flex flex-col gap-2">
          <span className="grid size-10 place-items-center rounded-lg bg-muted">
            <MessagesSquare aria-hidden="true" className="size-5" />
          </span>
          <h1 className="text-xl font-medium tracking-tight">
            You’re invited to a chat
          </h1>
          <p className="text-sm text-muted-foreground">
            You can follow it as it goes and write messages. The host reads
            yours before an agent does. The link opens in this browser only.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor={id}>
            Your name
          </label>
          <Input
            autoComplete="name"
            autoFocus
            disabled={isJoining}
            id={id}
            maxLength={GUEST_LIMITS.name}
            onChange={(event) => setName(event.target.value)}
            placeholder="How the host sees you"
            value={name}
          />
        </div>
        <Button disabled={isJoining || !name.trim()} type="submit">
          {isJoining && <Spinner />}
          {isJoining ? "Opening…" : "Open the chat"}
        </Button>
      </form>
    </main>
  )
}
