export const THEME_IDS = [
  "montaire-ivory",
  "obsidian-reserve",
  "sapphire-atelier",
  "bali-veranda",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = "montaire-ivory";
export const THEME_STORAGE_KEY = "montaire.theme";

export const THEMES: ReadonlyArray<{
  id: ThemeId;
  name: string;
  description: string;
  appearance: "light" | "dark";
  icon: string;
}> = [
  {
    id: "montaire-ivory",
    name: "Montaire Ivory",
    description: "Warm, discreet and timeless",
    appearance: "light",
    icon: "◆",
  },
  {
    id: "obsidian-reserve",
    name: "Obsidian Reserve",
    description: "Private, focused and nocturnal",
    appearance: "dark",
    icon: "◐",
  },
  {
    id: "sapphire-atelier",
    name: "Sapphire Atelier",
    description: "Crisp, architectural and modern",
    appearance: "light",
    icon: "◇",
  },
  {
    id: "bali-veranda",
    name: "Bali Veranda",
    description: "Sun-washed, relaxed and quietly crafted",
    appearance: "light",
    icon: "☼",
  },
];

export function isThemeId(value: string | null): value is ThemeId {
  return THEME_IDS.some((theme) => theme === value);
}
