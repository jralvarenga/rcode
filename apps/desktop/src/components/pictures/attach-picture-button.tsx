import { Button } from "@repo/ui/components/button"
import { ImagePlus } from "lucide-react"
import { type ComponentProps, useRef } from "react"

import { pictureTypes } from "@/lib/pictures/pending"

interface Props
  extends Pick<
    ComponentProps<typeof Button>,
    "className" | "disabled" | "size"
  > {
  onAdd: (files: File[]) => void
}

/** Picks pictures from this computer. */
export function AttachPictureButton({
  onAdd,
  size = "icon-sm",
  ...props
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        accept={pictureTypes.join(",")}
        hidden
        multiple
        onChange={(event) => {
          onAdd(Array.from(event.currentTarget.files ?? []))
          // The same one can be picked again after it's removed.
          event.currentTarget.value = ""
        }}
        ref={input}
        type="file"
      />
      <Button
        aria-label="Add pictures"
        onClick={() => input.current?.click()}
        size={size}
        title="Add pictures, or paste or drop them"
        type="button"
        variant="ghost"
        {...props}
      >
        <ImagePlus />
      </Button>
    </>
  )
}
