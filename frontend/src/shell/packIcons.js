import {
  ArrowsLeftRightIcon,
  BookOpenIcon,
  BrainIcon,
  ClockCounterClockwiseIcon,
  FadersIcon,
  FilmStripIcon,
  GearIcon,
  HeartIcon,
  IdentificationCardIcon,
  KanbanIcon,
  PackageIcon,
  PaletteIcon,
  ShieldCheckIcon,
  SquaresFourIcon,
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
  preferences: { Icon: FadersIcon, name: "faders" },
  profile: { Icon: UserIcon, name: "user" },
};

export const OVERVIEW_ICON = SquaresFourIcon;
export const REVIEW_ICON = TrayIcon;
export const HISTORY_ICON = ClockCounterClockwiseIcon;
export const ASSISTANTS_ICON = ArrowsLeftRightIcon;
export const PORTABILITY_ICON = IdentificationCardIcon;
export const TRUST_ICON = ShieldCheckIcon;
export const SETTINGS_ICON = GearIcon;
export const PREFERENCES_ICON = FadersIcon;

/** A pack's icon, falling back to a generic one so a new pack still renders. */
export function packIcon(key) {
  return PACK_ICONS[key]?.Icon || PackageIcon;
}

/** Semantic icon identifier for a pack (or "package" when falling back). */
export function packIconName(key) {
  if (key === "overview") return "squares-four";
  if (key === "review") return "tray";
  if (key === "history") return "clock-counter-clockwise";
  if (key === "assistants") return "arrows-left-right";
  if (key === "portability") return "identification-card";
  if (key === "trust") return "shield-check";
  if (key === "settings") return "gear";
  return PACK_ICONS[key]?.name || "package";
}
