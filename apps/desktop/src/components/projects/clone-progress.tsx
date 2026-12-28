import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@repo/ui/components/progress"

interface Props {
  /** Git's own line, like `Receiving objects:  45% (9/20)`. */
  line: string
}

/** How far a clone is. */
export function CloneProgress({ line }: Props) {
  const [, step, percent] = /^(?:remote: )?(.+?):\s+(\d+)%/.exec(line) ?? []
  return (
    <Progress
      className="min-w-0 flex-1 gap-x-3 gap-y-1.5"
      value={percent ? Number(percent) : null}
    >
      <ProgressLabel className="font-normal text-muted-foreground">
        {step ?? "Connecting"}
      </ProgressLabel>
      {percent && <ProgressValue>{() => `${percent}%`}</ProgressValue>}
    </Progress>
  )
}
