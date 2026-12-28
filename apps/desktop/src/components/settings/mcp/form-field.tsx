import { type ReactElement, useId } from "react"

interface Props {
  label: string
  detail?: string
  /** Gets the ids that tie it to its label and detail. */
  children: (ids: {
    id: string
    "aria-describedby": string | undefined
  }) => ReactElement
}

/** A labeled control of the server form. */
export function FormField({ label, detail, children }: Props) {
  const id = useId()
  const detailId = `${id}-detail`
  return (
    <div className="flex flex-col gap-1.5">
      <label className="font-medium" htmlFor={id}>
        {label}
      </label>
      {children({ id, "aria-describedby": detail ? detailId : undefined })}
      {detail && (
        <p className="text-xs text-muted-foreground" id={detailId}>
          {detail}
        </p>
      )}
    </div>
  )
}
