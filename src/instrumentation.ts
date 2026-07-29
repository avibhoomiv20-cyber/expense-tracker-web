import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = (
  error,
  _request,
  context,
) => {
  // Deliberately omit messages, headers, URLs, query strings, request bodies,
  // user identifiers, and financial content from production logs.
  const digest =
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : "unavailable";

  console.error("montaire_server_error", {
    digest,
    route: context.routePath,
    type: context.routeType,
  });
};
