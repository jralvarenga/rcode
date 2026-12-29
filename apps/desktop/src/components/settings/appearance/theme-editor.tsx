import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { TriangleAlert } from "lucide-react"
import { useId, useState } from "react"

import { ColorField } from "@/components/settings/appearance/color-field"
import { deleteTheme, putTheme } from "@/lib/appearance/store"
import {
  type ColorTheme,
  contrastIssues,
  formatRatio,
  type Mode,
  type Palette,
} from "@/lib/appearance/themes"

interface Props {
  theme: ColorTheme
}

const FIELDS: { key: keyof Palette; label: string }[] = [
  { key: "background", label: "Background" },
  { key: "foreground", label: "Text" },
  { key: "accent", label: "Accent" },
]

const MODES: { mode: Mode; title: string }[] = [
  { mode: "light", title: "Light" },
  { mode: "dark", title: "Dark" },
]

/**
 * Edits a theme made here, live on the whole window: its name and its main
 * colors in light and dark. It says where text gets hard to read.
 */
export function ThemeEditor({ theme }: Props) {
  const id = useId()
  const [name, setName] = useState(theme.name)
  const [isDeleting, setDeleting] = useState(false)
  const { id: themeId, light, dark } = theme
  const saved = { name: theme.name, light, dark }

  function changeColor(mode: Mode, key: keyof Palette, color: string): void {
    putTheme(themeId, { ...saved, [mode]: { ...saved[mode], [key]: color } })
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-xl border p-4"
    >
      <header className="flex items-center gap-3">
        <h4 className="min-w-0 flex-1 truncate font-medium" id={`${id}-title`}>
          Edit {theme.name}
        </h4>
        <Button onClick={() => setDeleting(true)} size="sm" variant="ghost">
          Delete
        </Button>
      </header>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`${id}-name`}>Name</label>
        <Input
          autoComplete="off"
          className="w-56"
          id={`${id}-name`}
          maxLength={40}
          onBlur={() => setName(theme.name)}
          onChange={(event) => {
            setName(event.target.value)
            const next = event.target.value.trim()
            if (next) putTheme(themeId, { ...saved, name: next })
          }}
          value={name}
        />
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {MODES.map(({ mode, title }) => {
          const issues = contrastIssues(theme[mode], mode)
          return (
            <fieldset className="flex flex-col gap-2" key={mode}>
              <legend className="mb-2 text-sm text-muted-foreground">
                {title}
              </legend>
              {FIELDS.map(({ key, label }) => (
                <ColorField
                  key={key}
                  label={label}
                  onChange={(color) => changeColor(mode, key, color)}
                  value={theme[mode][key]}
                />
              ))}
              {issues.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1 text-sm text-muted-foreground">
                  {issues.map((issue) => (
                    <li className="flex gap-2" key={issue.label}>
                      <TriangleAlert
                        aria-hidden="true"
                        className="mt-0.5 size-3.5 shrink-0 text-warning"
                      />
                      <span>
                        {issue.label} is hard to read, at{" "}
                        {formatRatio(issue.ratio)}. Aim for{" "}
                        {formatRatio(issue.needed)}.
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </fieldset>
          )
        })}
      </div>
      <AlertDialog onOpenChange={setDeleting} open={isDeleting}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {theme.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              rcode’s own theme takes its place. A copy you shared as JSON can
              bring it back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDeleting(false)
                deleteTheme(themeId)
              }}
              variant="destructive"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
