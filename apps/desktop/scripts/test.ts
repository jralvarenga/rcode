/**
 * Runs each test file in a process of its own, several at a time. Tests stand
 * in for the window and Rust on `globalThis` and modules keep state, so files
 * that share a process pass or fail by the order the system lists them in.
 *
 * `bun run test` runs them all, and `bun run test chat/list skills` those
 * whose path has one of the words. `bun test <file>` works for one file too.
 */
import { availableParallelism } from "node:os"

/** A file that waits for something that never comes fails instead. */
const TIME_LIMIT_MS = 120_000

const words = process.argv.slice(2)
const all = await Array.fromAsync(new Bun.Glob("src/**/*.test.{ts,tsx}").scan())
const files = all
  .filter((file) => !words.length || words.some((word) => file.includes(word)))
  .sort()
if (!files.length) {
  console.error("No test file matches.")
  process.exit(1)
}

const failed: string[] = []
const waiting = files.values()

async function runNext(): Promise<void> {
  for (const file of waiting) {
    const test = Bun.spawn(
      [process.execPath, "test", "--timeout", "20000", `./${file}`],
      {
        stdout: "pipe",
        stderr: "pipe",
        timeout: TIME_LIMIT_MS,
        killSignal: "SIGKILL",
      }
    )
    const [output, errors, code] = await Promise.all([
      new Response(test.stdout).text(),
      new Response(test.stderr).text(),
      test.exited,
    ])
    if (code === 0) continue
    failed.push(file)
    console.error(`\n${output}${errors}`)
    if (test.signalCode) {
      console.error(`${file} was stopped (${test.signalCode}).`)
    }
  }
}

const startedAt = performance.now()
// The other half is for what they start, and because some code has limits in
// real time, like the sandbox of workflow scripts.
const processes = Math.min(
  Math.max(1, Math.ceil(availableParallelism() / 2)),
  files.length
)
await Promise.all(Array.from({ length: processes }, runNext))

const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
if (failed.length) {
  console.error(`\n${failed.length} of ${files.length} test files failed:`)
  for (const file of failed.sort()) console.error(`  ${file}`)
  process.exit(1)
}
console.log(`${files.length} test files passed in ${seconds}s.`)
