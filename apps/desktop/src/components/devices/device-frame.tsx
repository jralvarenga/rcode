// Frame geometry adapted from Magic UI's iPhone and Android components (MIT).
import { type ReactNode, useId } from "react"

const device = { width: 436, height: 904 }
const screen = { x: 17, y: 15, width: 402, height: 874 }
/** Rectangle with the continuous corners used on Apple hardware. */
function roundedRect(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const right = x + width
  const bottom = y + height
  const a = 1.5287 * radius
  const b = 1.0885 * radius
  const c = 0.8684 * radius
  const d = 0.6315 * radius
  const e = 0.3728 * radius
  const f = 0.1691 * radius
  const g = 0.0749 * radius

  return [
    `M${x + a} ${y}H${right - a}`,
    `C${right - b} ${y} ${right - c} ${y} ${right - d} ${y + g}`,
    `C${right - e} ${y + f} ${right - f} ${y + e} ${right - g} ${y + d}`,
    `C${right} ${y + c} ${right} ${y + b} ${right} ${y + a}V${bottom - a}`,
    `C${right} ${bottom - b} ${right} ${bottom - c} ${right - g} ${bottom - d}`,
    `C${right - f} ${bottom - e} ${right - e} ${bottom - f} ${right - d} ${bottom - g}`,
    `C${right - c} ${bottom} ${right - b} ${bottom} ${right - a} ${bottom}H${x + a}`,
    `C${x + b} ${bottom} ${x + c} ${bottom} ${x + d} ${bottom - g}`,
    `C${x + e} ${bottom - f} ${x + f} ${bottom - e} ${x + g} ${bottom - d}`,
    `C${x} ${bottom - c} ${x} ${bottom - b} ${x} ${bottom - a}V${y + a}`,
    `C${x} ${y + b} ${x} ${y + c} ${x + g} ${y + d}`,
    `C${x + f} ${y + e} ${x + e} ${y + f} ${x + d} ${y + g}`,
    `C${x + c} ${y} ${x + b} ${y} ${x + a} ${y}Z`,
  ].join("")
}

const screenPath = roundedRect(
  screen.x,
  screen.y,
  screen.width,
  screen.height,
  62
)
// The rim ends under the bezel so its color cannot show at the screen edge.
const rimPath =
  roundedRect(2.5, 1.5, 431, 901, 76) + roundedRect(11, 10, 414, 884, 67.5)
const bezelPath = roundedRect(7, 6, 422, 892, 71.5)

function Iphone({ showCamera }: { showCamera: boolean }) {
  const id = useId()
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
      viewBox={`0 0 ${device.width} ${device.height}`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={`${id}-rim`} x2="0" y2="1">
          <stop stopColor="#c9c5bd" />
          <stop offset=".02" stopColor="#8b8780" />
          <stop offset=".055" stopColor="#efece6" />
          <stop offset=".15" stopColor="#a8a49c" />
          <stop offset=".5" stopColor="#8f8b83" />
          <stop offset=".88" stopColor="#aeaaa2" />
          <stop offset=".95" stopColor="#e6e3dc" />
          <stop offset=".985" stopColor="#7d7972" />
          <stop offset="1" stopColor="#b9b5ad" />
        </linearGradient>
        <linearGradient id={`${id}-key`}>
          <stop stopColor="#d6d2ca" />
          <stop offset=".4" stopColor="#a5a199" />
          <stop offset="1" stopColor="#66635d" />
        </linearGradient>
      </defs>

      <g fill={`url(#${id}-key)`} stroke="#6d6a64" strokeWidth=".6">
        <rect x=".5" y="164" width="5" height="33" rx="1.5" />
        <rect x=".5" y="231" width="5" height="64" rx="1.5" />
        <rect x=".5" y="312" width="5" height="64" rx="1.5" />
        <rect
          x="430.5"
          y="262"
          width="5"
          height="104"
          rx="1.5"
          transform="rotate(180 433 314)"
        />
      </g>
      <path
        d={rimPath}
        fill={`url(#${id}-rim)`}
        fillRule="evenodd"
        stroke="#77736c"
        strokeWidth=".8"
      />
      <path
        d="M2.5 92h6M427.5 92h6M2.5 812h6M427.5 812h6"
        stroke="#6b6861"
        strokeWidth="4"
        strokeOpacity=".7"
      />
      <path d={bezelPath + screenPath} fill="#050506" fillRule="evenodd" />
      <path d={bezelPath} stroke="#2c2b29" strokeWidth="1.5" />
      <rect x="189" y="8" width="58" height="2" rx="1" fill="#1c1c1e" />

      {showCamera && (
        <g>
          <rect x="155" y="29" width="126" height="37" rx="18.5" fill="#000" />
          <circle cx="262" cy="47.5" r="7" fill="#0b0c13" />
          <circle cx="262" cy="47.5" r="4" fill="#121a2e" />
          <circle cx="260.6" cy="46" r="1.4" fill="#41517c" />
        </g>
      )}
    </svg>
  )
}

/** Rectangle with round corners, as on Android hardware. */
function androidRect(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const arc = (dx: number, dy: number) =>
    `a${radius} ${radius} 0 0 1 ${dx} ${dy}`
  const across = width - 2 * radius
  const down = height - 2 * radius
  return [
    `M${x + radius} ${y}h${across}${arc(radius, radius)}v${down}`,
    `${arc(-radius, radius)}h${-across}${arc(-radius, -radius)}v${-down}`,
    `${arc(radius, -radius)}Z`,
  ].join("")
}

const androidScreen = { x: 16, y: 12, width: 360, height: 800 }
/** Emulators draw up to their corners, so rounder ones would cover the clock. */
const ANDROID_RADIUS = 14
const androidScreenPath = androidRect(16, 12, 360, 800, ANDROID_RADIUS)
const androidRimPath =
  androidRect(4.5, 0.5, 383, 823, ANDROID_RADIUS + 11.5) + androidScreenPath
const androidBezelPath =
  androidRect(8, 4, 376, 816, ANDROID_RADIUS + 8) + androidScreenPath

function Android({ showCamera }: { showCamera: boolean }) {
  const id = useId()
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full"
      viewBox="0 0 392 824"
      fill="none"
    >
      <defs>
        <linearGradient id={`${id}-rim`} x2="0" y2="1">
          <stop stopColor="#b8bbc0" />
          <stop offset=".025" stopColor="#484b50" />
          <stop offset=".06" stopColor="#e0e1e4" />
          <stop offset=".16" stopColor="#777a80" />
          <stop offset=".55" stopColor="#45474c" />
          <stop offset=".91" stopColor="#8c9096" />
          <stop offset=".96" stopColor="#d3d5d9" />
          <stop offset=".99" stopColor="#46484c" />
          <stop offset="1" stopColor="#a4a6ab" />
        </linearGradient>
        <linearGradient id={`${id}-key`}>
          <stop stopColor="#28292c" />
          <stop offset=".75" stopColor="#91949a" />
          <stop offset="1" stopColor="#4e5056" />
        </linearGradient>
      </defs>

      <g>
        <g fill={`url(#${id}-key)`} stroke="#36383d" strokeWidth=".6">
          <rect x="386" y="156" width="5" height="52" rx="2" />
          <rect x="386" y="248" width="5" height="98" rx="2" />
        </g>
        <path
          d={androidRimPath}
          fill={`url(#${id}-rim)`}
          fillRule="evenodd"
          stroke="#45464a"
        />
        <path
          d="M5 78h4m375 0h3M5 746h4m375 0h3"
          stroke="#252628"
          strokeWidth="3"
          strokeOpacity=".6"
        />
        <path
          d={androidBezelPath}
          fill="#09090b"
          fillRule="evenodd"
          stroke="#242528"
        />
        <rect
          x="9"
          y="5"
          width="374"
          height="814"
          rx={ANDROID_RADIUS + 7}
          fill="none"
          stroke="white"
          strokeOpacity=".2"
        />
        <rect x="166" y="5" width="60" height="2" rx="1" fill="#09090b" />
      </g>
      {showCamera && (
        <g transform="translate(196 32)" pointerEvents="none">
          <circle r="8.5" fill="#070709" stroke="#17171b" />
          <circle r="4.5" fill="#11151f" stroke="#252833" />
          <circle cx="-1.2" cy="-1.4" r="1.6" fill="#495776" />
          <circle cx="1" cy="1.6" r="1" fill="#28354a" />
        </g>
      )}
    </svg>
  )
}

export function DeviceFrame({
  android,
  showCamera,
  children,
}: {
  android: boolean
  showCamera: boolean
  children: ReactNode
}) {
  const width = android ? 392 : device.width
  const height = android ? 824 : device.height
  const area = android ? androidScreen : screen
  const radius = android ? ANDROID_RADIUS : 62

  return (
    <div
      className="relative w-full drop-shadow-xl"
      style={{ aspectRatio: width / height }}
    >
      <div
        className="absolute overflow-hidden bg-card"
        style={{
          inset: `${((area.y - 1) / height) * 100}% ${((area.x - 1) / width) * 100}%`,
          borderRadius: `${(radius / area.width) * 100}% / ${(radius / area.height) * 100}%`,
        }}
      >
        {children}
      </div>
      {android ? (
        <Android showCamera={showCamera} />
      ) : (
        <Iphone showCamera={showCamera} />
      )}
    </div>
  )
}
