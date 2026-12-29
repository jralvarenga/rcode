import { type CodeViewItem, parsePatchFiles } from "@pierre/diffs"
import { Button } from "@repo/ui/components/button"
import { FileText } from "lucide-react"
import { useMemo } from "react"

import {
  CommentedCode,
  type Notes,
} from "@/components/line-comments/commented-code"
import type { WorkspaceChanges } from "@/hooks/chat/use-workspace-changes"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { versionOf } from "@/lib/line-comments/version"

interface Props {
  /** The chat its comments are for. */
  chatId: string
  changes: WorkspaceChanges
}

export default function WorkspaceDiff({ chatId, changes }: Props) {
  const openFile = useWorkspacePanel((state) => state.openFile)
  const theme = useResolvedTheme()
  const items = useMemo(
    () =>
      parsePatchFiles(changes.patch).flatMap(({ files }) =>
        files.map(
          (file): CodeViewItem<Notes> => ({
            // Its place changes as the agent works, and its name doesn't.
            id: file.name,
            type: "diff",
            fileDiff: file,
            version: versionOf(
              file.type,
              ...file.hunks.map(({ hunkSpecs }) => hunkSpecs ?? ""),
              ...file.additionLines,
              ...file.deletionLines
            ),
          })
        )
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
    <CommentedCode
      chatId={chatId}
      items={items}
      options={{
        theme: { light: "pierre-light", dark: "pierre-dark" },
        themeType: theme,
        diffStyle: "unified",
        overflow: "wrap",
        stickyHeaders: true,
      }}
      place="changes"
      renderHeaderMetadata={(item) =>
        item.type === "diff" &&
        item.fileDiff.type !== "deleted" && (
          <Button
            aria-label={`Open ${item.fileDiff.name}`}
            onClick={() => openFile(chatId, { path: item.fileDiff.name })}
            size="icon-xs"
            title="Open file"
            variant="ghost"
          >
            <FileText />
          </Button>
        )
      }
    />
  )
}
