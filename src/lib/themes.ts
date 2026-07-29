export const THEME_IDS = [
  "montaire-ivory",
  "obsidian-reserve",
  "sapphire-atelier",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = "montaire-ivory";
export const THEME_STORAGE_KEY = "montaire.theme";

export const THEMES: ReadonlyArray<{
  id: ThemeId;
  name: string;
  description: string;
  appearance: "light" | "dark";
}> = [
  {
    id: "montaire-ivory",
    name: "Montaire Ivory",
    description: "Warm, discreet and timeless",
    appearance: "light",
  },
  {
    id: "obsidian-reserve",
    name: "Obsidian Reserve",
    description: "Private, focused and nocturnal",
    appearance: "dark",
  },
  {
    id: "sapphire-atelier",
    name: "Sapphire Atelier",
    description: "Crisp, architectural and modern",
    appearance: "light",
  },
];

export function isThemeId(value: string | null): value is ThemeId {
  return THEME_IDS.some((theme) => theme === value);
}
