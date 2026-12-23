import { Button } from "@repo/ui/components/button"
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
import "./knowledge.css"

type Point = { x: number; y: number }
type Size = { width: number; height: number }
type Camera = Point & { zoom: number }
type PlotNode = GraphNode & Point & { radius: number; color: string }

type GraphCanvasProps = {
  nodes: GraphNode[]
  links: GraphLink[]
  colors: ReadonlyMap<number, number>
  selected?: string
  onSelect: (id?: string) => void
}

const FIT: Camera = { x: 0, y: 0, zoom: 1 }

export function GraphCanvas({
  nodes,
  links,
  colors,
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
    worker.onerror = () => setLayoutError(true)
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
        radius: Math.min(8.5, 2.9 + Math.sqrt(node.degree) * 0.62),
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
      const background = style.getPropertyValue("--background").trim()
      const local = (point: Point): Point => ({
        x: (point.x - bounds.x) * scale + offset.x,
        y: (point.y - bounds.y) * scale + offset.y,
      })
      const adjacent = new Set<string>()
      context.setTransform(density, 0, 0, density, 0, 0)
      context.clearRect(0, 0, size.width, size.height)
      for (const link of links) {
        const source = points.get(link.source)
        const target = points.get(link.target)
        if (!source || !target) continue
        const active = link.source === focused || link.target === focused
        if (active)
          adjacent.add(link.source === focused ? link.target : link.source)
        const a = local(source)
        const b = local(target)
        context.beginPath()
        context.moveTo(a.x, a.y)
        context.lineTo(b.x, b.y)
        context.globalAlpha = active ? 0.72 : focused ? 0.07 : 0.28
        context.strokeStyle = pathColors.get(link.source) ?? foreground
        context.lineWidth = active ? 1.45 : 0.75
        context.stroke()
      }

      const labels: PlotNode[] = []
      for (const node of plotted) {
        const point = local(node)
        if (
          point.x < -25 ||
          point.y < -25 ||
          point.x > size.width + 25 ||
          point.y > size.height + 25
        )
          continue
        const active = node.id === focused
        const radius = nodeRadius(node, camera.zoom)
        context.fillStyle = pathColors.get(node.id) ?? foreground
        if (active) {
          context.globalAlpha = 0.23
          circle(context, point, radius + 7)
          context.fill()
        }
        context.globalAlpha =
          active || adjacent.has(node.id) ? 1 : focused ? 0.28 : 0.92
        circle(context, point, radius)
        context.fill()
        if (active || node.id === selected) {
          context.strokeStyle = foreground
          context.lineWidth = 1
          context.stroke()
        }
        if (
          active ||
          adjacent.has(node.id) ||
          node.degree >= 4 ||
          plotted.length <= 12 ||
          camera.zoom >= 2.75
        )
          labels.push(node)
      }

      context.globalAlpha = 1
      context.font = "500 11px system-ui"
      context.textBaseline = "middle"
      context.lineJoin = "round"
      context.lineWidth = 4
      const used: { x: number; y: number; width: number }[] = []
      labels.sort(
        (a, b) =>
          Number(b.id === focused) - Number(a.id === focused) ||
          b.degree - a.degree
      )
      for (const node of labels) {
        const active = node.id === focused
        if (focused && !active && !adjacent.has(node.id)) continue
        if (used.length >= (focused || camera.zoom >= 2 ? 28 : 12)) break
        const point = local(node)
        const text =
          node.label.length > 32 ? `${node.label.slice(0, 31)}…` : node.label
        const textWidth = context.measureText(text).width
        const x = point.x + nodeRadius(node, camera.zoom) + 5
        const y = point.y + 1
        if (
          !active &&
          (x + textWidth > size.width - 8 ||
            used.some(
              (label) =>
                Math.abs(label.y - y) < 15 &&
                label.x <= x + textWidth + 5 &&
                x <= label.x + label.width + 5
            ))
        )
          continue
        context.strokeStyle = background
        context.fillStyle = foreground
        context.globalAlpha = active ? 1 : 0.8
        context.strokeText(text, x, y)
        context.fillText(text, x, y)
        used.push({ x, y, width: textWidth })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [
    bounds,
    camera.zoom,
    focused,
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
      if (distance <= nodeRadius(node, camera.zoom) + 4 && distance < minimum) {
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
    <div
      className="relative min-h-0 min-w-0 flex-1"
      data-graph-surface
      ref={host}
    >
      <canvas
        aria-label="Project knowledge graph. Use search to select a node. Arrow keys pan, plus and minus zoom, and zero fits the graph."
        className={`absolute inset-0 size-full touch-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset ${isPanning ? "cursor-grabbing" : hover ? "cursor-pointer" : "cursor-grab"}`}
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
            "Could not lay out this graph."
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
      <div className="absolute bottom-4 left-4 flex items-center rounded-lg border bg-card p-1 shadow-xs">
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
        <div className="mx-1 h-4 w-px bg-border" />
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

function nodeRadius(node: PlotNode, zoom: number) {
  return Math.min(13, node.radius * Math.sqrt(zoom))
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
