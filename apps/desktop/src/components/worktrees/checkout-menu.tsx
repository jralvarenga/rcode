import type { ComponentProps, ReactElement, ReactNode } from "react"

import { CheckoutList } from "@/components/worktrees/checkout-list"
import { MenuPopover } from "@/components/worktrees/menu-popover"

interface Props extends Omit<ComponentProps<typeof CheckoutList>, "onDone"> {
  trigger: ReactElement
  children: ReactNode
}

/** A button to find a branch or an open pull request to check out. */
export function CheckoutMenu({ trigger, children, ...list }: Props) {
  return (
    <MenuPopover
      content={(close) => <CheckoutList {...list} onDone={close} />}
      trigger={trigger}
    >
      {children}
    </MenuPopover>
  )
}
