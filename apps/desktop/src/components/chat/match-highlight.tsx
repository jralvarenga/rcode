import { splitBranchMatch } from "@/lib/chat/branches"

interface Props {
  text: string
  query: string
}

/** Emphasizes the parts of a search result that match the query. */
export function MatchHighlight({ text, query }: Props) {
  return splitBranchMatch(text, query).map((segment) =>
    segment.matched ? (
      <mark
        className="bg-transparent font-medium text-foreground"
        key={segment.start}
      >
        {segment.text}
      </mark>
    ) : (
      <span key={segment.start}>{segment.text}</span>
    )
  )
}
