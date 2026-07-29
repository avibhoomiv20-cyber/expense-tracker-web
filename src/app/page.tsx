import { redirect } from "next/navigation";
import { FinanceProvider } from "@/components/finance/finance-provider";
import Home from "@/components/workspace/workspace";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function PrivateWorkspacePage() {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error || !data?.claims?.sub) redirect("/login");

  return (
    <FinanceProvider>
      <Home />
    </FinanceProvider>
  );
}
