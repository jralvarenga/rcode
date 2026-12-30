// Partly adapted from T3 Code (MIT),
// apps/web/src/components/settings/browserImportWizard.logic.ts.
import { z } from "zod"

import { withBrowser } from "@/lib/browser/engine"
import { callDesktop } from "@/lib/desktop"
import {
  type ImportBlocked,
  type ImportOutcome,
  type ImportSite,
  type ImportSource,
  importIconsSchema,
  importOutcomeSchema,
  importSitesSchema,
  importSourcesSchema,
} from "@/models/browser-import"

/**
 * Importing the person's own cookies from another browser on this computer
 * into the built-in one. Rust reads and writes them: this side only sees
 * browsers, profiles, site names and counts.
 */

export function fetchImportSources() {
  return callDesktop("browser_import_sources", {}, importSourcesSchema)
}

export function fetchImportSites(source: string, profile: string) {
  return callDesktop(
    "browser_import_sites",
    { source, profile },
    importSitesSchema
  )
}

/** The icons that browser keeps of the sites. Those it hasn't are left out. */
export function fetchImportIcons(
  source: string,
  profile: string,
  sites: readonly string[]
) {
  return callDesktop(
    "browser_import_icons",
    { source, profile, sites },
    importIconsSchema
  )
}

/** Imports the chosen sites' cookies, with the browser running to take them. */
export async function importCookies(
  source: string,
  profile: string,
  sites: readonly string[]
): Promise<ImportOutcome> {
  return withBrowser(
    () =>
      callDesktop(
        "import_browser_cookies",
        { source, profile, sites },
        importOutcomeSchema
      ),
    // They'd be gone before the person opens a page to use them.
    (outcome) => outcome.kind === "imported" && outcome.temporary > 0
  )
}

/** Signs the built-in browser out of every site. */
export function clearSignIns(): Promise<null> {
  return callDesktop("clear_browser_sign_ins", {}, z.null())
}

export type WizardStep =
  | { step: "quit" }
  | { step: "fullDiskAccess"; isStillNeeded: boolean }
  | { step: "choose" }
  | { step: "importing" }
  | {
      step: "done"
      imported: number
      temporary: number
      skipped: number
      skippedSites: string[]
    }
  | { step: "blocked"; reason: ImportBlocked }

/** Where the import starts for a browser as it was listed. */
export function initialStep(source: ImportSource): WizardStep {
  if (source.unavailable) return blockedStep(source.unavailable, false)
  if (source.profiles.length === 0) {
    return { step: "blocked", reason: "unknownProfile" }
  }
  return { step: "choose" }
}

/** A step the person can do something about, or the reason it stopped. */
export function blockedStep(
  reason: ImportBlocked,
  wasChecked: boolean
): WizardStep {
  if (reason === "browserRunning" || reason === "databaseLocked") {
    return { step: "quit" }
  }
  if (reason === "needsFullDiskAccess") {
    return { step: "fullDiskAccess", isStillNeeded: wasChecked }
  }
  return { step: "blocked", reason }
}

export function outcomeStep(outcome: ImportOutcome): WizardStep {
  if (outcome.kind === "blocked") return blockedStep(outcome.reason, true)
  const { imported, temporary, skipped, skippedSites } = outcome
  return { step: "done", imported, temporary, skipped, skippedSites }
}

/** Whether trying again can work without the person changing anything. */
export function canRetry(reason: ImportBlocked): boolean {
  return (
    reason === "needsKeychainApproval" ||
    reason === "keychainUnavailable" ||
    reason === "readFailed" ||
    reason === "browserOff"
  )
}

/** What each reason means, in the person's words. */
export function blockedText(reason: ImportBlocked, browser: string): string {
  switch (reason) {
    case "unsupportedPlatform":
      return `rcode can’t import from ${browser} on this computer.`
    case "notInstalled":
      return `${browser} isn’t installed here, or has no cookies yet.`
    case "browserRunning":
      return `${browser} is open, so its cookies can’t be read yet.`
    case "databaseLocked":
      return `${browser} is still using its cookies. Quit it completely, then try again.`
    case "needsFullDiskAccess":
      return "rcode needs Full Disk Access to read Safari’s cookies."
    case "needsKeychainApproval":
      return `The keychain didn’t let rcode read ${browser}’s cookie key. Try again and choose Allow when macOS asks.`
    case "keychainItemMissing":
      return `There’s no key for ${browser}’s cookies in your keychain. Open ${browser} and sign in to a site once, then try again.`
    case "keychainUnavailable":
      return "The system keyring couldn’t be reached. Make sure it’s running and unlocked, then try again."
    case "unknownFormat":
      return `${browser} keeps its cookies in a way rcode doesn’t know. Updating rcode may help.`
    case "unknownSource":
      return `${browser} can’t be imported from anymore.`
    case "unknownProfile":
      return `That ${browser} profile isn’t there anymore.`
    case "readFailed":
      return `${browser}’s cookies couldn’t be read.`
    case "browserOff":
      return "The built-in browser closed before it took the cookies. Try again."
  }
}

/** Sites whose names have every word of the query. */
export function filterSites(
  sites: readonly ImportSite[],
  query: string
): ImportSite[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return sites.filter(({ site }) => words.every((word) => site.includes(word)))
}

/** Keeps only the chosen sites the profile still has. */
export function keepChosen(
  sites: readonly ImportSite[],
  chosen: ReadonlySet<string>
): Set<string> {
  return new Set(
    sites.filter(({ site }) => chosen.has(site)).map(({ site }) => site)
  )
}

/** `a.com, b.com and 3 more`. */
export function listSites(sites: readonly string[], shown = 3): string {
  if (sites.length <= 1) return sites[0] ?? ""
  if (sites.length <= shown) {
    return `${sites.slice(0, -1).join(", ")} and ${sites.at(-1)}`
  }
  return `${sites.slice(0, shown).join(", ")} and ${sites.length - shown} more`
}

export function cookieCount(count: number): string {
  if (count === 0) return "no cookies"
  return `${count.toLocaleString()} ${count === 1 ? "cookie" : "cookies"}`
}
