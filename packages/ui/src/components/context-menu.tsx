import * as MenuPrimitive from "@ui-sdk/react/menu"
import { cn } from "cn"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import * as React from "react"

function ContextMenu({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Menu>) {
  return <MenuPrimitive.Menu {...props} />
}

function ContextMenuTrigger({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuContextTrigger>) {
  return <MenuPrimitive.MenuContextTrigger {...props} />
}

/** Scrolls the items apart from the surface, so the fade never dissolves it. */
function ContextMenuScroller({ children }: { children?: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-auto scroll-fade overflow-x-hidden overflow-y-auto p-1.5">
      {children}
    </div>
  )
}

function ContextMenuContent({
  align = "start",
  alignOffset = 4,
  side = "end",
  sideOffset = 0,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof MenuPrimitive.MenuContent>, "children"> & {
  children?: React.ReactNode
}) {
  return (
    <MenuPrimitive.MenuContent
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(
        "relative z-50 flex max-h-(--available-height) min-w-44 origin-(--transform-origin) flex-col overflow-hidden rounded-xl bg-popover/70 text-popover-foreground shadow-lg ring-1 ring-border backdrop-blur-xl transition-[opacity,scale,translate] duration-200 ease-in-out will-change-[opacity,scale,translate] outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 data-[side=bottom]:data-ending-style:-translate-y-1 data-[side=bottom]:data-starting-style:-translate-y-1 data-[side=left]:data-ending-style:translate-x-1 data-[side=left]:data-starting-style:translate-x-1 data-[side=right]:data-ending-style:-translate-x-1 data-[side=right]:data-starting-style:-translate-x-1 data-[side=top]:data-ending-style:translate-y-1 data-[side=top]:data-starting-style:translate-y-1 motion-reduce:transition-none",
        className
      )}
      {...props}
    >
      <ContextMenuScroller>{children}</ContextMenuScroller>
    </MenuPrimitive.MenuContent>
  )
}

function ContextMenuGroup({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuGroup>) {
  return <MenuPrimitive.MenuGroup {...props} />
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuGroupLabel> & {
  inset?: boolean
}) {
  return (
    <MenuPrimitive.MenuGroupLabel
      data-inset={inset}
      className={cn(
        "px-2.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-8",
        className
      )}
      {...props}
    />
  )
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuItem> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MenuPrimitive.MenuItem
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/context-menu-item relative flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-hidden transition-colors duration-100 select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive motion-reduce:transition-none dark:data-[variant=destructive]:data-highlighted:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground data-highlighted:[&_svg:not([class*='text-'])]:text-accent-foreground data-[variant=destructive]:*:[svg]:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function ContextMenuSub({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuSub>) {
  return <MenuPrimitive.MenuSub {...props} />
}

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof MenuPrimitive.MenuSubTrigger>,
  "children"
> & {
  children?: React.ReactNode
  inset?: boolean
}) {
  return (
    <MenuPrimitive.MenuSubTrigger
      data-inset={inset}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-hidden transition-colors duration-100 select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:pl-8 motion-reduce:transition-none data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground data-highlighted:[&_svg:not([class*='text-'])]:text-accent-foreground",
        className
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </MenuPrimitive.MenuSubTrigger>
  )
}

function ContextMenuSubContent({
  align = "start",
  alignOffset = -3,
  side = "end",
  sideOffset = 4,
  className,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof MenuPrimitive.MenuSubContent>,
  "children"
> & { children?: React.ReactNode }) {
  return (
    <MenuPrimitive.MenuSubContent
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(
        "relative z-50 flex max-h-(--available-height) w-auto min-w-36 origin-(--transform-origin) flex-col overflow-hidden rounded-xl bg-popover/70 text-popover-foreground shadow-lg ring-1 ring-border backdrop-blur-xl transition-[opacity,scale,translate] duration-200 ease-in-out will-change-[opacity,scale,translate] outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    >
      <ContextMenuScroller>{children}</ContextMenuScroller>
    </MenuPrimitive.MenuSubContent>
  )
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  value,
  ...props
}: Omit<
  React.ComponentProps<typeof MenuPrimitive.MenuCheckboxItem>,
  "children" | "value"
> & {
  children?: React.ReactNode
  inset?: boolean
  value?: string
}) {
  const id = React.useId()

  return (
    <MenuPrimitive.MenuCheckboxItem
      value={value ?? id}
      data-inset={inset}
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-sm outline-hidden transition-colors duration-100 select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:pl-8 motion-reduce:transition-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute right-2.5 flex items-center justify-center text-muted-foreground">
        <MenuPrimitive.MenuItemIndicator>
          <CheckIcon className="size-3.5" />
        </MenuPrimitive.MenuItemIndicator>
      </span>
      {children}
    </MenuPrimitive.MenuCheckboxItem>
  )
}

function ContextMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuRadioGroup>) {
  return <MenuPrimitive.MenuRadioGroup {...props} />
}

function ContextMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: Omit<
  React.ComponentProps<typeof MenuPrimitive.MenuRadioItem>,
  "children"
> & {
  children?: React.ReactNode
  inset?: boolean
}) {
  return (
    <MenuPrimitive.MenuRadioItem
      data-inset={inset}
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-sm outline-hidden transition-colors duration-100 select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-inset:pl-8 motion-reduce:transition-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none absolute right-2.5 flex items-center justify-center text-muted-foreground">
        <MenuPrimitive.MenuItemIndicator>
          <CheckIcon className="size-3.5" />
        </MenuPrimitive.MenuItemIndicator>
      </span>
      {children}
    </MenuPrimitive.MenuRadioItem>
  )
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.MenuSeparator>) {
  return (
    <MenuPrimitive.MenuSeparator
      className={cn("-mx-1.5 my-1.5 h-px bg-border", className)}
      {...props}
    />
  )
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/context-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
}
