import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { splitFrontmatter } from "@/lib/projects/markdown"
import type { Project } from "@/models/project"

/** About twelve lines, enough to know what the project is. */
const FOLDED_HEIGHT = 340

interface Props {
  project: Project
  /** The file it's in, which its links start from. */
  path: string
  text: string
}

/** A description to read. A long one starts folded. */
export function DescriptionText({ project, path, text }: Props) {
  const contentRef = useRef<HTMLDivElement>(null)
  const [isLong, setLong] = useState(false)
  const [isOpen, setOpen] = useState(false)

  useEffect(() => {
    const content = contentRef.current
    if (!content) return
    const observer = new ResizeObserver(() =>
      // Not worth folding for a line or two.
      setLong(content.offsetHeight > FOLDED_HEIGHT + 60)
    )
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  const isFolded = isLong && !isOpen

  return (
    <>
      <div
        className={cn(
          "overflow-hidden",
          isFolded && "mask-b-from-60% mask-b-to-100%"
        )}
        style={isFolded ? { maxHeight: FOLDED_HEIGHT } : undefined}
      >
        <div className="px-5 pt-1 pb-6 select-text" ref={contentRef}>
          <WorkspaceProvider
            base={path.replace(/[\\/][^\\/]*$/, "")}
            chatId={project.id}
            folder={project.folders[0]}
          >
            <Markdown isStreaming={false} text={splitFrontmatter(text).body} />
          </WorkspaceProvider>
        </div>
      </div>
      {isLong && (
        <Button
          aria-expanded={isOpen}
          className="h-10 w-full gap-1.5 rounded-none border-t border-border font-normal text-muted-foreground"
          onClick={() => setOpen(!isOpen)}
          variant="ghost"
        >
          {isOpen ? "Show less" : "Read all of it"}
          <ChevronDown
            className={cn(
              "size-3.5 transition-transform duration-200 motion-reduce:transition-none",
              isOpen && "rotate-180"
            )}
          />
        </Button>
      )}
    </>
  )
}
