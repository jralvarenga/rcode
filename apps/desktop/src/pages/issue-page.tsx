import { IssueView } from "@/components/issues/issue-view"

interface Props {
  url: string
}

/** One issue, over the whole page. The list opens each in its own tab. */
export function IssuePage({ url }: Props) {
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <IssueView url={url} />
    </div>
  )
}
