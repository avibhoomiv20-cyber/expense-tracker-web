"use client";

import { THEMES } from "@/lib/themes";
import { useLuxuryTheme } from "./theme-provider";
import styles from "./theme-picker.module.css";

export function ThemePicker() {
  const { theme, setTheme } = useLuxuryTheme();

  return (
    <div className={styles.grid} role="radiogroup" aria-label="Luxury theme">
      {THEMES.map((item) => (
        <button
          aria-checked={theme === item.id}
          className={styles.option}
          data-preview={item.id}
          key={item.id}
          onClick={() => setTheme(item.id)}
          role="radio"
          type="button"
        >
          <span className={styles.preview}>
            <i />
            <i />
            <i />
          </span>
          <span>
            <strong>
              <span className={styles.themeIcon} aria-hidden="true">
                {item.icon}
              </span>
              {item.name}
            </strong>
            <small>{item.description}</small>
          </span>
          <span className={styles.selection} aria-hidden="true">
            {theme === item.id ? "✓" : ""}
          </span>
        </button>
      ))}
    </div>
  );
}
