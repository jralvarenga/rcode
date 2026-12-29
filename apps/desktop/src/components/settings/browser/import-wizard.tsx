// Partly adapted from T3 Code (MIT),
// apps/web/src/components/settings/BrowserImportWizard.tsx.
import { Button } from "@repo/ui/components/button"
import { Checkbox } from "@repo/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Search, TriangleAlert } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

import {
  useImportCookies,
  useImportSites,
  useImportSources,
} from "@/hooks/browser/use-browser-import"
import {
  blockedStep,
  blockedText,
  canRetry,
  chosenCookies,
  cookieCount,
  filterSites,
  initialStep,
  keepChosen,
  listSites,
  outcomeStep,
  type WizardStep,
} from "@/lib/browser/import"
import { openLink } from "@/lib/external"
import type { ImportSource } from "@/models/browser-import"

const FULL_DISK_ACCESS =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"

interface Props {
  source: ImportSource
  onClose: () => void
}

/**
 * Imports one browser's cookies: quit it if it's open, let rcode read it,
 * choose a profile and its sites, then import. Nothing happens without the
 * person's click on Import.
 */
export function ImportWizard({ source: listed, onClose }: Props) {
  const sources = useImportSources()
  const source = sources.data?.find(({ id }) => id === listed.id) ?? listed
  const [step, setStep] = useState<WizardStep>(() => initialStep(listed))
  const [profile, setProfile] = useState(listed.profiles[0]?.id)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const importing = useImportCookies()
  // A second click mustn't start a second import while the first one runs.
  const isRunning = useRef(false)

  async function recheck(wasChecked: boolean): Promise<void> {
    const { data } = await sources.refetch()
    const next = data?.find(({ id }) => id === listed.id)
    if (!next) {
      setStep({ step: "blocked", reason: "unknownSource" })
      return
    }
    if (!next.profiles.some(({ id }) => id === profile)) {
      setProfile(next.profiles[0]?.id)
    }
    const step = initialStep(next)
    setStep(
      step.step === "fullDiskAccess"
        ? blockedStep("needsFullDiskAccess", wasChecked)
        : step
    )
  }

  function runImport(): void {
    if (isRunning.current || !profile || chosen.size === 0) return
    isRunning.current = true
    setStep({ step: "importing" })
    importing.mutate(
      { source: source.id, profile, sites: [...chosen] },
      {
        onSuccess: (outcome) => setStep(outcomeStep(outcome)),
        // The toast says what went wrong.
        onError: () => setStep({ step: "choose" }),
        onSettled: () => {
          isRunning.current = false
        },
      }
    )
  }

  const canClose = step.step !== "importing"

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && canClose) onClose()
      }}
      open
    >
      <DialogContent className="sm:max-w-lg" showCloseButton={canClose}>
        {step.step === "quit" ? (
          <QuitStep
            name={source.name}
            onCancel={onClose}
            onDone={() => void recheck(false)}
          />
        ) : step.step === "fullDiskAccess" ? (
          <FullDiskAccessStep
            isStillNeeded={step.isStillNeeded}
            onCancel={onClose}
            onDone={() => void recheck(true)}
          />
        ) : step.step === "importing" ? (
          <ImportingStep name={source.name} />
        ) : step.step === "done" ? (
          <DoneStep {...step} name={source.name} onClose={onClose} />
        ) : step.step === "blocked" ? (
          <BlockedStep
            name={source.name}
            onClose={onClose}
            onRetry={
              canRetry(step.reason)
                ? () => (chosen.size ? runImport() : void recheck(false))
                : undefined
            }
            reason={step.reason}
          />
        ) : (
          <ChooseStep
            chosen={chosen}
            onBlocked={(reason) => setStep(blockedStep(reason, false))}
            onCancel={onClose}
            onChosenChange={setChosen}
            onImport={runImport}
            onProfileChange={(next) => {
              setProfile(next)
              setChosen(new Set())
            }}
            profile={profile}
            source={source}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function QuitStep({
  name,
  onCancel,
  onDone,
}: {
  name: string
  onCancel: () => void
  onDone: () => void
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Quit {name} to import</DialogTitle>
        <DialogDescription>
          {name} is open, so its cookies can’t be read yet. Quit it completely,
          then continue.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button onClick={onDone}>I’ve quit it</Button>
      </DialogFooter>
    </>
  )
}

function FullDiskAccessStep({
  isStillNeeded,
  onCancel,
  onDone,
}: {
  isStillNeeded: boolean
  onCancel: () => void
  onDone: () => void
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Let rcode read Safari’s cookies</DialogTitle>
        <DialogDescription>
          macOS only lets an app read Safari’s cookies with Full Disk Access.
          Turn it on for rcode in System Settings, then continue. You can turn
          it off again once the import is done.
        </DialogDescription>
      </DialogHeader>
      {isStillNeeded && (
        <p className="text-muted-foreground" role="status">
          rcode still can’t read them. If you just turned it on, quit and reopen
          rcode, then try again.
        </p>
      )}
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button onClick={() => openLink(FULL_DISK_ACCESS)} variant="outline">
          Open System Settings
        </Button>
        <Button onClick={onDone}>Continue</Button>
      </DialogFooter>
    </>
  )
}

function ChooseStep({
  source,
  profile,
  chosen,
  onProfileChange,
  onChosenChange,
  onBlocked,
  onCancel,
  onImport,
}: {
  source: ImportSource
  profile: string | undefined
  chosen: ReadonlySet<string>
  onProfileChange: (profile: string) => void
  onChosenChange: (chosen: ReadonlySet<string>) => void
  onBlocked: (reason: NonNullable<ImportSource["unavailable"]>) => void
  onCancel: () => void
  onImport: () => void
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const sites = useImportSites(source.id, profile)
  const found = sites.data?.kind === "sites" ? sites.data.sites : []
  const shown = filterSites(found, query)
  const picked = keepChosen(found, chosen)
  const isAll = shown.length > 0 && shown.every(({ site }) => picked.has(site))
  const current = source.profiles.find(({ id }) => id === profile)
  const blocked = sites.data?.kind === "blocked" ? sites.data.reason : undefined
  useEffect(() => {
    if (blocked) onBlocked(blocked)
  }, [blocked, onBlocked])

  function toggle(site: string): void {
    const next = new Set(picked)
    if (!next.delete(site)) next.add(site)
    onChosenChange(next)
  }

  function toggleAll(): void {
    const next = new Set(picked)
    for (const { site } of shown) {
      if (isAll) next.delete(site)
      else next.add(site)
    }
    onChosenChange(next)
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Import from {source.name}</DialogTitle>
        <DialogDescription>
          Choose the sites whose sign-ins the built-in browser gets. It’s a
          copy: signing in or out later in {source.name} doesn’t change it.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3">
        {source.profiles.length > 1 && (
          <Select
            onValueChange={(value) => onProfileChange(String(value))}
            value={profile}
          >
            <SelectTrigger aria-label="Profile" className="w-full">
              <SelectValue>{current?.name ?? "Choose a profile"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {source.profiles.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search sites"
            autoComplete="off"
            onChange={({ target }) => setQuery(target.value)}
            placeholder="Search sites"
            spellCheck={false}
            value={query}
          />
        </InputGroup>
        <div className="flex min-h-8 items-center gap-3 px-1">
          <Checkbox
            aria-label={isAll ? "Choose none" : "Choose every site shown"}
            checked={isAll}
            disabled={shown.length === 0}
            onCheckedChange={toggleAll}
          />
          <p className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
            {sites.isPending
              ? "Reading its sites…"
              : `${found.length} ${found.length === 1 ? "site" : "sites"}`}
          </p>
        </div>
        <div className="rounded-lg border">
          <ul
            aria-label="Sites"
            className="flex max-h-64 scroll-fade flex-col overflow-y-auto py-1"
          >
            {sites.isPending
              ? [0, 1, 2, 3].map((index) => (
                  <li key={index} className="px-3 py-1.5">
                    <Skeleton className="h-5 w-2/3" />
                  </li>
                ))
              : shown.map(({ site, cookies }) => (
                  <li key={site}>
                    <label
                      className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-muted/60"
                      htmlFor={`${id}-${site}`}
                    >
                      <Checkbox
                        checked={picked.has(site)}
                        id={`${id}-${site}`}
                        onCheckedChange={() => toggle(site)}
                      />
                      <span className="min-w-0 flex-1 truncate">{site}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {cookieCount(cookies)}
                      </span>
                    </label>
                  </li>
                ))}
            {!sites.isPending && shown.length === 0 && (
              <li className="px-3 py-6 text-center text-muted-foreground">
                {found.length
                  ? "No sites match."
                  : "This profile has no cookies."}
              </li>
            )}
          </ul>
        </div>
        <p className="flex gap-2 text-muted-foreground">
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0"
          />
          Agents that use the built-in browser will be able to act as you on
          these sites: read what you can read, and do what you can do there.
        </p>
      </div>
      <DialogFooter>
        <Button onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button disabled={picked.size === 0} onClick={onImport}>
          {picked.size === 0
            ? "Import"
            : `Import ${cookieCount(chosenCookies(found, picked))}`}
        </Button>
      </DialogFooter>
    </>
  )
}

function ImportingStep({ name }: { name: string }) {
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <Spinner />
        Importing from {name}
      </DialogTitle>
      <DialogDescription>
        If macOS asks, allow rcode to read {name}’s cookie key from your
        keychain.
      </DialogDescription>
    </DialogHeader>
  )
}

function DoneStep({
  name,
  imported,
  skipped,
  skippedSites,
  onClose,
}: {
  name: string
  imported: number
  skipped: number
  skippedSites: string[]
  onClose: () => void
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {imported
            ? `Imported ${cookieCount(imported)}`
            : "Nothing was imported"}
        </DialogTitle>
        <DialogDescription>
          {imported
            ? `The built-in browser is signed in where you were in ${name}. Some sites may still ask you to sign in again.`
            : `None of the chosen cookies could be imported from ${name}.`}
        </DialogDescription>
      </DialogHeader>
      {skipped > 0 && (
        <p className="text-muted-foreground" role="status">
          {cookieCount(skipped)} couldn’t be read or weren’t accepted
          {skippedSites.length ? `, from ${listSites(skippedSites)}` : ""}.
        </p>
      )}
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  )
}

function BlockedStep({
  name,
  reason,
  onClose,
  onRetry,
}: {
  name: string
  reason: NonNullable<ImportSource["unavailable"]>
  onClose: () => void
  onRetry: (() => void) | undefined
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Can’t import from {name}</DialogTitle>
        <DialogDescription>{blockedText(reason, name)}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button onClick={onClose} variant={onRetry ? "outline" : "default"}>
          Close
        </Button>
        {onRetry && <Button onClick={onRetry}>Try again</Button>}
      </DialogFooter>
    </>
  )
}
