import type { ReactNode, RefObject } from "react"

import { AgentCursor } from "@/components/browser/agent-cursor"
import { BrowserCanvas } from "@/components/browser/browser-canvas"
import { PageMenu } from "@/components/browser/page-menu"
import { usePageInput } from "@/hooks/browser/use-page-input"
import type { BrowserTab } from "@/lib/browser/store"
import { pageName } from "@/lib/browser/url"

interface Props {
  tab: BrowserTab
  /** How large it's drawn, against the page's own size. */
  scale: number
  /** Gets the keys for the page. */
  keys?: RefObject<HTMLTextAreaElement | null>
  onFocusAddress?: () => void
  children?: ReactNode
}

const nothing = () => {}

/** A page that takes the mouse and the keyboard, as large as its parent. */
export function PageSurface({
  tab,
  scale,
  keys,
  onFocusAddress = nothing,
  children,
}: Props) {
  const { id, session, page, pointer, isAgentActing } = tab
  const input = usePageInput(tab, scale, onFocusAddress)
  const name = pageName(tab)
  return (
    <>
      <div
        className="absolute inset-0 touch-none"
        style={{ cursor: page?.cursor }}
        {...input.pointer}
      >
        {session && (
          <BrowserCanvas key={session} label={name} session={session} />
        )}
        {/* Takes the keys, input methods and paste for the page. */}
        <textarea
          aria-label={`${name}, page`}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="pointer-events-none absolute top-0 left-0 size-px resize-none opacity-0 outline-none"
          ref={keys}
          spellCheck={false}
          {...input.keyboard}
        />
      </div>
      {pointer && (
        <AgentCursor
          isActing={isAgentActing === true}
          pointer={pointer}
          scale={scale}
        />
      )}
      {children}
      {page?.menu && <PageMenu menu={page.menu} scale={scale} tabId={id} />}
    </>
  )
}
