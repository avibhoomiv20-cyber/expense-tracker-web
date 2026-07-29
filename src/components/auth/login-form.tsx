"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LuxuryButton } from "@/components/luxury/luxury-button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import styles from "@/app/page.module.css";

function safeAuthMessage(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("supabase is not configured")) {
    return "Local Supabase configuration is missing. Add the project URL and publishable key to .env.local, then restart the app.";
  }
  if (message.includes("invalid login")) return "Email or password is incorrect.";
  if (message.includes("email not confirmed")) {
    return "Confirm your email before signing in.";
  }
  if (message.includes("rate")) {
    return "Too many attempts. Wait briefly, then try again.";
  }
  return "Authentication was not completed. Your information is unchanged.";
}

export function LoginForm({ initialMessage = "" }: { initialMessage?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(initialMessage);

  async function authenticate(mode: "sign-in" | "sign-up") {
    setBusy(true);
    setMessage(
      mode === "sign-in"
        ? "Signing in securely…"
        : "Creating your private workspace…",
    );
    try {
      const supabase = getSupabaseBrowserClient();
      if (mode === "sign-in") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        router.replace("/");
        router.refresh();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (error) throw error;
        if (data.session) {
          router.replace("/");
          router.refresh();
        } else {
          setMessage("Check your email to confirm the account, then sign in.");
        }
      }
    } catch (caught) {
      setMessage(safeAuthMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const valid = email.trim().includes("@") && password.length >= 6;

  return (
    <main className={styles.authShell}>
      <form
        className={styles.authCard}
        onSubmit={(event) => {
          event.preventDefault();
          void authenticate("sign-in");
        }}
      >
        <div className={styles.authBrand}>
          <span className={styles.brandMark}>M</span>
          <div>
            <p className="eyebrow">Montaire</p>
            <strong>Private Wealth Intelligence</strong>
          </div>
        </div>
        <div className={styles.authIntro}>
          <h1>Welcome back</h1>
          <p>
            Use the same account as your Mac app. The session is protected by
            server-validated, secure cookies and Supabase ownership rules.
          </p>
        </div>
        <label className={styles.field}>
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label className={styles.field}>
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={6}
            required
          />
        </label>
        <div className={styles.authActions}>
          <LuxuryButton
            variant="secondary"
            disabled={busy || !valid}
            onClick={() => void authenticate("sign-up")}
          >
            Create account
          </LuxuryButton>
          <LuxuryButton type="submit" disabled={busy || !valid}>
            {busy ? "Please wait…" : "Sign in"}
          </LuxuryButton>
        </div>
        <p className={styles.authStatus} role="status" aria-live="polite">
          {message}
        </p>
      </form>
    </main>
  );
}
