import { parsePatchFiles } from "@pierre/diffs"
import { CodeView } from "@pierre/diffs/react"
import { useMemo } from "react"
import type { WorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"

export default function WorkspaceDiff({
  changes,
}: {
  changes: WorkspaceChanges
}) {
  const theme = useResolvedTheme()
  const items = useMemo(
    () =>
      parsePatchFiles(changes.patch).flatMap(({ files }) =>
        files.map((file, index) => ({
          id: `${index}:${file.name}`,
          type: "diff" as const,
          fileDiff: file,
        }))
      ),
    [changes.patch]
  )

  if (changes.truncated || items.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        {changes.truncated
          ? "This diff is too large to display."
          : "No changes in this checkout."}
      </p>
    )
  }
  return (
    <CodeView
      className="h-full scroll-fade overflow-y-auto overscroll-contain"
      items={items}
      options={{
        theme: { light: "pierre-light", dark: "pierre-dark" },
        themeType: theme,
        diffStyle: "unified",
        overflow: "wrap",
        stickyHeaders: true,
      }}
    />
  )
}
