"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

function pathnameOnly(rawURL: string) {
  try {
    const url = new URL(rawURL);
    return `${url.origin}${url.pathname}`;
  } catch {
    return rawURL.split("?")[0].split("#")[0];
  }
}

export function PrivacyMonitoring() {
  return (
    <>
      <SpeedInsights
        sampleRate={0.25}
        beforeSend={(event) => ({
          ...event,
          url: pathnameOnly(event.url),
        })}
      />
      <Analytics
        beforeSend={(event: BeforeSendEvent) => {
          const url = pathnameOnly(event.url);
          // The authenticated workspace is intentionally excluded from page
          // analytics. Only the public login route is counted.
          if (!url.endsWith("/login")) return null;
          return { ...event, url };
        }}
      />
    </>
  );
}
