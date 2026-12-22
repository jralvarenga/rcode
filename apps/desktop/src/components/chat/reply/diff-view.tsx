import {
  CodeBlock,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"

import { DiffLines } from "@/components/chat/reply/diff-lines"
import { LineCount } from "@/components/chat/reply/line-count"
import { relativePath } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"

interface Props {
  diff: FileDiff
  folder: string | undefined
  className?: string
}

/** The lines an agent changed in one file. */
export function DiffView({ diff, folder, className }: Props) {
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
      <DiffLines className={className} diff={diff} />
    </CodeBlock>
  )
}
