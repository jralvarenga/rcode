import { Button } from "@repo/ui/components/button"
import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group"
import { useMutation } from "@tanstack/react-query"
import { useId, useState } from "react"
import { changeWorkflow } from "@/lib/workflows/store"
import { MAX_SOURCE, type Workflow } from "@/models/workflow"

export function ScriptEditor({ workflow }: { workflow: Workflow }) {
  const label = useId()
  const saved = workflow.script?.source ?? ""
  const [edit, setEdit] = useState<{ base: string; source: string }>()
  const source = edit?.source ?? saved
  const [checked, setChecked] = useState<string>()
  const check = useMutation({
    mutationFn: async (source: string) => {
      const { compileWorkflow } = await import("@/lib/workflows/script/compile")
      compileWorkflow(source)
      return source
    },
    onSuccess: setChecked,
    meta: { errorTitle: "Check the workflow code" },
  })
  const save = useMutation({
    mutationFn: async () => {
      const { compileWorkflow } = await import("@/lib/workflows/script/compile")
      compileWorkflow(source)
      const result = await changeWorkflow(workflow.id, (current) => {
        if (!current.script || current.script.source !== edit?.base) {
          throw new Error("The definition changed while you were editing it.")
        }
        return { ...current, script: { ...current.script, source } }
      })
      if (!result) throw new Error("The workflow was deleted.")
    },
    onSuccess: () => {
      setChecked(source)
      setEdit(undefined)
    },
    meta: { errorTitle: "Couldn’t save the workflow code" },
  })
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (edit && source !== saved && !save.isPending) save.mutate()
      }}
    >
      <label className="text-sm font-medium" htmlFor={label}>
        TypeScript
      </label>
      <InputGroup>
        <InputGroupTextarea
          autoCapitalize="off"
          className="min-h-64 scroll-fade overflow-auto font-mono text-xs leading-5"
          disabled={save.isPending}
          id={label}
          maxLength={MAX_SOURCE}
          onChange={(event) =>
            setEdit({ base: edit?.base ?? saved, source: event.target.value })
          }
          rows={14}
          spellCheck={false}
          value={source}
          wrap="off"
        />
      </InputGroup>
      <div className="flex items-center justify-end gap-2">
        <p aria-live="polite" className="mr-auto text-sm text-muted-foreground">
          {checked === source ? "No type or syntax errors" : ""}
        </p>
        {edit && (
          <Button
            disabled={save.isPending}
            onClick={() => setEdit(undefined)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Discard
          </Button>
        )}
        <Button
          disabled={check.isPending || save.isPending}
          onClick={() => check.mutate(source)}
          size="sm"
          type="button"
          variant="outline"
        >
          Check
        </Button>
        <Button
          disabled={source === saved || save.isPending || check.isPending}
          size="sm"
          type="submit"
        >
          Save code
        </Button>
      </div>
    </form>
  )
}
