import type { ButtonHTMLAttributes } from "react";
import styles from "./luxury-button.module.css";

type LuxuryButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet" | "destructive";
};

export function LuxuryButton({
  className,
  variant = "primary",
  type = "button",
  ...props
}: LuxuryButtonProps) {
  return (
    <button
      className={[styles.button, styles[variant], className]
        .filter(Boolean)
        .join(" ")}
      type={type}
      {...props}
    />
  );
}
