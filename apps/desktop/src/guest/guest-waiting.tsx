import { Clock, Paperclip, X } from "lucide-react"

import type { GuestMessage } from "@/models/guest"

interface Props {
  messages: readonly GuestMessage[]
}

/** What the guest wrote that the host hasn't sent on, or chose not to. */
export function GuestWaiting({ messages }: Props) {
  const shown = messages.filter(({ status }) => status !== "sent").slice(-4)
  if (!shown.length) return null
  return (
    <ul aria-label="Your messages" className="flex flex-col items-end gap-3">
      {shown.map(({ id, text, status, files }) => (
        <li className="flex max-w-[85%] flex-col items-end gap-1" key={id}>
          <div
            className={
              status === "pending"
                ? "rounded-2xl border border-dashed px-3.5 py-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
                : "rounded-2xl border border-dashed px-3.5 py-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/40"
            }
          >
            {text}
            {files.length > 0 && (
              <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground no-underline">
                {files.map((file, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
                  <span className="flex items-center gap-1" key={index}>
                    <Paperclip aria-hidden="true" className="size-3" />
                    {file.name}
                  </span>
                ))}
              </span>
            )}
          </div>
          <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
            {status === "pending" ? (
              <>
                <Clock aria-hidden="true" className="size-3" />
                Waiting for the host to send it
              </>
            ) : (
              <>
                <X aria-hidden="true" className="size-3" />
                The host didn’t send this
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
  )
}
