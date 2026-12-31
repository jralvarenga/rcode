import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { KeyRound } from "lucide-react"
import { useRef, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { Row } from "@/components/settings/connection/row"
import { KeyForm } from "@/components/settings/providers/key-form"
import { SavedKey } from "@/components/settings/providers/saved-key"
import { useAgentKeys, useChangeAgentKey } from "@/hooks/agents/use-agent-keys"
import { useKeepFocus } from "@/hooks/use-keep-focus"
import type { AgentProvider } from "@/lib/agents/providers"

interface Props {
  provider: AgentProvider
}

/** The API keys rcode gives a provider's CLI, kept on this computer. */
export function ProviderKeys({ provider }: Props) {
  const { data: keys, error, refetch } = useAgentKeys(provider.id)
  const change = useChangeAgentKey(provider.id)
  const [isAdding, setIsAdding] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const contentRef = useRef<HTMLDivElement>(null)
  const saved = keys?.filter(({ isSaved }) => isSaved) ?? []
  const missing = keys?.filter(({ isSaved }) => !isSaved) ?? []
  useKeepFocus(contentRef, `${isAdding} ${saved.length}`)

  if (!keys) {
    return (
      <Row
        action={null}
        description={
          error ? (
            <LoadFailed
              refetch={refetch}
              title="Couldn’t read your saved API keys"
            >
              Your saved keys aren’t available right now.
            </LoadFailed>
          ) : (
            <Skeleton className="h-4 w-56 max-w-full" />
          )
        }
        icon={KeyRound}
        title="API keys"
      />
    )
  }
  if (keys.length === 0) return null

  return (
    <Row
      icon={KeyRound}
      title={keys.length > 1 ? "API keys" : "API key"}
      description={
        saved.length > 0
          ? `Only ${provider.cli} gets ${saved.length > 1 ? "them" : "it"}.`
          : `Use ${provider.cli} with an API key instead of an account.`
      }
      action={
        missing.length > 0 && !isAdding ? (
          <Button
            aria-label={`Add an API key for ${provider.name}`}
            onClick={() => setIsAdding(true)}
            size="sm"
            variant="outline"
          >
            Add key
          </Button>
        ) : null
      }
    >
      <div
        className={cn(
          "flex flex-col gap-4 outline-none",
          // Nothing to show takes no room in the row.
          saved.length === 0 && !isAdding && "absolute"
        )}
        ref={contentRef}
        tabIndex={-1}
      >
        <p className="sr-only" role="status">
          {announcement}
        </p>
        {saved.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {saved.map((key) => (
              <SavedKey
                isBusy={change.isPending}
                key={key.variable}
                label={key.label}
                onRemove={() =>
                  change.mutate(
                    { variable: key.variable },
                    { onSuccess: () => setAnnouncement(`${key.label} removed`) }
                  )
                }
                variable={key.variable}
              />
            ))}
          </ul>
        ) : null}
        {isAdding && missing.length > 0 ? (
          <KeyForm
            isSaving={change.isPending}
            keys={missing}
            onCancel={() => setIsAdding(false)}
            onSave={(variable, value) =>
              change.mutate(
                { variable, value },
                {
                  onSuccess: () => {
                    setIsAdding(false)
                    setAnnouncement("Key saved")
                  },
                }
              )
            }
          />
        ) : null}
      </div>
    </Row>
  )
}
