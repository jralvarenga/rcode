import { Button } from "@repo/ui/components/button"

import { WebhookRow } from "@/components/workflows/webhook-row"
import { useSettings } from "@/hooks/use-settings"
import { useHookOrigin } from "@/hooks/workflows/use-hook-origin"
import { describeReach } from "@/lib/workflows/hook-address"
import type { WebhookTrigger, Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
}

/** A workflow's webhooks, with where their addresses work. */
export function WebhooksSection({ workflow }: Props) {
  const { open } = useSettings()
  const origin = useHookOrigin()
  const hooks = workflow.triggers.filter(
    (trigger): trigger is WebhookTrigger => trigger.type === "webhook"
  )
  if (!hooks.length) return null
  return (
    <section aria-label="Webhooks">
      <h2 className="mb-2.5 flex h-6 items-center px-1 text-sm font-medium">
        Webhooks
      </h2>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card dark:bg-card/60">
        {hooks.map((trigger) => (
          <WebhookRow
            key={trigger.name}
            origin={origin}
            trigger={trigger}
            workflowId={workflow.id}
          />
        ))}
      </ul>
      {origin && (
        <p className="mt-2 flex flex-wrap items-center gap-x-1 px-1 text-xs text-muted-foreground">
          {describeReach(origin)}
          {origin.kind !== "relay" && (
            <Button
              className="h-auto p-0 text-xs"
              onClick={() => open("remote")}
              variant="link"
            >
              Open Remote access
            </Button>
          )}
        </p>
      )}
      {!workflow.isEnabled && (
        <p className="mt-1 px-1 text-xs text-muted-foreground">
          Its triggers are paused, so requests are turned away.
        </p>
      )}
    </section>
  )
}
