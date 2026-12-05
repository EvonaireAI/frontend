// Content-Security-Policy builder. Middleware calls this per request so
// script-src can carry a nonce instead of 'unsafe-inline'; keeping it pure
// lets the node --test suite pin the directive set without a Next runtime.

function originOf(value: string | undefined): string {
  if (!value) return ""
  try {
    return new URL(value).origin
  } catch {
    return ""
  }
}

export function buildContentSecurityPolicy(options: {
  nonce: string
  apiBase?: string
  posthogHost?: string
  isDev?: boolean
}): string {
  const {
    nonce,
    apiBase = "",
    posthogHost = "https://us.i.posthog.com",
    isDev = false,
  } = options

  // NEXT_PUBLIC_API_BASE_URL may be a relative path ("/api"), in which case
  // requests are same-origin and no extra source is needed.
  const apiOrigin = originOf(apiBase)
  const apiSources = apiOrigin ? ` ${apiOrigin}` : ""

  // PostHog is a third-party processor: events, session replay, and remote
  // config all go to its ingest host. Without this entry connect-src blocks
  // every analytics call.
  const posthogOrigin = originOf(posthogHost)
  const posthogSources = posthogOrigin ? ` ${posthogOrigin}` : ""

  return [
    "default-src 'self'",
    // strict-dynamic lets the nonced Next runtime load its own chunks
    // (including the lazily imported posthog-js bundle) without listing
    // every asset host. 'self' remains for browsers that predate
    // strict-dynamic, where it still gates same-origin scripts.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Inline styles stay: React style props, the font <style> in the root
    // layout, and chart theme blocks all require them. Style injection is
    // not a script-execution vector.
    "style-src 'self' 'unsafe-inline'",
    // Avatars and listing art arrive as absolute URLs on the API origin.
    `img-src 'self' data: blob:${apiSources}${posthogSources}`,
    "font-src 'self' data:",
    `connect-src 'self'${apiSources}${posthogSources}`,
    // Stream grants return presigned URLs on a host the backend controls,
    // which is not enumerable at build time, so media stays open to https.
    `media-src 'self' blob: https:${apiSources}`,
    // Google Docs embeds on the consent, privacy, and terms pages.
    "frame-src https://docs.google.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ")
}
