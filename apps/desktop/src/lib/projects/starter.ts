import { SUGGESTED_SYMBOL } from "@/lib/projects/icons"
import type { Project } from "@/models/project"
import {
  PROJECT_FILE_SCHEMA_URL,
  type ProjectFile,
} from "@/models/project-file"

/**
 * A first `rcode.json` from what the project has: the symbol someone picked
 * for it before, and the scripts that run here. Nothing else, since the rest of its
 * settings are this person's.
 */
export function starterProjectFile(
  project: Pick<Project, "icon" | "scripts">
): string {
  const scripts = (project.scripts ?? [])
    .filter(({ isPending }) => !isPending)
    .map(({ name, command, runsInWorktrees }) => ({
      name,
      command,
      ...(runsInWorktrees && { runsInWorktrees }),
    }))
  const { icon } = project
  const file: ProjectFile = {
    $schema: PROJECT_FILE_SCHEMA_URL,
    ...(icon.kind === "symbol" &&
      icon.name !== SUGGESTED_SYMBOL && {
        icon: { symbol: icon.name, color: icon.color },
      }),
    ...(scripts.length > 0 && { scripts }),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}
