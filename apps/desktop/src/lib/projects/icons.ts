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
  /** Saved with projects, so it must never change. */
  id: string
  /** Its name, then other words that find it. */
  words: string
  Icon: LucideIcon
}

export type IconGroup = { title: string; icons: Symbol[] }

export const symbolGroups: IconGroup[] = [
  {
    title: "Symbols",
    icons: [
      { id: "box", words: "Box cube project", Icon: Box },
      { id: "boxes", words: "Boxes cubes modules", Icon: Boxes },
      { id: "package", words: "Package library parcel", Icon: Package },
      { id: "layers", words: "Layers stack", Icon: Layers },
      { id: "folder", words: "Folder directory", Icon: Folder },
      { id: "hexagon", words: "Hexagon shape", Icon: Hexagon },
      { id: "gem", words: "Gem diamond ruby", Icon: Gem },
      { id: "star", words: "Star favorite", Icon: Star },
      { id: "sparkles", words: "Sparkles ai magic", Icon: Sparkles },
      { id: "zap", words: "Bolt zap fast lightning", Icon: Zap },
      { id: "flame", words: "Flame fire hot", Icon: Flame },
      { id: "heart", words: "Heart love health", Icon: Heart },
      { id: "flag", words: "Flag goal", Icon: Flag },
      { id: "target", words: "Target focus goal", Icon: Target },
      { id: "check", words: "Check done tasks", Icon: CircleCheck },
      { id: "hash", words: "Hash number channel", Icon: Hash },
      { id: "infinity", words: "Infinity loop", Icon: InfinityIcon },
      { id: "crown", words: "Crown king", Icon: Crown },
    ],
  },
  {
    title: "Building",
    icons: [
      { id: "terminal", words: "Terminal cli shell", Icon: Terminal },
      { id: "code", words: "Code developer", Icon: Code },
      { id: "bug", words: "Bug debug", Icon: Bug },
      { id: "cpu", words: "Chip cpu hardware", Icon: Cpu },
      { id: "server", words: "Server backend api", Icon: Server },
      { id: "database", words: "Database sql storage", Icon: Database },
      { id: "cloud", words: "Cloud deploy hosting", Icon: Cloud },
      { id: "webhook", words: "Webhook integration", Icon: Webhook },
      { id: "globe", words: "Globe web site world", Icon: Globe },
      { id: "monitor", words: "Monitor desktop app", Icon: Monitor },
      { id: "phone", words: "Phone mobile app", Icon: Smartphone },
      { id: "brain", words: "Brain ai machine learning", Icon: Brain },
      { id: "atom", words: "Atom science", Icon: Atom },
      { id: "flask", words: "Flask experiment lab test", Icon: FlaskConical },
      { id: "puzzle", words: "Puzzle plugin extension", Icon: Puzzle },
      { id: "wrench", words: "Wrench tools settings", Icon: Wrench },
      { id: "hammer", words: "Hammer build", Icon: Hammer },
      { id: "rocket", words: "Rocket launch startup", Icon: Rocket },
      { id: "shield", words: "Shield security", Icon: Shield },
      { id: "lock", words: "Lock private", Icon: Lock },
      { id: "key", words: "Key auth password", Icon: Key },
      { id: "palette", words: "Palette design color", Icon: Palette },
      { id: "pen", words: "Pen vector design", Icon: PenTool },
      { id: "wand", words: "Wand magic", Icon: WandSparkles },
      { id: "chart", words: "Chart analytics finance", Icon: ChartLine },
      { id: "chat", words: "Chat message", Icon: MessageCircle },
      { id: "mail", words: "Mail email", Icon: Mail },
    ],
  },
  {
    title: "Life",
    icons: [
      { id: "house", words: "House home", Icon: House },
      { id: "building", words: "Building office company", Icon: Building2 },
      { id: "briefcase", words: "Briefcase work business", Icon: Briefcase },
      { id: "shop", words: "Shop store bag commerce", Icon: ShoppingBag },
      { id: "card", words: "Card payments billing", Icon: CreditCard },
      { id: "calendar", words: "Calendar date schedule", Icon: Calendar },
      { id: "book", words: "Book docs reading", Icon: BookOpen },
      { id: "school", words: "School learning course", Icon: GraduationCap },
      { id: "idea", words: "Idea light bulb", Icon: Lightbulb },
      { id: "game", words: "Game controller play", Icon: Gamepad2 },
      { id: "music", words: "Music audio song", Icon: Music },
      { id: "headphones", words: "Headphones podcast", Icon: Headphones },
      { id: "camera", words: "Camera photo", Icon: Camera },
      { id: "image", words: "Image picture gallery", Icon: Image },
      { id: "video", words: "Video film", Icon: Video },
      { id: "plane", words: "Plane travel flight", Icon: Plane },
      { id: "map", words: "Map places", Icon: MapIcon },
      { id: "compass", words: "Compass explore", Icon: Compass },
      { id: "anchor", words: "Anchor sea ship", Icon: Anchor },
      { id: "coffee", words: "Coffee cafe food", Icon: Coffee },
      { id: "trophy", words: "Trophy sports win", Icon: Trophy },
      { id: "smile", words: "Smile happy face", Icon: Smile },
      { id: "ghost", words: "Ghost spooky", Icon: Ghost },
      { id: "sun", words: "Sun day weather", Icon: Sun },
      { id: "moon", words: "Moon night dark", Icon: Moon },
      { id: "snowflake", words: "Snowflake winter cold", Icon: Snowflake },
      { id: "mountain", words: "Mountain outdoors", Icon: Mountain },
      { id: "tree", words: "Tree forest nature", Icon: TreePine },
      { id: "leaf", words: "Leaf plant eco", Icon: Leaf },
      { id: "flower", words: "Flower garden", Icon: Flower2 },
      { id: "feather", words: "Feather light writing", Icon: Feather },
      { id: "cat", words: "Cat pet animal", Icon: Cat },
      { id: "dog", words: "Dog pet animal", Icon: Dog },
      { id: "paw", words: "Paw pet animal", Icon: PawPrint },
      { id: "rabbit", words: "Rabbit fast animal", Icon: Rabbit },
      { id: "turtle", words: "Turtle slow animal", Icon: Turtle },
      { id: "bird", words: "Bird animal", Icon: Bird },
      { id: "fish", words: "Fish animal sea", Icon: Fish },
    ],
  },
]

const symbols = new Map(
  symbolGroups.flatMap(({ icons }) => icons.map((icon) => [icon.id, icon]))
)

const brands = new Map(
  Object.entries(brandPaths).map(([id, brand]) => [`brand:${id}`, brand])
)

export const defaultIcon: ProjectIcon = {
  kind: "symbol",
  name: "box",
  color: "gray",
}

/** An icon for a folder without one, in a color that is always the same. */
export function suggestIcon(name: string): ProjectIcon {
  if (!name) return defaultIcon
  let sum = 0
  for (const char of name) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973
  const colors = projectColors.slice(1)
  const color = colors[sum % colors.length] ?? "gray"
  return { kind: "symbol", name: "box", color }
}

export function getSymbol(name: string): LucideIcon {
  return symbols.get(name)?.Icon ?? Box
}

export function getBrandPath(name: string): string | undefined {
  return brands.get(name)?.path
}

export type IconChoice = { name: string; label: string }

/** Lists the icons that match every word, in the groups they belong to. */
export function searchIcons(
  query: string
): { title: string; icons: IconChoice[] }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const fits = (text: string) =>
    words.every((word) => text.toLowerCase().includes(word))
  const groups = [
    ...symbolGroups.map(({ title, icons }) => ({
      title,
      icons: icons
        .filter((icon) => fits(`${title} ${icon.words}`))
        .map((icon) => ({
          name: icon.id,
          label: icon.words.split(" ")[0] ?? icon.id,
        })),
    })),
    {
      title: "Brands",
      icons: [...brands]
        .filter(([, { title }]) => fits(`brands ${title}`))
        .map(([name, { title }]) => ({ name, label: title })),
    },
  ]
  return groups.filter(({ icons }) => icons.length)
}
