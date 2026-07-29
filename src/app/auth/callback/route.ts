import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const PRIVATE_CACHE_CONTROL =
  "private, no-cache, no-store, must-revalidate, max-age=0";

function safeNext(value: string | null) {
  return value?.startsWith("/") && !value.startsWith("//") ? value : "/";
}

function privateRedirect(url: URL) {
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", PRIVATE_CACHE_CONTROL);
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  return response;
}

export async function GET(request: NextRequest) {
  const requestURL = new URL(request.url);
  const code = requestURL.searchParams.get("code");
  const tokenHash = requestURL.searchParams.get("token_hash");
  const type = requestURL.searchParams.get("type") as EmailOtpType | null;
  const destination = safeNext(requestURL.searchParams.get("next"));
  const supabase = await createServerSupabaseClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return privateRedirect(new URL(destination, requestURL.origin));
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (!error) {
      return privateRedirect(new URL(destination, requestURL.origin));
    }
  }

  return privateRedirect(
    new URL("/login?error=confirmation", requestURL.origin),
  );
}
