import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"
import { CircleAlert, CircleCheck, LoaderCircle, Plug } from "lucide-react"

import { Row } from "@/components/settings/connection/row"
import { testAgentConnection } from "@/lib/agents/connection"
import type { AgentProvider } from "@/lib/agents/providers"

interface Props {
  provider: AgentProvider
}

/**
 * Checks that rcode can really talk to the CLI over its agent protocol. It
 * only shakes hands, so it costs no tokens.
 */
export function ConnectionTest({ provider }: Props) {
  const test = useMutation({
    mutationFn: () => testAgentConnection(provider.id),
  })
  const failure =
    test.error?.message ??
    (test.data && !test.data.ok
      ? (test.data.message ?? `${provider.cli} didn’t answer.`)
      : null)

  return (
    <Row
      icon={Plug}
      title="Connection"
      description={
        <p role="status">
          {failure ? (
            <span className="flex items-start gap-1.5 text-destructive">
              <CircleAlert
                aria-hidden="true"
                className="mt-0.75 size-3.5 shrink-0"
              />
              {failure}
            </span>
          ) : test.data ? (
            <span className="flex items-center gap-1.5 text-foreground">
              <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />
              Answered over {test.data.protocol} in{" "}
              {(test.data.elapsedMs / 1000).toFixed(1)} s
            </span>
          ) : (
            "Check that rcode can talk to it. Uses no tokens."
          )}
        </p>
      }
      action={
        <Button
          size="sm"
          variant="outline"
          aria-label={`Test the connection to ${provider.cli}`}
          disabled={test.isPending}
          onClick={() => test.mutate()}
        >
          {test.isPending ? (
            <LoaderCircle
              aria-hidden="true"
              className="motion-safe:animate-spin"
            />
          ) : null}
          Test
        </Button>
      }
    />
  )
}
