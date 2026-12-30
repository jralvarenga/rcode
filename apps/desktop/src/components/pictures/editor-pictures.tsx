import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { imagePlugin } from "@mdxeditor/editor"
import { Button } from "@repo/ui/components/button"
import { $getNodeByKey } from "lexical"
import { X } from "lucide-react"

import {
  findPending,
  isPending,
  pendingAddress,
  takePictures,
} from "@/lib/pictures/pending"
import { pictureOptions } from "@/lib/pictures/remote"
import { resolveDocumentLink } from "@/lib/pull-requests/references"
import { queryClient } from "@/lib/query-client"

/** What a Markdown editor may do with pictures. */
export type EditorPictures = {
  /** The page its text is on, whose host reads the ones it has already. */
  page?: string
  /** Whether new ones can be added, to send with the text. */
  canAdd: boolean
}

/** Drawn by the editor's styles, for one that can't be read here. */
const UNREADABLE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

/** Pictures in the editor's page, where they'll be in the text. */
export function picturesPlugin({ page, canAdd }: EditorPictures) {
  return imagePlugin({
    imageUploadHandler: canAdd ? keepPicture : null,
    imagePreviewHandler: (src) => previewPicture(src, page),
    disableImageResize: true,
    EditImageToolbar: PictureTools,
    ImageDialog: () => null,
    imagePlaceholder: () => (
      <span className="block h-24 w-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
    ),
  })
}

async function keepPicture(file: File): Promise<string> {
  const [picture] = takePictures([file])
  if (!picture) throw new Error("That isn’t a picture that can be sent.")
  return pendingAddress(picture)
}

/** Never answers the picture's own address, or the page would ask for it. */
async function previewPicture(src: string, page?: string): Promise<string> {
  if (isPending(src)) return findPending(src)?.url ?? UNREADABLE
  const address = page && resolveDocumentLink(src, page)
  if (!address) return UNREADABLE
  try {
    const { url } = await queryClient.fetchQuery(pictureOptions(page, address))
    return url
  } catch {
    return UNREADABLE
  }
}

/** The editor gives both, but its types leave them out. */
interface ToolsProps {
  nodeKey?: string
  alt?: string
}

/** Takes a picture out of the text. */
function PictureTools({ nodeKey, alt }: ToolsProps) {
  const [editor] = useLexicalComposerContext()
  return (
    <Button
      aria-label={alt ? `Remove the picture: ${alt}` : "Remove the picture"}
      className="rcode-editor-picture-remove absolute top-2 right-2 rounded-full bg-card/90"
      onClick={() =>
        editor.update(() => $getNodeByKey(nodeKey ?? "")?.remove())
      }
      size="icon-xs"
      title="Remove"
      type="button"
      variant="ghost"
    >
      <X />
    </Button>
  )
}
