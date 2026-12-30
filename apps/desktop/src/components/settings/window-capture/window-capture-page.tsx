import { Button } from "@repo/ui/components/button"
import { Switch } from "@repo/ui/components/switch"
import { useEffect, useState } from "react"

import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { useShortcutOverrides } from "@/hooks/shortcuts/use-shortcut"
import { useSettings } from "@/hooks/use-settings"
import { showError } from "@/lib/errors"
import { invoke } from "@/lib/host/host"
import { shortcutLabel } from "@/lib/shortcuts/store"
import {
  type CapturePermission,
  type CapturePermissions,
  openCaptureSettings,
  readCapturePermissions,
} from "@/lib/window-capture/capture"
import { useCapturePreferences } from "@/lib/window-capture/preferences"

function PermissionRow({
  permission,
  granted,
}: {
  permission: CapturePermission
  granted: boolean | undefined
}) {
  return (
    <SettingRow
      title={permission === "screen" ? "Screen Recording" : "Accessibility"}
      detail={
        granted === undefined
          ? "Checking permission…"
          : granted
            ? "Allowed"
            : "Permission needed"
      }
      control={
        granted === false ? (
          <Button
            onClick={() => openCaptureSettings(permission)}
            size="sm"
            variant="outline"
          >
            Open System Settings
          </Button>
        ) : null
      }
    />
  )
}

export function WindowCapturePage() {
  const { enabled, includeText, sound, flash, animate } =
    useCapturePreferences()
  const [permissions, setPermissions] = useState<CapturePermissions>()
  const settings = useSettings()
  useShortcutOverrides()
  const label = shortcutLabel("capture.window")
  const isUnsupported = permissions?.supported === false
  // The rest only matters once it can be on.
  const isOn = enabled && !isUnsupported

  useEffect(() => {
    let mounted = true
    const check = () => {
      void readCapturePermissions()
        .then((value) => {
          if (mounted) setPermissions(value)
        })
        .catch((error) => {
          if (mounted) showError(error, "Couldn’t check capture permissions")
        })
    }
    check()
    window.addEventListener("focus", check)
    return () => {
      mounted = false
      window.removeEventListener("focus", check)
    }
  }, [])

  function request(permission: CapturePermission) {
    void invoke<CapturePermissions>("window_capture_request", { permission })
      .then(setPermissions)
      .catch((error) => showError(error, "Couldn’t request capture permission"))
  }

  return (
    <div className="max-w-xl divide-y">
      <SettingRow
        title="Enable Window capture"
        detail={
          isUnsupported
            ? "Window capture needs macOS 14 Sonoma or later."
            : "macOS needs Screen Recording to take a picture of a window."
        }
        control={
          <Switch
            aria-label="Enable Window capture"
            checked={enabled && !isUnsupported}
            disabled={isUnsupported}
            onCheckedChange={(checked) => {
              useCapturePreferences.setState({ enabled: checked })
              if (checked && !permissions?.screen) request("screen")
            }}
          />
        }
      />
      {isOn && (
        <PermissionRow permission="screen" granted={permissions?.screen} />
      )}
      <SettingRow
        title="Include app text"
        detail="Needs Accessibility. Adds text exposed by the captured window to the attachment."
        control={
          <Switch
            aria-label="Include app text"
            checked={includeText}
            disabled={!isOn}
            onCheckedChange={(checked) => {
              useCapturePreferences.setState({ includeText: checked })
              if (checked && !permissions?.accessibility)
                request("accessibility")
            }}
          />
        }
      />
      {isOn && includeText && (
        <PermissionRow
          permission="accessibility"
          granted={permissions?.accessibility}
        />
      )}
      <SettingRow
        title="Global shortcut"
        detail={label ?? "No shortcut set"}
        control={
          <Button
            onClick={() => settings.open("keyboard")}
            size="sm"
            variant="outline"
          >
            Edit in Keyboard
          </Button>
        }
      />
      {(
        [
          [
            "sound",
            "Capture sound",
            "Play a sound after attaching the picture.",
            sound,
          ],
          [
            "flash",
            "Capture flash",
            "Briefly highlight the new attachment.",
            flash,
          ],
          [
            "animate",
            "Attachment animation",
            "Ease the picture into the composer.",
            animate,
          ],
        ] as const
      ).map(([key, title, detail, checked]) => (
        <SettingRow
          key={key}
          title={title}
          detail={detail}
          control={
            <Switch
              aria-label={title}
              checked={checked}
              disabled={!isOn}
              onCheckedChange={(value) =>
                useCapturePreferences.setState({ [key]: value })
              }
            />
          }
        />
      ))}
    </div>
  )
}
