import { type Binding, forPlatform, type Platform } from "@/lib/shortcuts/keys"

/** Where a shortcut works. */
export type ShortcutScope =
  | "global"
  | "everywhere"
  | "page"
  | "list"
  | "pullRequest"
  | "composer"
  | "modelPicker"
  | "terminal"

type ScopeInfo = {
  /** Where it works, as the Keyboard page says it. */
  label: string
  /** Whether keys there type text, so a bare letter would never reach it. */
  typesText: boolean
  /** The places whose keys reach it too, so they can't have the same ones. */
  overlaps: readonly ShortcutScope[]
}

/**
 * The places shortcuts work. A terminal, the composer and the model picker
 * take their keys before the window does, so theirs can be the window's too
 * (⌘W closes a terminal there and a tab elsewhere).
 */
export const shortcutScopes: Record<ShortcutScope, ScopeInfo> = {
  global: {
    label: "In any app",
    typesText: true,
    overlaps: [
      "global",
      "everywhere",
      "page",
      "list",
      "pullRequest",
      "composer",
      "modelPicker",
      "terminal",
    ],
  },
  everywhere: {
    label: "Everywhere",
    typesText: true,
    overlaps: ["everywhere", "page", "list", "pullRequest", "composer"],
  },
  page: {
    label: "Outside text fields",
    typesText: false,
    overlaps: ["everywhere", "page", "list", "pullRequest"],
  },
  list: {
    label: "In the pull request list",
    typesText: false,
    overlaps: ["everywhere", "page", "list"],
  },
  pullRequest: {
    label: "On a pull request",
    typesText: false,
    overlaps: ["everywhere", "page", "pullRequest"],
  },
  composer: {
    label: "In the composer",
    typesText: true,
    overlaps: ["everywhere", "composer"],
  },
  modelPicker: {
    label: "In the model picker",
    typesText: true,
    overlaps: ["modelPicker"],
  },
  terminal: {
    label: "In a terminal",
    typesText: true,
    overlaps: ["terminal"],
  },
}

export const shortcutGroups = [
  "General",
  "Tabs",
  "Chat",
  "Terminal",
  "Pull requests",
] as const

export type ShortcutGroup = (typeof shortcutGroups)[number]

/** An item of the macOS menu bar that shows a shortcut and runs it. */
export type MenuItemId = "new-tab" | "reopen-tab" | "close-tab" | "close-window"

type Keys = readonly string[]

type Definition = {
  name: string
  group: ShortcutGroup
  scope: ShortcutScope
  /** Its keys before anyone changes them. `mod` is ⌘ on a Mac, Ctrl elsewhere. */
  keys: Keys | { mac: Keys; other: Keys }
  /** Only on a Mac, where the menu bar runs it. */
  isMacOnly?: boolean
  /** Its menu bar item, which shows the first of its keys. */
  menu?: MenuItemId
  /** Comes before every other place, a terminal included. */
  isFirst?: boolean
}

const TAB_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8] as const
const MODEL_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/** The shortcuts that go to the first eight tabs, in order. */
export const goToTabIds = TAB_NUMBERS.map(
  (number) => `tabs.go${number}` as const
)

/** The shortcuts that choose the first nine models listed, in order. */
export const pickModelIds = MODEL_NUMBERS.map(
  (number) => `models.pick${number}` as const
)

function numbered<T extends string, N extends number>(
  prefix: T,
  numbers: readonly N[],
  make: (number: N) => Definition
) {
  return Object.fromEntries(
    numbers.map((number) => [`${prefix}${number}`, make(number)])
  ) as Record<`${T}${N}`, Definition>
}

/**
 * Every shortcut of rcode. **The ids are saved and synced, so never rename
 * one.** Text editing in a field, Escape, the arrows, Enter in dialogs and
 * ⌘-click are fixed and aren't here.
 */
const definitions = {
  "settings.open": {
    name: "Open Settings",
    group: "General",
    scope: "everywhere",
    keys: ["mod+,"],
  },
  "palette.open": {
    name: "Search chats, messages and commands",
    group: "General",
    scope: "everywhere",
    keys: ["mod+k"],
  },
  "sidebar.toggle": {
    name: "Show or hide the sidebar",
    group: "General",
    scope: "everywhere",
    keys: ["mod+b"],
  },
  "history.back": {
    name: "Go back",
    group: "General",
    scope: "page",
    keys: ["mod+["],
  },
  "history.forward": {
    name: "Go forward",
    group: "General",
    scope: "page",
    keys: ["mod+]"],
  },
  "appearance.toggleMode": {
    name: "Switch between light and dark",
    group: "General",
    scope: "page",
    keys: ["d"],
  },
  "window.close": {
    name: "Close the window",
    group: "General",
    scope: "everywhere",
    keys: ["mod+shift+w"],
    isMacOnly: true,
    menu: "close-window",
  },
  "tabs.new": {
    name: "New chat",
    group: "Tabs",
    scope: "everywhere",
    keys: ["mod+t", "mod+n"],
    menu: "new-tab",
  },
  "tabs.close": {
    name: "Close the tab",
    group: "Tabs",
    scope: "everywhere",
    keys: ["mod+w"],
    menu: "close-tab",
  },
  "tabs.reopen": {
    name: "Reopen the last closed tab",
    group: "Tabs",
    scope: "everywhere",
    keys: ["mod+shift+t"],
    menu: "reopen-tab",
  },
  "tabs.next": {
    name: "Next tab",
    group: "Tabs",
    scope: "everywhere",
    keys: ["ctrl+tab", "mod+shift+]", "mod+alt+arrowright", "ctrl+pagedown"],
  },
  "tabs.previous": {
    name: "Previous tab",
    group: "Tabs",
    scope: "everywhere",
    keys: ["ctrl+shift+tab", "mod+shift+[", "mod+alt+arrowleft", "ctrl+pageup"],
  },
  ...numbered("tabs.go", TAB_NUMBERS, (number) => ({
    name: `Go to tab ${number}`,
    group: "Tabs",
    scope: "everywhere",
    keys: [`mod+${number}`],
  })),
  "tabs.goLast": {
    name: "Go to the last tab",
    group: "Tabs",
    scope: "everywhere",
    keys: ["mod+9"],
  },
  "chat.sendOtherWay": {
    name: "Send, steering or queuing the other way",
    group: "Chat",
    scope: "composer",
    keys: ["mod+enter"],
  },
  "capture.window": {
    name: "Capture the front window",
    group: "Chat",
    scope: "global",
    keys: ["pair-shift"],
    isMacOnly: true,
  },
  "chat.stash": {
    name: "Stash the prompt, or bring one back",
    group: "Chat",
    scope: "composer",
    keys: ["mod+s"],
  },
  ...numbered("models.pick", MODEL_NUMBERS, (number) => ({
    name: `Choose model ${number}`,
    group: "Chat",
    scope: "modelPicker",
    keys: [`mod+${number}`],
  })),
  "terminal.toggle": {
    name: "Show or hide the terminal",
    group: "Terminal",
    scope: "everywhere",
    keys: ["mod+j"],
    isFirst: true,
  },
  "terminal.new": {
    name: "New terminal",
    group: "Terminal",
    scope: "terminal",
    // Ctrl with a letter belongs to the shell, so elsewhere they need Shift.
    keys: { mac: ["meta+n"], other: ["ctrl+shift+n"] },
  },
  "terminal.splitRight": {
    name: "Split right",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+d"], other: ["ctrl+shift+d"] },
  },
  "terminal.splitDown": {
    name: "Split down",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+shift+d"], other: ["ctrl+shift+e"] },
  },
  "terminal.close": {
    name: "Close the terminal",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+w"], other: ["ctrl+shift+w"] },
  },
  "terminal.previous": {
    name: "Previous terminal",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+shift+["], other: ["ctrl+shift+["] },
  },
  "terminal.next": {
    name: "Next terminal",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+shift+]"], other: ["ctrl+shift+]"] },
  },
  "terminal.find": {
    name: "Find in the terminal",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+f"], other: ["ctrl+shift+f"] },
  },
  "terminal.clear": {
    name: "Clear the terminal",
    group: "Terminal",
    scope: "terminal",
    keys: { mac: ["meta+k"], other: ["ctrl+shift+k"] },
  },
  "pullRequests.next": {
    name: "Next pull request or issue",
    group: "Pull requests",
    scope: "list",
    keys: ["j"],
  },
  "pullRequests.previous": {
    name: "Previous pull request or issue",
    group: "Pull requests",
    scope: "list",
    keys: ["k"],
  },
  "pullRequest.copyLink": {
    name: "Copy its link",
    group: "Pull requests",
    scope: "pullRequest",
    keys: ["mod+shift+c"],
  },
  "pullRequest.copyNumber": {
    name: "Copy its number",
    group: "Pull requests",
    scope: "pullRequest",
    keys: ["mod+shift+k"],
  },
} satisfies Record<string, Definition>

export type ShortcutId = keyof typeof definitions

export type Shortcut = {
  id: ShortcutId
  name: string
  group: ShortcutGroup
  scope: ShortcutScope
  isFirst: boolean
  menu: MenuItemId | undefined
  /** Its keys before anyone changes them, on this platform. */
  defaults: readonly Binding[]
}

/** Whether `id` is one of rcode's shortcuts. */
export function isShortcutId(id: string): id is ShortcutId {
  return Object.hasOwn(definitions, id)
}

/** The shortcuts there are on a platform, in the order they're listed. */
export function listShortcuts(platform: Platform): Shortcut[] {
  return (Object.entries(definitions) as [ShortcutId, Definition][])
    .filter(([, definition]) => platform === "mac" || !definition.isMacOnly)
    .map(([id, definition]) => {
      const keys = Array.isArray(definition.keys)
        ? definition.keys
        : (definition.keys as { mac: Keys; other: Keys })[platform]
      return {
        id,
        name: definition.name,
        group: definition.group,
        scope: definition.scope,
        isFirst: definition.isFirst ?? false,
        menu: definition.menu,
        defaults: keys.map((binding) => forPlatform(binding, platform)),
      }
    })
}

/** Whether keys pressed in one shortcut's place also reach the other's. */
export function sharePlace(a: Shortcut, b: Shortcut): boolean {
  return (
    a.isFirst ||
    b.isFirst ||
    shortcutScopes[a.scope].overlaps.includes(b.scope) ||
    shortcutScopes[b.scope].overlaps.includes(a.scope)
  )
}
