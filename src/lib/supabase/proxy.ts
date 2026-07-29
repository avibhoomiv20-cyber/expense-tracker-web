import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PRIVATE_CACHE_CONTROL =
  "private, no-cache, no-store, must-revalidate, max-age=0";

function protect(response: NextResponse) {
  response.headers.set("Cache-Control", PRIVATE_CACHE_CONTROL);
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  response.headers.append("Vary", "Cookie");
  return response;
}

function copySessionCookies(source: NextResponse, target: NextResponse) {
  source.cookies.getAll().forEach((cookie) => target.cookies.set(cookie));
  return protect(target);
}

export async function updateSession(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (
    path === "/api/health" ||
    path === "/robots.txt" ||
    path === "/sw.js" ||
    path === "/manifest.webmanifest"
  ) {
    return protect(NextResponse.next({ request }));
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    if (path === "/login") {
      return protect(NextResponse.next({ request }));
    }
    return protect(
      NextResponse.redirect(new URL("/login?error=configuration", request.url)),
    );
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers).forEach(([name, value]) =>
          response.headers.set(name, value),
        );
      },
    },
  });

  const { data, error } = await supabase.auth.getClaims();
  const signedIn = !error && Boolean(data?.claims?.sub);
  const isLogin = path === "/login";
  const isAuthCallback = path.startsWith("/auth/");

  if (!signedIn && !isLogin && !isAuthCallback) {
    const loginURL = new URL("/login", request.url);
    loginURL.searchParams.set("next", path === "/" ? "/" : path);
    return copySessionCookies(response, NextResponse.redirect(loginURL));
  }

  if (signedIn && isLogin) {
    return copySessionCookies(
      response,
      NextResponse.redirect(new URL("/", request.url)),
    );
  }

  return protect(response);
}
