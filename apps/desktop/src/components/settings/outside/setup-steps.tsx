import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/ui/components/tabs"
import { useState } from "react"

import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
import { CopyField } from "@/components/settings/outside/copy-field"
import { LevelPicker } from "@/components/settings/outside/level-picker"
import { useOutsideCode } from "@/hooks/outside/use-outside"
import { useHasPassed } from "@/hooks/remote/use-has-passed"
import type { OutsideLevel, OutsideStatus } from "@/models/outside"

interface Props {
  status: OutsideStatus
}

/** How to add rcode to each kind of app, with its own address filled in. */
export function SetupSteps({ status }: Props) {
  const { url, tunnelUrl } = status
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-medium">Connect an app</h3>
      <Tabs className="gap-3" defaultValue="claude">
        <TabsList>
          <TabsTrigger value="claude">Claude Code</TabsTrigger>
          <TabsTrigger value="codex">Codex</TabsTrigger>
          <TabsTrigger value="other">ChatGPT and others</TabsTrigger>
        </TabsList>
        <TabsContent value="claude">
          <Steps>
            <Step text="In a terminal, add rcode:">
              <CopyField
                label="Command"
                value={`claude mcp add --transport http rcode ${url}`}
              />
            </Step>
            <Step text="In Claude Code, type /mcp, pick rcode and choose Authenticate. A sign-in page opens in your browser." />
            <Step text="Approve it on that page with a code, or under Waiting to sign in here." />
          </Steps>
        </TabsContent>
        <TabsContent value="codex">
          <Steps>
            <Step text="In a terminal, add rcode:">
              <CopyField
                label="Command"
                value={`codex mcp add rcode --url ${url}`}
              />
            </Step>
            <Step text="Sign in. A sign-in page opens in your browser:">
              <CopyField label="Command" value="codex mcp login rcode" />
            </Step>
            <Step text="Approve it on that page with a code, or under Waiting to sign in here." />
          </Steps>
        </TabsContent>
        <TabsContent value="other">
          <Steps>
            {tunnelUrl ? (
              <Step text="Add a custom connector or MCP server with this address. ChatGPT has them under Settings → Apps → Advanced settings. No client ID is needed.">
                <CopyField label="Address from anywhere" value={tunnelUrl} />
              </Step>
            ) : (
              <Step text="Apps that run in the cloud, like ChatGPT, can’t reach this computer’s own address. Turn on T3 Connect in Remote access to get one they can, or use this one in apps on this computer:">
                <CopyField label="Address" value={url} />
              </Step>
            )}
            <Step text="Sign in when the app asks, then approve it with a code, or under Waiting to sign in here." />
          </Steps>
        </TabsContent>
      </Tabs>
      <CodeMaker />
    </section>
  )
}

function Steps({ children }: { children: React.ReactNode }) {
  return (
    <ol className="flex list-none flex-col gap-3 rounded-xl border px-4 py-3.5 [counter-reset:step]">
      {children}
    </ol>
  )
}

function Step({
  text,
  children,
}: {
  text: string
  children?: React.ReactNode
}) {
  return (
    <li className="flex gap-3 [counter-increment:step] before:grid before:size-5 before:shrink-0 before:place-items-center before:rounded-full before:bg-muted before:font-mono before:text-xs before:text-muted-foreground before:content-[counter(step)]">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm/5">{text}</p>
        {children}
      </div>
    </li>
  )
}

/** A one-time code to approve a sign-in page opened away from this window. */
function CodeMaker() {
  const make = useOutsideCode()
  const [level, setLevel] = useState<OutsideLevel>("ask")
  const made = make.data
  const isExpired = useHasPassed(made?.expiresAt ?? 0)
  const until =
    made &&
    new Date(made.expiresAt).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    })

  return (
    <div className="flex flex-col gap-3 rounded-xl border px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium">Approve with a code</p>
          <p className="text-xs text-muted-foreground">
            For a sign-in page in another browser or on another device. The code
            works once, for 10 minutes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LevelPicker
            label="What the app may do"
            onChange={setLevel}
            value={level}
          />
          <Button
            disabled={make.isPending}
            onClick={() => make.mutate(level)}
            size="sm"
            variant="outline"
          >
            {make.isPending && <Spinner />}
            {made ? "New code" : "Make a code"}
          </Button>
        </div>
      </div>
      {made && !isExpired && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <OneTimeCode code={made.code} />
          <p className="font-mono text-xs text-muted-foreground" role="status">
            One use · Expires at {until}
          </p>
        </div>
      )}
    </div>
  )
}
