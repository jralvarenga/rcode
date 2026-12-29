import { useEffect, useState } from "react"

import { follow, hasSession, readArrival } from "@/guest/api"
import { GuestChat } from "@/guest/guest-chat"
import { GuestJoin } from "@/guest/guest-join"
import { type Ending, GuestNotice } from "@/guest/guest-notice"
import type { GuestFrame } from "@/models/guest"

type Stage =
  | { kind: "checking"; shareId: string }
  | { kind: "joining"; token: string }
  | { kind: "chat"; shareId: string }
  | { kind: "over"; ending: Ending }

function firstStage(): Stage {
  const arrival = readArrival(window.location.hash)
  if (arrival.kind === "token") return { kind: "joining", token: arrival.token }
  if (arrival.kind === "share") {
    return { kind: "checking", shareId: arrival.shareId }
  }
  return { kind: "over", ending: "none" }
}

/** The page a guest opens from a link: one chat, and nothing else of rcode. */
export function GuestApp() {
  const [stage, setStage] = useState(firstStage)
  const [frame, setFrame] = useState<GuestFrame>()

  useEffect(() => {
    if (stage.kind !== "checking") return
    let isCurrent = true
    hasSession(stage.shareId)
      .then((has) => {
        if (!isCurrent) return
        setStage(
          has
            ? { kind: "chat", shareId: stage.shareId }
            : { kind: "over", ending: "ended" }
        )
      })
      .catch(() => {
        if (isCurrent) setStage({ kind: "over", ending: "ended" })
      })
    return () => {
      isCurrent = false
    }
  }, [stage])

  useEffect(() => {
    if (stage.kind !== "chat") return
    return follow(stage.shareId, {
      onFrame: setFrame,
      onEnded: () => setStage({ kind: "over", ending: "ended" }),
    })
  }, [stage])

  useEffect(() => {
    const title = frame?.chat?.title
    document.title = title ? `${title} · shared chat` : "Shared chat"
  }, [frame])

  switch (stage.kind) {
    case "checking":
      return <GuestChat frame={undefined} shareId={stage.shareId} />
    case "joining":
      return (
        <GuestJoin
          onJoined={(shareId) => {
            // The token is spent, so a reload comes back by the share.
            window.history.replaceState(null, "", `#share=${shareId}`)
            setStage({ kind: "chat", shareId })
          }}
          onRefused={(reason) =>
            setStage({
              kind: "over",
              ending: reason === "used" ? "used" : "invalid",
            })
          }
          token={stage.token}
        />
      )
    case "chat":
      return <GuestChat frame={frame} shareId={stage.shareId} />
    case "over":
      return <GuestNotice ending={stage.ending} />
  }
}
