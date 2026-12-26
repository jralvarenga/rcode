import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { lazy, Suspense } from "react"

import { CloseTerminalDialog } from "@/components/terminal/close-terminal-dialog"
import { TerminalDialogs } from "@/components/terminal/terminal-dialogs"
import { useDrawerResize } from "@/hooks/terminal/use-drawer-resize"
import {
  useIsTerminalTab,
  useTerminalKeys,
} from "@/hooks/terminal/use-terminal-keys"
import { drawerHeight } from "@/lib/terminal/height"
import { useTerminalStore } from "@/lib/terminal/store"

const TerminalPanel = lazy(() => import("@/components/terminal/terminal-panel"))

interface Props {
  scope: string
  folder?: string
  chatId?: string
}

/**
 * The integrated terminal, under the page (FR-PR-3). Each chat and project
 * has its own tabs, which go on while it's hidden. It opens like the side
 * panels: the space grows over 300ms `ease-panel`, and what is inside keeps
 * its height, so the lines never reflow on the way.
 */
export function TerminalDrawer({ scope, folder, chatId }: Props) {
  useTerminalKeys(scope, folder)
  const isOpen = useTerminalStore(({ open }) => Boolean(open[scope]))
  const { height, max, isDragging, handlers } = useDrawerResize()
  const reduceMotion = useReducedMotion()
  // That page is a terminal already, and one can't be in two places.
  const isPage = useIsTerminalTab()

  return (
    <>
      {!isPage && (
        <AnimatePresence initial={false}>
          {isOpen && (
            <motion.section
              animate={{ height }}
              aria-label="Terminal"
              className="relative shrink-0 overflow-hidden"
              exit={{ height: 0 }}
              initial={{ height: 0 }}
              key="drawer"
              transition={
                isDragging || reduceMotion
                  ? { duration: 0 }
                  : { duration: 0.3, ease: [0.32, 0.72, 0, 1] }
              }
            >
              {/* biome-ignore lint/a11y/useSemanticElements: an `hr` can't be a control */}
              <div
                aria-label="Resize terminal"
                aria-orientation="horizontal"
                aria-valuemax={max}
                aria-valuemin={drawerHeight.min}
                aria-valuenow={height}
                className="absolute inset-x-0 top-0 z-10 h-1.5 cursor-row-resize touch-none outline-hidden select-none after:absolute after:inset-x-0 after:top-0 after:h-px after:bg-border after:transition-colors hover:after:bg-ring focus-visible:after:bg-ring motion-reduce:after:transition-none"
                role="separator"
                tabIndex={0}
                {...handlers}
              />
              <div className="bg-background" style={{ height }}>
                <Suspense>
                  <TerminalPanel
                    chatId={chatId}
                    folder={folder}
                    scope={scope}
                  />
                </Suspense>
              </div>
            </motion.section>
          )}
        </AnimatePresence>
      )}
      <CloseTerminalDialog />
      <TerminalDialogs />
    </>
  )
}
