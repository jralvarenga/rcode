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
import { Input } from "@repo/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { CircleUserRound, Search } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"

import { WebLinkIcon } from "@/components/chat/reply/web-link-icon"
import {
  useImportCookies,
  useImportIcons,
  useImportSites,
  useImportSources,
} from "@/hooks/browser/use-browser-import"
import { codeHosts } from "@/lib/accounts/hosts"
import {
  blockedStep,
  blockedText,
  canRetry,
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
      <DialogContent
        className={cn(
          "motion-reduce:animate-none",
          step.step === "choose" &&
            "gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-md"
        )}
        showCloseButton={canClose}
      >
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
  onImport,
}: {
  source: ImportSource
  profile: string | undefined
  chosen: ReadonlySet<string>
  onProfileChange: (profile: string) => void
  onChosenChange: (chosen: ReadonlySet<string>) => void
  onBlocked: (reason: NonNullable<ImportSource["unavailable"]>) => void
  onImport: () => void
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const sites = useImportSites(source.id, profile)
  const found = sites.data?.kind === "sites" ? sites.data.sites : []
  const icons = useImportIcons(
    source.id,
    profile,
    found.map(({ site }) => site)
  )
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
    <form
      className="flex max-h-[calc(100svh-4rem)] min-w-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        onImport()
      }}
    >
      <DialogHeader className="px-6 pt-5 pr-14 pb-4">
        <DialogTitle className="text-base">
          Import from {source.name}
        </DialogTitle>
        <DialogDescription>
          Copies the sign-ins you choose to the built-in browser.
        </DialogDescription>
      </DialogHeader>
      <div className="flex h-12 shrink-0 items-center gap-2.5 border-y pr-3 pl-6">
        <Search
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <Input
          aria-label="Search sites"
          autoComplete="off"
          autoFocus
          className="h-full min-w-0 flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={({ target }) => setQuery(target.value)}
          onKeyDown={(event) => {
            // Enter looks for a site here, and doesn't start the import.
            if (event.key === "Enter") event.preventDefault()
          }}
          placeholder="Search sites"
          spellCheck={false}
          value={query}
        />
        {source.profiles.length > 1 && (
          <Select
            onValueChange={(value) => onProfileChange(String(value))}
            value={profile}
          >
            <SelectTrigger
              aria-label="Profile"
              className="max-w-44 border-0 bg-transparent shadow-none hover:bg-muted dark:bg-transparent dark:hover:bg-muted"
              size="sm"
            >
              <CircleUserRound
                aria-hidden="true"
                className="text-muted-foreground"
              />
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
      </div>
      <div className="max-h-80 min-h-64 scroll-fade overflow-y-auto px-3 py-2">
        {sites.isPending ? (
          [0, 1, 2, 3, 4, 5].map((index) => (
            <div className="flex h-10 items-center gap-3 px-3" key={index}>
              <Skeleton className="size-4 rounded-sm" />
              <Skeleton
                className="h-4"
                style={{ width: `${32 + ((index * 17) % 24)}%` }}
              />
            </div>
          ))
        ) : shown.length === 0 ? (
          <p className="px-3 py-2 text-muted-foreground">
            {found.length ? "No sites match." : "This profile has no cookies."}
          </p>
        ) : (
          <>
            <label className={rowClass} htmlFor={`${id}-all`}>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">
                {query.trim()
                  ? "Every site shown"
                  : found.length === 1
                    ? "Its only site"
                    : `All ${found.length} sites`}
              </span>
              <Checkbox
                checked={isAll}
                id={`${id}-all`}
                onCheckedChange={toggleAll}
              />
            </label>
            <ul aria-label="Sites">
              {shown.map(({ site, cookies }) => (
                <li key={site}>
                  <label className={rowClass} htmlFor={`${id}-${site}`}>
                    <SiteIcon
                      icon={icons.data?.[site]}
                      isPending={icons.isLoading}
                      site={site}
                    />
                    <span className="min-w-0 truncate" title={site}>
                      {site}
                    </span>
                    <span className="flex-1 shrink-0 text-xs text-muted-foreground tabular-nums">
                      {cookieCount(cookies)}
                    </span>
                    <Checkbox
                      checked={picked.has(site)}
                      id={`${id}-${site}`}
                      onCheckedChange={() => toggle(site)}
                    />
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-6 border-t px-6 py-4">
        <p className="text-xs text-balance text-muted-foreground">
          Agents that use the built-in browser can read and act as you on these
          sites.
        </p>
        <Button disabled={picked.size === 0} type="submit">
          {picked.size === 0
            ? "Import"
            : `Import ${picked.size} ${picked.size === 1 ? "site" : "sites"}`}
        </Button>
      </footer>
    </form>
  )
}

const rowClass =
  "flex h-10 items-center gap-3 rounded-lg px-3 transition-colors duration-150 hover:bg-muted/60 motion-reduce:transition-none"

interface SiteIconProps {
  site: string
  /** The one the browser keeps, or `undefined` when it has none. */
  icon: string | undefined
  /** Whether the browser's icons are still being read. */
  isPending: boolean
}

/**
 * The browser's own icon of a site, or a globe. It's never asked for on the
 * network, since that would tell where the person has an account.
 */
function SiteIcon({ site, icon, isPending }: SiteIconProps) {
  if (isPending) return <Skeleton className="size-4 shrink-0 rounded-sm" />
  const host = codeHosts.find(({ hostname }) => hostname === site)?.id
  return <WebLinkIcon favicon={icon} host={host} />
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
  temporary,
  skipped,
  skippedSites,
  onClose,
}: {
  name: string
  imported: number
  temporary: number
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
      {temporary > 0 && (
        <p className="text-muted-foreground">
          {temporary === imported
            ? "They"
            : `${temporary.toLocaleString()} of them`}{" "}
          {temporary === 1 && temporary !== imported ? "lasts" : "last"} until
          the built-in browser closes, a minute after its last page. Some sites
          never keep a sign-in longer.
        </p>
      )}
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
