import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Switch } from "@repo/ui/components/switch"

import {
  HERE,
  loadPreferences,
  useLoadBalancing,
} from "@/lib/computers/balance"
import type { Computer } from "@/models/computer"

interface Props {
  computers: readonly Computer[]
}

/** Lets this client route new project chats by available resources. */
export function LoadBalancing({ computers }: Props) {
  const { enabled, weights, setEnabled, setWeight } = useLoadBalancing()
  const machines = [{ id: HERE, name: "This computer" }, ...computers]
  return (
    <section className="divide-y rounded-xl border">
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <h4 className="font-medium">Load balancing</h4>
          <p className="text-sm text-muted-foreground">
            Pick a computer for new chats in shared projects.
          </p>
        </div>
        <Switch
          aria-label="Balance new chats"
          checked={enabled}
          onCheckedChange={setEnabled}
        />
      </div>
      {enabled &&
        machines.map(({ id, name }) => (
          <div
            className="flex items-center justify-between gap-4 px-4 py-2.5"
            key={id}
          >
            <span className="min-w-0 truncate text-sm">{name}</span>
            <Select
              items={[...loadPreferences]}
              onValueChange={(weight) => {
                if (weight !== null) setWeight(id, weight)
              }}
              value={weights[id] ?? 50}
            >
              <SelectTrigger
                aria-label={`Load preference for ${name}`}
                className="w-32"
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" className="scroll-fade">
                {loadPreferences.map(({ label, value }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
    </section>
  )
}
