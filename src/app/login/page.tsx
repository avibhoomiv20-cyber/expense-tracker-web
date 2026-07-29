import { LoginForm } from "@/components/auth/login-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const initialMessage =
    error === "configuration"
      ? "This environment is missing its Supabase configuration."
      : error === "confirmation"
        ? "The confirmation link is invalid or expired."
        : "";

  return <LoginForm initialMessage={initialMessage} />;
}
