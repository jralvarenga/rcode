import { Button } from "@repo/ui/components/button"
import { CloudOff } from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { openProjectDialog } from "@/lib/projects/dialog"
import { describeRepository } from "@/lib/settings/repository"
import type { SyncedProject } from "@/models/synced-project"

interface Props {
  entries: readonly SyncedProject[]
}

/**
 * The synced projects that are only on other computers, to fetch or to take out
 * of the synced settings.
 */
export function MissingProjects({ entries }: Props) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm text-muted-foreground">Not on this computer</h2>
      <ul className="-mx-3 flex flex-col gap-0.5">
        {entries.map((entry) => (
          <li className="flex h-16 items-center gap-4 px-3" key={entry.id}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60">
              <ProjectGlyph
                className="size-5 opacity-50"
                project={{ ...entry, folders: [] }}
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-muted-foreground">
                {entry.name}
              </span>
              <span className="truncate text-sm text-muted-foreground">
                {entry.repositories
                  .map(({ url }) => describeRepository(url).name)
                  .join(", ")}
              </span>
            </span>
            <Button
              aria-label={`Fetch ${entry.name}`}
              onClick={() => openProjectDialog({ kind: "fetch", entry })}
              size="sm"
              variant="outline"
            >
              Fetch
            </Button>
            <Button
              aria-label={`Take ${entry.name} out of settings`}
              className="text-muted-foreground"
              onClick={() => openProjectDialog({ kind: "unsync", entry })}
              size="icon-sm"
              title="Take out of settings…"
              variant="ghost"
            >
              <CloudOff />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
