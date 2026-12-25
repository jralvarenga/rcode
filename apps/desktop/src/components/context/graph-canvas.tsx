import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Focus, LoaderCircle, Minus, Plus } from "lucide-react"
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"

import {
  communityColor,
  type GraphLink,
  type GraphNode,
} from "@/lib/context/graph"
import type { GraphPosition, LayoutRequest } from "@/lib/context/layout.worker"
import { showError } from "@/lib/errors"

type Point = { x: number; y: number }
type Size = { width: number; height: number }
type Camera = Point & { zoom: number }
type PlotNode = GraphNode & Point & { radius: number; color: string }

type GraphCanvasProps = {
  nodes: GraphNode[]
  links: GraphLink[]
  colors: ReadonlyMap<number, number>
  /** Community names, drawn over their clusters in the overview. */
  names: ReadonlyMap<number, string>
  /** A community the legend points at, shown while the others fade. */
  highlight?: number
  selected?: string
  onSelect: (id?: string) => void
}

/** Past this zoom, node names take over from community names. */
const DETAIL_ZOOM = 1.8

const FIT: Camera = { x: 0, y: 0, zoom: 1 }

export function GraphCanvas({
  nodes,
  links,
  colors,
  names,
  highlight,
  selected,
  onSelect,
}: GraphCanvasProps) {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<(Point & { pointer: number; moved: boolean }) | null>(
    null
  )
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [camera, setCamera] = useState(FIT)
  const [positions, setPositions] = useState<GraphPosition[] | null>(null)
  const [layoutError, setLayoutError] = useState(false)
  const [theme, setTheme] = useState(0)
  const [hover, setHover] = useState<string>()
  const [isPanning, setIsPanning] = useState(false)

  useEffect(() => {
    if (!host.current) return
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    const observeTheme = new MutationObserver(() =>
      setTheme((version) => version + 1)
    )
    resize.observe(host.current)
    observeTheme.observe(document.documentElement, {
      attributeFilter: ["class"],
    })
    return () => {
      resize.disconnect()
      observeTheme.disconnect()
    }
  }, [])

  useEffect(() => {
    setPositions(null)
    setLayoutError(false)
    setCamera(FIT)
    if (!nodes.length) return
    const worker = new Worker(
      new URL("../../lib/context/layout.worker.ts", import.meta.url),
      { type: "module" }
    )
    worker.onmessage = ({ data }: MessageEvent<GraphPosition[]>) =>
      setPositions(data)
    worker.onerror = () => {
      setLayoutError(true)
      showError("Couldn’t lay out this graph.")
    }
    const request: LayoutRequest = {
      nodes: nodes.map(({ id, degree, community }) => ({
        id,
        degree,
        community,
      })),
      links: links.map(({ source, target }) => ({ source, target })),
    }
    worker.postMessage(request)
    return () => worker.terminate()
  }, [nodes, links])

  const bounds = useMemo(() => {
    if (!positions?.length) return { x: 0, y: 0, width: 1, height: 1 }
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const { x, y } of positions) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      width: right - left,
      height: bottom - top,
    }
  }, [positions])

  const fit = Math.max(
    0.025,
    Math.min(
      2.2,
      (size.width - 74) / (bounds.width + 65),
      (size.height - 96) / (bounds.height + 65)
    )
  )
  const scale = fit * camera.zoom
  const offset = { x: size.width / 2 + camera.x, y: size.height / 2 + camera.y }
  const focused = hover ?? selected
  const points = useMemo(
    () => new Map(positions?.map((point) => [point.id, point])),
    [positions]
  )
  const plotted = useMemo(() => {
    const output: PlotNode[] = []
    for (const node of nodes) {
      const point = points.get(node.id)
      if (!point) continue
      output.push({
        ...node,
        ...point,
        radius: Math.min(
          nodes.length > 600 ? 6 : 8,
          (nodes.length > 600 ? 1.8 : 2.4) + Math.sqrt(node.degree) * 0.45
        ),
        color: communityColor(colors.get(node.community) ?? 0),
      })
    }
    return output
  }, [nodes, points, colors])

  const centerWhenOutside = useEffectEvent(() => {
    if (!selected) return
    const point = points.get(selected)
    if (!point) return
    const x = (point.x - bounds.x) * scale + offset.x
    const y = (point.y - bounds.y) * scale + offset.y
    if (x < 18 || y < 18 || x > size.width - 18 || y > size.height - 18) {
      setCamera((current) => ({
        ...current,
        x: (bounds.x - point.x) * scale,
        y: (bounds.y - point.y) * scale,
      }))
    }
  })

  useEffect(() => {
    if (selected && points.has(selected)) centerWhenOutside()
  }, [selected, points])

  // biome-ignore lint/correctness/useExhaustiveDependencies: theme changes invalidate the canvas CSS colors.
  useEffect(() => {
    const element = canvas.current
    if (!element || !size.width || !size.height) return
    const context = element.getContext("2d")
    if (!context) return
    const density = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.round(size.width * density)
    const height = Math.round(size.height * density)
    if (element.width !== width) element.width = width
    if (element.height !== height) element.height = height

    const frame = requestAnimationFrame(() => {
      const style = getComputedStyle(element)
      const palette = new Map<string, string>()
      const pathColors = new Map<string, string>()
      for (const node of plotted) {
        if (!palette.has(node.color))
          palette.set(node.color, style.getPropertyValue(node.color).trim())
        pathColors.set(node.id, palette.get(node.color) ?? style.color)
      }
      const foreground = style.getPropertyValue("--foreground").trim()
      const muted = style.getPropertyValue("--muted-foreground").trim()
      const background = style.getPropertyValue("--background").trim()
      const font = style.fontFamily
      const local = (point: Point): Point => ({
        x: (point.x - bounds.x) * scale + offset.x,
        y: (point.y - bounds.y) * scale + offset.y,
      })
      const plottedById = new Map(plotted.map((node) => [node.id, node]))
      const lit = (id: string) =>
        highlight === undefined || plottedById.get(id)?.community === highlight
      const adjacent = new Set<string>()
      context.setTransform(density, 0, 0, density, 0, 0)
      context.clearRect(0, 0, size.width, size.height)
      context.lineCap = "round"

      // Links stay neutral, so the clusters carry the color. A focused node
      // or community colors its own.
      for (const link of links) {
        const source = points.get(link.source)
        const target = points.get(link.target)
        if (!source || !target) continue
        const active = link.source === focused || link.target === focused
        if (active)
          adjacent.add(link.source === focused ? link.target : link.source)
        const inside =
          highlight !== undefined && lit(link.source) && lit(link.target)
        const a = local(source)
        const b = local(target)
        context.beginPath()
        context.moveTo(a.x, a.y)
        context.lineTo(b.x, b.y)
        if (active || inside) {
          context.globalAlpha = active ? 0.8 : 0.4
          context.strokeStyle = pathColors.get(link.source) ?? foreground
          context.lineWidth = active ? 1.25 : 0.8
        } else {
          // Links across communities fade with the crowd, so a dense map
          // doesn't turn into fog.
          const across =
            plottedById.get(link.source)?.community !==
            plottedById.get(link.target)?.community
          context.globalAlpha =
            focused || highlight !== undefined
              ? 0.025
              : across
                ? Math.max(0.025, Math.min(0.08, 120 / links.length))
                : 0.14
          context.strokeStyle = foreground
          context.lineWidth = 0.7
        }
        context.stroke()
      }

      const quiet = (node: PlotNode) =>
        focused ? node.id !== focused && !adjacent.has(node.id) : !lit(node.id)
      for (const node of plotted) {
        const point = local(node)
        if (
          point.x < -25 ||
          point.y < -25 ||
          point.x > size.width + 25 ||
          point.y > size.height + 25
        )
          continue
        const radius = nodeRadius(node, camera.zoom, fit)
        const color = pathColors.get(node.id) ?? foreground
        context.fillStyle = color
        context.globalAlpha = quiet(node) ? 0.16 : 1
        circle(context, point, radius)
        context.fill()
        if (node.id === focused || node.id === selected) {
          context.globalAlpha = 1
          context.strokeStyle = background
          context.lineWidth = 2
          circle(context, point, radius + 1.5)
          context.stroke()
          context.strokeStyle = color
          context.lineWidth = 1.5
          circle(context, point, radius + 3.5)
          context.stroke()
        }
      }

      context.textBaseline = "middle"
      context.lineJoin = "round"
      const used: { x: number; y: number; width: number }[] = []
      const fits = (x: number, y: number, width: number, gap: number) =>
        x >= 4 &&
        x + width <= size.width - 4 &&
        !used.some(
          (label) =>
            Math.abs(label.y - y) < gap &&
            label.x <= x + width + 6 &&
            x <= label.x + label.width + 6
        )

      // The overview names each cluster, and fades them out as you zoom in.
      const overview = focused
        ? 0
        : Math.max(0, Math.min(1, (DETAIL_ZOOM - camera.zoom) / 0.6))
      if (overview > 0) {
        const centers = new Map<number, { x: number; y: number; n: number }>()
        for (const node of plotted) {
          if (highlight !== undefined && node.community !== highlight) continue
          const center = centers.get(node.community) ?? { x: 0, y: 0, n: 0 }
          center.x += node.x
          center.y += node.y
          center.n++
          centers.set(node.community, center)
        }
        context.font = `500 13px ${font}`
        context.lineWidth = 4
        // Only the largest clusters are named, so the names read as a map.
        const smallest = 3
        const order = [...centers]
          .filter(
            ([, center]) => center.n >= smallest || highlight !== undefined
          )
          .sort(([, a], [, b]) => b.n - a.n)
          .slice(0, 12)
        for (const [id, center] of order) {
          const name = names.get(id)
          if (!name) continue
          const point = local({
            x: center.x / center.n,
            y: center.y / center.n,
          })
          const text = name.length > 28 ? `${name.slice(0, 27)}…` : name
          const width = context.measureText(text).width
          const x = point.x - width / 2
          if (!fits(x, point.y, width, 18)) continue
          context.globalAlpha = overview
          context.strokeStyle = background
          context.fillStyle = foreground
          context.strokeText(text, x, point.y)
          context.fillText(text, x, point.y)
          used.push({ x, y: point.y, width })
        }
      }

      const labels = plotted.filter(
        (node) =>
          node.id === focused ||
          adjacent.has(node.id) ||
          (!focused &&
            lit(node.id) &&
            (plotted.length <= 12 || camera.zoom >= DETAIL_ZOOM - 0.4))
      )
      labels.sort(
        (a, b) =>
          Number(b.id === focused) - Number(a.id === focused) ||
          b.degree - a.degree
      )
      context.font = `400 12px ${font}`
      context.lineWidth = 4
      const detail = focused
        ? 1
        : Math.max(0, Math.min(1, (camera.zoom - DETAIL_ZOOM + 0.4) / 0.4))
      for (const node of labels) {
        const active = node.id === focused
        if (used.length >= (focused ? 32 : 48)) break
        const point = local(node)
        const text =
          node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label
        const width = context.measureText(text).width
        const x = point.x + nodeRadius(node, camera.zoom, fit) + 6
        const y = point.y
        if (!active && !fits(x, y, width, 15)) continue
        context.globalAlpha = active || adjacent.has(node.id) ? 1 : detail
        context.strokeStyle = background
        context.fillStyle = active ? foreground : muted
        context.font = `${active ? 500 : 400} 12px ${font}`
        context.strokeText(text, x, y)
        context.fillText(text, x, y)
        used.push({ x, y, width })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [
    bounds,
    camera.zoom,
    fit,
    focused,
    highlight,
    names,
    links,
    offset.x,
    offset.y,
    plotted,
    points,
    scale,
    size,
    theme,
    selected,
  ])

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    function wheel(event: WheelEvent) {
      event.preventDefault()
      const rect = element?.getBoundingClientRect()
      if (!rect) return
      const x = event.clientX - rect.left - rect.width / 2
      const y = event.clientY - rect.top - rect.height / 2
      const amount = Math.max(
        -120,
        Math.min(120, event.deltaY * (event.deltaMode ? 16 : 1))
      )
      setCamera((current) =>
        zoomAt(current, Math.exp(-amount * 0.004), { x, y })
      )
    }
    element.addEventListener("wheel", wheel, { passive: false })
    return () => element.removeEventListener("wheel", wheel)
  }, [])

  function hit(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    let nearest: string | undefined
    let minimum = Infinity
    for (const node of plotted) {
      const distance = Math.hypot(
        (node.x - bounds.x) * scale + offset.x - x,
        (node.y - bounds.y) * scale + offset.y - y
      )
      if (
        distance <= nodeRadius(node, camera.zoom, fit) + 4 &&
        distance < minimum
      ) {
        minimum = distance
        nearest = node.id
      }
    }
    return nearest
  }

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      pointer: event.pointerId,
      moved: false,
    }
  }

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const current = drag.current
    if (!current) {
      setHover(hit(event))
      return
    }
    if (current.pointer !== event.pointerId) return
    const x = event.clientX - current.x
    const y = event.clientY - current.y
    if (!current.moved && Math.hypot(x, y) < 4) return
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      pointer: event.pointerId,
      moved: true,
    }
    setIsPanning(true)
    setHover(undefined)
    setCamera((old) => ({ ...old, x: old.x + x, y: old.y + y }))
  }

  function pointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.pointer !== event.pointerId) return
    if (!drag.current.moved) onSelect(hit(event))
    finishDrag()
  }

  function finishDrag() {
    drag.current = null
    setIsPanning(false)
  }

  function zoom(amount: number) {
    setCamera((current) => zoomAt(current, amount, { x: 0, y: 0 }))
  }

  function onKeyDown(event: KeyboardEvent<HTMLCanvasElement>) {
    if (event.key === "+" || event.key === "=") zoom(1.25)
    else if (event.key === "-") zoom(0.8)
    else if (event.key === "0") setCamera(FIT)
    else if (event.key === "Escape") onSelect()
    else if (event.key.startsWith("Arrow")) {
      const x =
        event.key === "ArrowLeft" ? 36 : event.key === "ArrowRight" ? -36 : 0
      const y =
        event.key === "ArrowUp" ? 36 : event.key === "ArrowDown" ? -36 : 0
      setCamera((old) => ({ ...old, x: old.x + x, y: old.y + y }))
    } else return
    event.preventDefault()
  }

  return (
    <div className="relative min-h-0 min-w-0 flex-1" ref={host}>
      <canvas
        aria-label="Project knowledge graph. Use search to select a node. Arrow keys pan, plus and minus zoom, and zero fits the graph."
        className={cn(
          "absolute inset-0 size-full touch-none transition-opacity duration-500 ease-out focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none",
          positions ? "opacity-100" : "opacity-0",
          isPanning
            ? "cursor-grabbing"
            : hover
              ? "cursor-pointer"
              : "cursor-grab"
        )}
        onKeyDown={onKeyDown}
        onPointerCancel={finishDrag}
        onPointerDown={pointerDown}
        onPointerLeave={() => setHover(undefined)}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        ref={canvas}
        tabIndex={0}
      />
      {(!nodes.length || !positions || layoutError) && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 px-8 text-center text-sm text-muted-foreground"
          role="status"
        >
          {layoutError ? (
            "This graph isn’t available."
          ) : nodes.length ? (
            <>
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />{" "}
              Arranging graph…
            </>
          ) : (
            "No nodes in the selected communities."
          )}
        </div>
      )}
      <div className="absolute bottom-4 left-4 flex items-center gap-0.5 rounded-lg bg-popover/70 p-0.5 text-muted-foreground shadow-xs ring-1 ring-foreground/10 backdrop-blur-xl">
        <Button
          aria-label="Zoom in"
          size="icon-sm"
          variant="ghost"
          onClick={() => zoom(1.25)}
          title="Zoom in"
        >
          <Plus />
        </Button>
        <Button
          aria-label="Zoom out"
          size="icon-sm"
          variant="ghost"
          onClick={() => zoom(0.8)}
          title="Zoom out"
        >
          <Minus />
        </Button>
        <div aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
        <Button
          aria-label="Fit graph"
          size="icon-sm"
          variant="ghost"
          onClick={() => setCamera(FIT)}
          title="Fit graph"
        >
          <Focus />
        </Button>
      </div>
    </div>
  )
}

/** Dots shrink with a map that only fits small, so clusters stay apart. */
function nodeRadius(node: PlotNode, zoom: number, fit: number) {
  const shrink = Math.min(1, Math.max(0.45, fit * 2))
  return Math.min(13, node.radius * shrink * Math.sqrt(zoom))
}

function circle(
  context: CanvasRenderingContext2D,
  point: Point,
  radius: number
) {
  context.beginPath()
  context.arc(point.x, point.y, radius, 0, Math.PI * 2)
}

function zoomAt(current: Camera, amount: number, point: Point): Camera {
  const zoom = Math.min(8, Math.max(0.25, current.zoom * amount))
  const ratio = zoom / current.zoom
  return {
    zoom,
    x: point.x + (current.x - point.x) * ratio,
    y: point.y + (current.y - point.y) * ratio,
  }
}
