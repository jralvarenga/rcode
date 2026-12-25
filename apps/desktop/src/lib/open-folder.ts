import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"

/** Opens a folder in an app, by the id Rust knows it by. */
export function openFolder(folder: string, target: string): void {
  void callDesktop("open_workspace", { folder, target }, z.null()).catch(
    (error: unknown) => showError(error, "Couldn’t open the folder")
  )
}
