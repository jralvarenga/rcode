import { Button } from "@repo/ui/components/button"
import { FolderGit2 } from "lucide-react"

import { HostIcon } from "@/components/host-icon"
import { CatMascot } from "@/components/mascot/cat-mascot"
import { usePreferences } from "@/lib/chat/preferences"
import { describeRepository } from "@/lib/settings/repository"
import { describeSource } from "@/lib/skills/describe"

/** How many repositories fit under the text. */
const SHOWN = 4

interface Props {
  /** The repository being read. */
  pending: string | undefined
  /** The ones that skills were added from before. */
  sources: readonly { source: string; count: number }[]
  onPick: (source: string) => void
}

/** What the dialog shows until a repository was read. */
export function SourceStart({ pending, sources, onPick }: Props) {
  const hasCat = usePreferences((state) => state.showCat)
  return (
    <div className="flex min-h-0 flex-1 scroll-fade flex-col items-center overflow-y-auto px-6 py-10">
      <div className="my-auto flex w-full max-w-sm flex-col items-center gap-6">
        {hasCat && (
          <CatMascot
            animation={pending ? "searching" : "look-around"}
            size={128}
          />
        )}
        <div
          className="flex flex-col gap-1.5 text-center text-balance"
          role="status"
        >
          <p className="text-base font-medium">
            {pending ? "Looking for skills" : "Add skills from a repository"}
          </p>
          <p className="text-muted-foreground">
            {pending ? (
              <span className="font-mono text-xs break-all">{pending}</span>
            ) : (
              "Agents do what a skill says, so you can read each one before you install it."
            )}
          </p>
        </div>
        {!pending && sources.length > 0 && (
          <ul
            aria-label="Repositories you used before"
            className="flex w-full flex-col"
          >
            {sources.slice(0, SHOWN).map(({ source, count }) => {
              const { host } = describeRepository(source)
              return (
                <li key={source}>
                  <Button
                    className="h-10 w-full justify-start gap-3 px-3 font-normal"
                    onClick={() => onPick(source)}
                    variant="ghost"
                  >
                    {host ? (
                      <HostIcon host={host} />
                    ) : (
                      <FolderGit2 className="text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-left font-mono text-xs">
                      {describeSource(source)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {count} added
                    </span>
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
