import {
  BookOpenIcon,
  BrainIcon,
  FilmStripIcon,
  GearIcon,
  HeartIcon,
  KanbanIcon,
  PackageIcon,
  PaletteIcon,
  TargetIcon,
  TrayIcon,
  UserIcon,
  UsersIcon,
} from "@phosphor-icons/react";

const PACK_ICONS = {
  goals: { Icon: TargetIcon, name: "target" },
  media: { Icon: FilmStripIcon, name: "film-strip" },
  aesthetics: { Icon: PaletteIcon, name: "palette" },
  circle: { Icon: UsersIcon, name: "users" },
  learning_log: { Icon: BookOpenIcon, name: "book-open" },
  knowledge: { Icon: BrainIcon, name: "brain" },
  projects: { Icon: KanbanIcon, name: "kanban" },
  lifestyle: { Icon: HeartIcon, name: "heart" },
  preferences: { Icon: GearIcon, name: "gear" },
  profile: { Icon: UserIcon, name: "user" },
};

export const REVIEW_ICON = TrayIcon;

/** A pack's icon, falling back to a generic one so a new pack still renders. */
export function packIcon(key) {
  return PACK_ICONS[key]?.Icon || PackageIcon;
}

/** Semantic icon identifier for a pack (or "package" when falling back). */
export function packIconName(key) {
  if (key === "review") return "tray";
  return PACK_ICONS[key]?.name || "package";
}
