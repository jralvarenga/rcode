import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { cn } from "@repo/ui/lib/utils"
import { Eye } from "lucide-react"

import { accessLevels, accessOrder } from "@/components/chat/access-picker"
import type { OutsideLevel } from "@/models/outside"

export const outsideLevels = ["read", ...accessOrder] as const

/** What each level lets an outside app do, in a word and a line. */
export const levelNames = {
  read: {
    icon: Eye,
    label: "Read only",
    note: "Reads projects, models and chats.",
  },
  ask: {
    ...accessLevels.ask,
    note: "Also starts, messages and stops chats that ask first.",
  },
  edits: {
    ...accessLevels.edits,
    note: "Also starts, messages and stops chats that may edit files.",
  },
  full: {
    ...accessLevels.full,
    note: "Also starts, messages and stops chats with full access.",
  },
} satisfies Record<OutsideLevel, unknown>

interface Props {
  value: OutsideLevel
  onChange: (level: OutsideLevel) => void
  /** The most the app asked for. Higher levels can't be chosen. */
  most?: OutsideLevel
  label: string
  className?: string
}

/** Chooses what an outside app may do. */
export function LevelPicker({
  value,
  onChange,
  most,
  label,
  className,
}: Props) {
  const top = most ? outsideLevels.indexOf(most) : outsideLevels.length - 1
  return (
    <Select
      onValueChange={(next) => {
        const level = outsideLevels.find((one) => one === next)
        if (level) onChange(level)
      }}
      value={value}
    >
      <SelectTrigger
        aria-label={label}
        className={cn("w-36", className)}
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {outsideLevels.map((level, index) => {
          const { icon: Icon, label } = levelNames[level]
          return (
            <SelectItem disabled={index > top} key={level} value={level}>
              <Icon
                aria-hidden="true"
                className={cn("size-3.5", level === "full" && "text-warning")}
              />
              {label}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
