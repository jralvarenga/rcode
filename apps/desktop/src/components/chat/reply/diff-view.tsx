import {
  CodeBlock,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"
import { DiffLines } from "@/components/chat/reply/diff-lines"
import { LineCount } from "@/components/chat/reply/line-count"
import type { DiffComments } from "@/hooks/line-comments/use-diff-comments"
import { relativePath } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"

interface Props {
  diff: FileDiff
  folder: string | undefined
  className?: string
  /** Where comments on its lines go. Without it they can only be read. */
  comments?: DiffComments
}

/** The lines an agent changed in one file. */
export function DiffView({ diff, folder, className, comments }: Props) {
  return (
    <CodeBlock size="sm">
      <CodeBlockHeader>
        <CodeBlockTitle className="font-normal" title={diff.path}>
          {relativePath(diff.path, folder)}
        </CodeBlockTitle>
        <LineCount
          added={diff.added}
          className="ms-auto"
          removed={diff.removed}
        />
      </CodeBlockHeader>
      <DiffLines className={className} comments={comments} diff={diff} />
    </CodeBlock>
  )
}
