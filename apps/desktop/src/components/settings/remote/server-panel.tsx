import { Checkbox } from "@repo/ui/components/checkbox"
import { Skeleton } from "@repo/ui/components/skeleton"
import { type ReactNode, useId } from "react"

import { useChooseServer, useServerStatus } from "@/hooks/host/use-server"

/** Whether the chats run without the app, and since sign-in (FR-RM-2). */
export function ServerPanel() {
  const { data: server, isError } = useServerStatus()
  const choose = useChooseServer()
  // Its toast says why, and the rest of the page works.
  if (isError) return null
  // What was asked for shows until rcode restarts.
  const shown = { ...server, ...(choose.isPending && choose.variables) }

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium">Server</h3>
        <p className="text-muted-foreground">
          Chats, queues, watches and schedules run in the app. A server runs
          them on their own.
        </p>
      </header>
      {server ? (
        <div className="flex flex-col gap-2">
          <Option
            isChecked={shown.isEnabled ?? false}
            isDisabled={choose.isPending}
            onChange={(isEnabled) =>
              choose.mutate({ isEnabled, startsAtLogin: false })
            }
            title="Run as a server"
          >
            Everything goes on after you quit rcode, and other devices still
            reach it, also from a browser. rcode restarts to change this.
          </Option>
          {shown.isEnabled && server.canStartAtLogin && (
            <Option
              isChecked={shown.startsAtLogin ?? false}
              isDisabled={choose.isPending}
              onChange={(startsAtLogin) =>
                choose.mutate({ isEnabled: true, startsAtLogin })
              }
              title="Start it when I sign in"
            >
              So it’s there before you open rcode, also after a restart.
            </Option>
          )}
        </div>
      ) : (
        <Skeleton className="h-16 rounded-xl" />
      )}
    </section>
  )
}

interface OptionProps {
  title: string
  children: ReactNode
  isChecked: boolean
  isDisabled: boolean
  onChange: (isChecked: boolean) => void
}

function Option({
  title,
  children,
  isChecked,
  isDisabled,
  onChange,
}: OptionProps) {
  const id = useId()
  return (
    <div className="flex gap-3 py-1">
      <Checkbox
        aria-describedby={`${id}-description`}
        checked={isChecked}
        className="mt-1"
        disabled={isDisabled}
        id={id}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
      <label className="flex-1" htmlFor={id}>
        <span className="block font-medium">{title}</span>
        <span className="block text-muted-foreground" id={`${id}-description`}>
          {children}
        </span>
      </label>
    </div>
  )
}
