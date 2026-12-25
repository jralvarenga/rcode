import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"

import { ErrorDetails } from "@/components/error-details"
import { DescriptionSheet } from "@/components/projects/description/description-sheet"
import { DescriptionText } from "@/components/projects/description/description-text"
import {
  acceptProposal,
  type Describing,
  dismissDescribing,
  WRITE_FAILED,
} from "@/lib/projects/describe"

interface Props {
  projectId: string
  run: Describing
  onRetry: () => void
}

/** What an agent wrote and isn't saved yet, or that there is nothing. */
export function DescriptionProposal({ projectId, run, onRetry }: Props) {
  const { project, path, proposal, error, before } = run
  // The first one is saved by itself.
  const isSaving = proposal && before === null && !error
  const accepting = useMutation({ mutationFn: acceptProposal })
  return (
    <DescriptionSheet
      actions={
        !isSaving && (
          <>
            <Button
              disabled={accepting.isPending}
              onClick={() => dismissDescribing(projectId)}
              size="sm"
              variant="ghost"
            >
              {proposal ? "Discard" : "Close"}
            </Button>
            <Button
              disabled={accepting.isPending}
              onClick={proposal ? () => accepting.mutate(projectId) : onRetry}
              size="sm"
            >
              {!proposal
                ? "Try again"
                : before === null
                  ? "Save"
                  : error
                    ? "Replace anyway"
                    : "Replace"}
            </Button>
          </>
        )
      }
      note={proposal && !isSaving ? "New version, not saved" : undefined}
      path={path}
      project={project}
    >
      {proposal ? (
        <DescriptionText path={path} project={project} text={proposal} />
      ) : (
        <p className="flex items-center gap-1.5 px-5 pb-4 text-sm text-muted-foreground">
          Nothing was written.
          {error && <ErrorDetails message={error} title={WRITE_FAILED} />}
        </p>
      )}
    </DescriptionSheet>
  )
}
