import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { Map as MapIcon, Square } from "lucide-react"

import { ErrorDetails } from "@/components/error-details"
import { CatMascot } from "@/components/mascot/cat-mascot"
import { usePreferences } from "@/lib/chat/preferences"
import type { GuideRun } from "@/lib/review-guides/store"

interface Props {
  run: GuideRun | undefined
  /** What the change is called on its host: pull request, merge request. */
  term: string
  onWrite: () => void
  onStop: () => void
}

/** The Guide tab before there is a guide: none yet, being written, or failed. */
export function GuideStart({ run, term, onWrite, onStop }: Props) {
  const hasCat = usePreferences((state) => state.showCat)
  const isWriting = run?.status === "writing"
  const animation = isWriting
    ? "reading"
    : run?.status === "failed"
      ? "error"
      : "idle"

  return (
    <div className="flex min-h-0 flex-1 scroll-fade flex-col items-center overflow-y-auto px-6 py-10">
      <div className="my-auto flex w-full max-w-md flex-col items-center gap-5">
        {hasCat && <CatMascot animation={animation} size={96} />}
        <div
          className="flex flex-col gap-1.5 text-center text-balance"
          role="status"
        >
          <p className="text-base font-medium">
            {isWriting
              ? "Writing the guide"
              : run?.status === "failed"
                ? "The guide couldn’t be written"
                : "No guide yet"}
          </p>
          <p className="text-sm text-muted-foreground">
            {isWriting
              ? "The agent reads the change and plans a tour of it. This takes a few minutes, and goes on if you leave this page."
              : `An agent reads this ${term} and walks you through it, stop by stop, with the few places to look closely. It can only read.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isWriting ? (
            <>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner aria-hidden="true" />
                Reading
              </span>
              <Button onClick={onStop} size="sm" variant="ghost">
                <Square aria-hidden="true" />
                Stop
              </Button>
            </>
          ) : (
            <>
              <Button onClick={onWrite} size="sm">
                <MapIcon aria-hidden="true" />
                {run?.status === "failed" ? "Try again" : "Write guide"}
              </Button>
              {run?.status === "failed" && (
                <ErrorDetails
                  message={run.error}
                  title="Couldn’t write the guide"
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
