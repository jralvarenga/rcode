import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@repo/ui/components/progress"

interface Props {
  label: string
  /** From 0 to 100. */
  percent: number
  detail?: string
}

/** One labelled bar of the usage card. */
export function UsageMeter({ label, percent, detail }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <Progress className="gap-x-3 gap-y-1.5" value={percent}>
        <ProgressLabel className="font-normal">{label}</ProgressLabel>
        <ProgressValue>{() => `${Math.round(percent)}% used`}</ProgressValue>
      </Progress>
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </div>
  )
}
