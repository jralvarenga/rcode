import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"

import { RepositoryForm } from "@/components/settings/sync/repository-form"
import { useHostStatus } from "@/hooks/accounts/use-host-status"
import { useCreateSettings } from "@/hooks/settings/use-settings-sync"
import { useSettings } from "@/hooks/use-settings"

interface Props {
  onCreated: () => void
}

/** Names the new repository, or asks for the GitHub account it needs. */
export function CreateRepository({ onCreated }: Props) {
  const { data: github, isPending, isError } = useHostStatus("github")
  const { open } = useSettings()
  const create = useCreateSettings()
  const account = github?.accounts.find(({ active }) => active)

  if (isPending && !isError) return <Skeleton className="h-9 rounded-lg" />
  if (!account) {
    return (
      <div className="flex items-center justify-between gap-4">
        <p className="text-muted-foreground">
          Sign in to GitHub first, so rcode can create it for you.
        </p>
        <Button onClick={() => open("accounts")} size="sm" variant="outline">
          Open Accounts
        </Button>
      </div>
    )
  }
  return (
    <RepositoryForm
      detail="Only you can see it. Then connect it on your other computers."
      initial="rcode-settings"
      isPending={create.isPending}
      label="Name of the repository"
      onSubmit={(name) => create.mutate(name, { onSettled: onCreated })}
      placeholder="rcode-settings"
      prefix={account.login ? `${account.login}/` : undefined}
      submitLabel="Create"
    />
  )
}
