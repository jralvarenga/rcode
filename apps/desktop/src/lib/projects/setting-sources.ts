import type { SettingSource } from "@/models/project-settings"

/** How the project page names where an inherited value comes from. */
export const sourceNames: Record<SettingSource, string> = {
  project: "Set for this project",
  computer: "From this computer’s settings",
  file: "From rcode.json",
  default: "rcode’s default",
}
