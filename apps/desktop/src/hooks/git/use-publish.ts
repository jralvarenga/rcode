import { toast } from "@repo/ui/components/toast"
import { useMutation } from "@tanstack/react-query"

import { gitKey } from "@/hooks/git/use-git-mutations"
import { showError } from "@/lib/errors"
import { openLink } from "@/lib/external"
import { publishRepository } from "@/lib/git/commands"
import type { GitTarget } from "@/lib/git/dialogs"
import { refreshGit } from "@/lib/git/refresh"
import { hostName } from "@/lib/pull-requests/hosts"
import type { GitHost, Visibility } from "@/models/git"

export type PublishVariables = {
  host: GitHost
  hostname: string
  repository: string
  visibility: Visibility
}

/**
 * Makes the repository on its host and pushes to it. A push that fails after
 * it was made is said apart, since then it only has to be pushed again.
 */
export function usePublish({ checkout, folder }: GitTarget) {
  return useMutation({
    mutationKey: gitKey(checkout),
    scope: { id: `git:${checkout}` },
    mutationFn: async (variables: PublishVariables) => {
      const published = await publishRepository({
        folder: checkout,
        ...variables,
      })
      const { repository, url, branch, pushError } = published
      if (pushError) {
        showError(pushError, `Created ${repository}, but couldn’t push`)
        return
      }
      toast.success(
        branch ? `Published ${repository}` : `Created ${repository}`,
        {
          description: branch
            ? undefined
            : "Commit and push to put your code there.",
          action: {
            label: `Open on ${hostName(variables.host)}`,
            onAction: () => openLink(url),
          },
        }
      )
    },
    onSettled: () => refreshGit(checkout, folder),
    meta: { errorTitle: "Couldn’t publish the repository" },
  })
}
