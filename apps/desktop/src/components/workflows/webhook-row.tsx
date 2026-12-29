import { Button } from "@repo/ui/components/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { Check, Copy, RefreshCw, Webhook } from "lucide-react"
import { useState } from "react"

import { RotateHookDialog } from "@/components/workflows/rotate-hook-dialog"
import { useCopy } from "@/hooks/use-copy"
import {
  HIDDEN_TOKEN,
  type HookOrigin,
  hookAddress,
} from "@/lib/workflows/hook-address"
import { hookIdOf } from "@/lib/workflows/webhook"
import type { WebhookTrigger } from "@/models/workflow"

interface Props {
  workflowId: string
  trigger: WebhookTrigger
  origin: HookOrigin | undefined
}

/** One webhook: its name, its address with the token hidden, and actions. */
export function WebhookRow({ workflowId, trigger, origin }: Props) {
  const { name, token, filters } = trigger
  const [isCopied, copy] = useCopy()
  const [isRotating, setRotating] = useState(false)
  const hookId = hookIdOf(workflowId, name)
  const address = origin && hookAddress(origin, hookId, token)
  const shown = origin && hookAddress(origin, hookId, HIDDEN_TOKEN)
  const tests = filters?.length ?? 0
  return (
    <li className="flex min-h-15 items-center gap-3 px-3 py-2">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 [&_svg]:size-4.5">
        <Webhook aria-hidden="true" className="text-muted-foreground" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium" title={name}>
          {name}
          {tests > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {tests === 1 ? "1 filter" : `${tests} filters`}
            </span>
          )}
        </span>
        <span
          className="truncate font-mono text-xs text-muted-foreground"
          title={shown}
        >
          {shown ?? "No address yet"}
        </span>
      </span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={`Copy the address of ${name}`}
              className="text-muted-foreground"
              disabled={!address}
              onClick={() => address && copy(address)}
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          {isCopied ? <Check /> : <Copy />}
        </TooltipTrigger>
        <TooltipContent>{isCopied ? "Copied" : "Copy address"}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={`Change the address of ${name}`}
              className="text-muted-foreground"
              onClick={() => setRotating(true)}
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <RefreshCw />
        </TooltipTrigger>
        <TooltipContent>Change address</TooltipContent>
      </Tooltip>
      <RotateHookDialog
        name={name}
        onOpenChange={setRotating}
        open={isRotating}
        workflowId={workflowId}
      />
    </li>
  )
}
