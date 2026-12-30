import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { readChord } from "@/lib/browser/keys"
import {
  type BrowserEvent,
  BrowserPage,
  type Call,
  type Point,
} from "@/lib/browser/page"

/**
 * Drives a real browser. Set `RCODE_BROWSER` to a `chrome-headless-shell` to
 * run it. rcode talks to its own over a pipe, and this one over a socket.
 */
const program = process.env.RCODE_BROWSER

const html = `<!doctype html><title>Shop</title>
<style>body{margin:0;font:16px sans-serif} #far{margin-top:2000px}
#cover{position:fixed;inset:0;background:#0008;display:none} .box{width:80px;height:40px}</style>
<h1>Shop</h1>
<button id="add" onclick="this.textContent='Added '+(++n)">Add</button>
<button disabled id="off">Off</button>
<label>Email <input id="email" value="old"></label>
<input type="date" id="day" aria-label="Day">
<select id="size" aria-label="Size" onchange="out.textContent='size '+this.value"><option value="s">Small</option><option value="l">Large</option></select>
<input type="file" id="file" onchange="out.textContent='file '+this.files[0].name">
<div id="drag" class="box" draggable="true" ondragstart="event.dataTransfer.setData('text','kitten')">Drag me</div>
<div id="drop" class="box" ondragover="event.preventDefault()" ondrop="event.preventDefault();out.textContent='dropped '+event.dataTransfer.getData('text')">Here</div>
<button id="ask" onclick="out.textContent='said '+confirm('Sure?')">Ask</button>
<button class="twin">Twin</button><button class="twin">Twin</button>
<a href="/next" target="_blank">New window</a>
<iframe src="/frame" title="Pay" width="300" height="60"></iframe>
<p id="out"></p>
<button id="far" onclick="out.textContent='far'">Far away</button>
<div id="cover">Wait</div>
<script>let n=0;console.error('careful');fetch('/missing')</script>`

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "It worked",
    (error: Error) => error.message
  )

describe.skipIf(!program)("the real browser", () => {
  const folder = mkdtempSync(join(tmpdir(), "rcode-browser-"))
  const pointers: [Point, boolean][] = []
  let server: ReturnType<typeof Bun.serve>
  let child: ReturnType<typeof Bun.spawn>
  let page: BrowserPage
  let home = ""
  const opened: string[] = []

  beforeAll(async () => {
    server = Bun.serve({
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url)
        const pages: Record<string, string> = {
          "/": html,
          "/next": "<title>Next</title><h1>Next page</h1>",
          "/frame": `<button onclick="this.textContent='Paid'">Pay</button>`,
        }
        const body = pages[pathname]
        return body
          ? new Response(body, { headers: { "content-type": "text/html" } })
          : new Response("", { status: 404 })
      },
    })
    home = `http://localhost:${server.port}/`
    child = Bun.spawn(
      [
        program ?? "",
        "--remote-debugging-port=0",
        `--user-data-dir=${join(folder, "profile")}`,
        "--no-startup-window",
      ],
      { stderr: "pipe", stdout: "ignore" }
    )
    let said = ""
    const decoder = new TextDecoder()
    for await (const part of child.stderr as ReadableStream<Uint8Array>) {
      said += decoder.decode(part)
      if (/ws:\S+/.test(said)) break
    }
    const socket = new WebSocket(/ws:\S+/.exec(said)?.[0] ?? "")
    await new Promise((done) => {
      socket.onopen = done
    })
    let next = 0
    const waiting = new Map<number, (message: Answer) => void>()
    type Answer = { result: unknown; error?: { message: string } }
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as Answer &
        BrowserEvent & { id?: number }
      if (message.id !== undefined) waiting.get(message.id)?.(message)
      else if (message.method === "Target.targetCreated") {
        const { targetInfo } = message.params as {
          targetInfo: { openerId?: string; url: string }
        }
        if (targetInfo.openerId) opened.push(targetInfo.openerId)
      } else if (page && message.sessionId === page.session) {
        page.receive(message)
      }
    }
    const call: Call = (method, params = {}, sessionId) =>
      new Promise((done, fail) => {
        const id = ++next
        waiting.set(id, ({ result, error }) =>
          error ? fail(new Error(error.message)) : done(result as never)
        )
        socket.send(JSON.stringify({ id, method, params, sessionId }))
      })
    await call("Target.setDiscoverTargets", { discover: true })
    const { targetId } = await call<{ targetId: string }>(
      "Target.createTarget",
      { url: "about:blank" }
    )
    const { sessionId } = await call<{ sessionId: string }>(
      "Target.attachToTarget",
      { targetId, flatten: true }
    )
    page = new BrowserPage(call, targetId, sessionId, {
      onChange: () => undefined,
      onPointer: (point, isClick) => pointers.push([point, isClick]),
    })
    await page.start()
    await page.resize({ width: 1000, height: 700 })
  })

  afterAll(() => {
    child?.kill()
    server?.stop(true)
    rmSync(folder, { recursive: true, force: true })
  })

  const says = () => page.evaluate("out.textContent")

  test("opens a page and reads it", async () => {
    await page.navigate(home)
    expect(page.state.url).toBe(home)
    expect(page.state.title).toBe("Shop")
    await page.evaluate("document.title = 'Shop (1)'")
    await Bun.sleep(100)
    expect(page.state.title).toBe("Shop (1)")
    const outline = await page.readOutline()
    expect(outline).toContain('heading "Shop"')
    expect(outline).toMatch(/button "Off" \[ref=e\d+\] \[disabled\]/)
    expect(outline).toMatch(/Iframe "Pay"[^\n]*\n\s+- button "Pay"/)
    expect(page.log.map(({ text }) => text)).toContain("careful")
    expect(page.network[0]).toMatchObject({ status: 404 })
  })

  test("clicks by ref, selector, text and role", async () => {
    const outline = await page.readOutline()
    const ref = /button "Add" \[ref=(e\d+)\]/.exec(outline)?.[1]
    await page.click({ locator: `aria-ref=${ref}` })
    await page.click({ selector: "#add" })
    await page.click({ locator: "text=added 2" })
    await page.click({ locator: 'role=button[name="Added 3"]' })
    expect(
      await page.evaluate("document.querySelector('#add').textContent")
    ).toBe("Added 4")
    expect(pointers.at(-1)?.[1]).toBe(true)
    await page.click({ locator: "text=Far away" })
    expect(await says()).toBe("far")
  })

  test("clicks inside a frame", async () => {
    const outline = await page.readOutline()
    const ref = /button "Pay" \[ref=(e\d+)\]/.exec(outline)?.[1]
    await page.click({ locator: `aria-ref=${ref}` })
    expect(await page.readOutline()).toContain('button "Paid"')
  })

  test("says why something can't be clicked", async () => {
    const click = (selector: string) =>
      page.click({ selector }, { patience: 300 })
    expect(await failure(click(".twin"))).toContain("2 elements match")
    expect(await failure(click("#off"))).toContain("disabled")
    expect(await failure(click("#nothing"))).toContain("Nothing on the page")
    expect(await failure(click("a["))).toContain("isn't a valid selector")
    await page.evaluate(
      "document.querySelector('#cover').style.display='block'"
    )
    expect(await failure(click("#add"))).toContain("covered by <div#cover>")
    await page.evaluate("document.querySelector('#cover').style.display=''")
  })

  test("types, replaces and presses keys", async () => {
    const value = () => page.evaluate("document.querySelector('#email').value")
    await page.type("a@b.c", { selector: "#email" }, true)
    expect(await value()).toBe("a@b.c")
    const all = readChord("Meta+a")
    const x = readChord("x")
    if (!all || !x) throw new Error("no key")
    await page.press(all.key, all.modifiers, true)
    expect(await page.selectedText()).toBe("a@b.c")
    await page.press(x.key, x.modifiers, true)
    expect(await value()).toBe("x")
    await page.type("", { selector: "#email" }, true)
    expect(await value()).toBe("")
    await page.type("2026-12-24", { selector: "#day" }, false)
    expect(await page.evaluate("document.querySelector('#day').value")).toBe(
      "2026-12-24"
    )
  })

  test("types what Option writes on other keyboards", async () => {
    await page.type("", { selector: "#email" }, true)
    const at = readChord("@")?.key
    if (!at) throw new Error("No key")
    const pressed = { ...at, code: "Digit2" }
    await page.key("down", pressed, ["Alt"], true)
    await page.key("up", pressed, ["Alt"], true)
    expect(await page.evaluate("email.value")).toBe("@")
  })

  test("chooses an option, as an agent and from the person's menu", async () => {
    expect(await page.select({ selector: "#size" }, ["Large"])).toEqual(["l"])
    expect(await says()).toBe("size l")
    expect(
      await failure(page.select({ selector: "#size" }, ["Huge"]))
    ).toContain("Small, Large")
    await page.click({ selector: "#size" })
    expect(page.state.menu?.options.map(({ label }) => label)).toEqual([
      "Small",
      "Large",
    ])
    expect(page.state.menu?.selected).toBe(1)
    await page.chooseOption(0)
    expect(await says()).toBe("size s")
  })

  test("drags and uploads", async () => {
    await page.dragTo({ selector: "#drag" }, { selector: "#drop" })
    expect(await says()).toBe("dropped kitten")
    const file = join(folder, "note.txt")
    writeFileSync(file, "hi")
    await page.upload([file], { selector: "#file" })
    expect(await says()).toBe("file note.txt")
    await page.evaluate("out.textContent=''")
    await page.click({ selector: "#file" })
    expect(page.state.chooser).toBeDefined()
    await page.evaluate("document.querySelector('#file').value=''")
    await page.upload([file], undefined)
    expect(await says()).toBe("file note.txt")
  })

  test("stops at a dialog until it's answered", async () => {
    expect(await failure(page.click({ selector: "#ask" }))).toContain('"Sure?"')
    await page.answerDialog(true)
    await page.waitFor({ text: "said true" })
  })

  test("waits, and gives up", async () => {
    await page.evaluate("setTimeout(() => out.textContent='later', 300)")
    await page.waitFor({ text: "later", target: { selector: "#out" } })
    expect(await failure(page.waitFor({ text: "never" }, 200))).toContain(
      "doesn't say"
    )
  })

  test("takes a sharp picture and leaves the page as it was", async () => {
    const size = (data: string) => {
      const bytes = Buffer.from(data, "base64")
      return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
    }
    expect(size(await page.capture("png"))).toEqual([2000, 1400])
    expect(await page.evaluate("[innerWidth, innerHeight]")).toEqual([
      1000, 700,
    ])
  })

  test("describes what the person points at", async () => {
    await page.evaluate("scrollTo(0, 0)")
    const at = await page.evaluate(
      "(({x,y,width,height}) => ({x:x+width/2,y:y+height/2}))(document.querySelector('.twin').getBoundingClientRect())"
    )
    const found = await page.pointAt(at as Point)
    expect(found).toMatchObject({ tag: "button", text: "Twin" })
    expect(
      await page.evaluate(
        `document.querySelectorAll(${JSON.stringify(found?.selector)}).length`
      )
    ).toBe(1)
  })

  test("new windows say which tab opened them", async () => {
    await page.click({ locator: "text=New window" })
    await Bun.sleep(300)
    expect(opened).toContain(page.target)
  })

  test("goes back, and says when a page can't be opened", async () => {
    await page.navigate(`${home}next`)
    await page.go(-1)
    await page.waitFor({ text: "Shop" })
    // It's read right after the page changed, so it can come a moment later.
    for (let tries = 0; tries < 20 && !page.state.canGoForward; tries++) {
      await Bun.sleep(50)
    }
    expect(page.state.canGoForward).toBe(true)
    expect(await failure(page.navigate("http://localhost:45871/"))).toContain(
      "ERR_CONNECTION_REFUSED"
    )
    await Bun.sleep(300)
    expect(page.state.failure).toBe("net::ERR_CONNECTION_REFUSED")
  })
})
