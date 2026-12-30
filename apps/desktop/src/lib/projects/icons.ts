import {
  Anchor,
  Atom,
  Bird,
  BookOpen,
  Box,
  Boxes,
  Brain,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  Camera,
  Cat,
  ChartLine,
  CircleCheck,
  Cloud,
  Code,
  Coffee,
  Compass,
  Cpu,
  CreditCard,
  Crown,
  Database,
  Dog,
  Feather,
  Fish,
  Flag,
  Flame,
  FlaskConical,
  Flower2,
  Folder,
  Gamepad2,
  Gem,
  Ghost,
  Globe,
  GraduationCap,
  Hammer,
  Hash,
  Headphones,
  Heart,
  Hexagon,
  House,
  Image,
  Infinity as InfinityIcon,
  Key,
  Layers,
  Leaf,
  Lightbulb,
  Lock,
  type LucideIcon,
  Mail,
  Map as MapIcon,
  MessageCircle,
  Monitor,
  Moon,
  Mountain,
  Music,
  Package,
  Palette,
  PawPrint,
  PenTool,
  Plane,
  Puzzle,
  Rabbit,
  Rocket,
  Server,
  Shield,
  ShoppingBag,
  Smartphone,
  Smile,
  Snowflake,
  Sparkles,
  Star,
  Sun,
  Target,
  Terminal,
  TreePine,
  Trophy,
  Turtle,
  Video,
  WandSparkles,
  Webhook,
  Wrench,
  Zap,
} from "lucide-react"

import { brandPaths } from "@/lib/projects/brands"
import { type ProjectIcon, projectColors } from "@/models/project"

type Symbol = {
  /** What `rcode.json` and saved projects call it, so it must never change. */
  id: string
  Icon: LucideIcon
}

export type IconGroup = { title: string; icons: Symbol[] }

export const symbolGroups: IconGroup[] = [
  {
    title: "Symbols",
    icons: [
      { id: "box", Icon: Box },
      { id: "boxes", Icon: Boxes },
      { id: "package", Icon: Package },
      { id: "layers", Icon: Layers },
      { id: "folder", Icon: Folder },
      { id: "hexagon", Icon: Hexagon },
      { id: "gem", Icon: Gem },
      { id: "star", Icon: Star },
      { id: "sparkles", Icon: Sparkles },
      { id: "zap", Icon: Zap },
      { id: "flame", Icon: Flame },
      { id: "heart", Icon: Heart },
      { id: "flag", Icon: Flag },
      { id: "target", Icon: Target },
      { id: "check", Icon: CircleCheck },
      { id: "hash", Icon: Hash },
      { id: "infinity", Icon: InfinityIcon },
      { id: "crown", Icon: Crown },
    ],
  },
  {
    title: "Building",
    icons: [
      { id: "terminal", Icon: Terminal },
      { id: "code", Icon: Code },
      { id: "bug", Icon: Bug },
      { id: "cpu", Icon: Cpu },
      { id: "server", Icon: Server },
      { id: "database", Icon: Database },
      { id: "cloud", Icon: Cloud },
      { id: "webhook", Icon: Webhook },
      { id: "globe", Icon: Globe },
      { id: "monitor", Icon: Monitor },
      { id: "phone", Icon: Smartphone },
      { id: "brain", Icon: Brain },
      { id: "atom", Icon: Atom },
      { id: "flask", Icon: FlaskConical },
      { id: "puzzle", Icon: Puzzle },
      { id: "wrench", Icon: Wrench },
      { id: "hammer", Icon: Hammer },
      { id: "rocket", Icon: Rocket },
      { id: "shield", Icon: Shield },
      { id: "lock", Icon: Lock },
      { id: "key", Icon: Key },
      { id: "palette", Icon: Palette },
      { id: "pen", Icon: PenTool },
      { id: "wand", Icon: WandSparkles },
      { id: "chart", Icon: ChartLine },
      { id: "chat", Icon: MessageCircle },
      { id: "mail", Icon: Mail },
    ],
  },
  {
    title: "Life",
    icons: [
      { id: "house", Icon: House },
      { id: "building", Icon: Building2 },
      { id: "briefcase", Icon: Briefcase },
      { id: "shop", Icon: ShoppingBag },
      { id: "card", Icon: CreditCard },
      { id: "calendar", Icon: Calendar },
      { id: "book", Icon: BookOpen },
      { id: "school", Icon: GraduationCap },
      { id: "idea", Icon: Lightbulb },
      { id: "game", Icon: Gamepad2 },
      { id: "music", Icon: Music },
      { id: "headphones", Icon: Headphones },
      { id: "camera", Icon: Camera },
      { id: "image", Icon: Image },
      { id: "video", Icon: Video },
      { id: "plane", Icon: Plane },
      { id: "map", Icon: MapIcon },
      { id: "compass", Icon: Compass },
      { id: "anchor", Icon: Anchor },
      { id: "coffee", Icon: Coffee },
      { id: "trophy", Icon: Trophy },
      { id: "smile", Icon: Smile },
      { id: "ghost", Icon: Ghost },
      { id: "sun", Icon: Sun },
      { id: "moon", Icon: Moon },
      { id: "snowflake", Icon: Snowflake },
      { id: "mountain", Icon: Mountain },
      { id: "tree", Icon: TreePine },
      { id: "leaf", Icon: Leaf },
      { id: "flower", Icon: Flower2 },
      { id: "feather", Icon: Feather },
      { id: "cat", Icon: Cat },
      { id: "dog", Icon: Dog },
      { id: "paw", Icon: PawPrint },
      { id: "rabbit", Icon: Rabbit },
      { id: "turtle", Icon: Turtle },
      { id: "bird", Icon: Bird },
      { id: "fish", Icon: Fish },
    ],
  },
]

const symbols = new Map(
  symbolGroups.flatMap(({ icons }) => icons.map((icon) => [icon.id, icon]))
)

const brands = new Map(
  Object.entries(brandPaths).map(([id, brand]) => [`brand:${id}`, brand])
)

/** What a project gets when nobody chose a symbol for it. */
export const SUGGESTED_SYMBOL = "box"

const defaultIcon: ProjectIcon = {
  kind: "symbol",
  name: SUGGESTED_SYMBOL,
  color: "gray",
}

/** An icon for a folder without one, in a color that is always the same. */
export function suggestIcon(name: string): ProjectIcon {
  if (!name) return defaultIcon
  let sum = 0
  for (const char of name) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973
  const colors = projectColors.slice(1)
  const color = colors[sum % colors.length] ?? "gray"
  return { kind: "symbol", name: SUGGESTED_SYMBOL, color }
}

export function getSymbol(name: string): LucideIcon {
  return symbols.get(name)?.Icon ?? Box
}

export function getBrandPath(name: string): string | undefined {
  return brands.get(name)?.path
}
