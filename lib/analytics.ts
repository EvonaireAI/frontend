// Product analytics (PostHog). Initialized once from
// app/instrumentation-client.ts. Every helper no-ops when
// NEXT_PUBLIC_POSTHOG_KEY is unset, so this ships before the project key
// exists in Vercel.
//
// Privacy posture for a wellness app: autocapture is off (it would send
// clicked-element text, which can be user-written content), all inputs are
// masked, and session replay masks every text node via maskTextFn plus
// human-readable attributes via maskAttributeFn: replays show layout and
// interaction, never content. Person profiles exist only for identified
// users and carry no email, and identity lives in localStorage, not
// cookies. FunnelEvent stays the marketing beacon; this is product
// analytics.

import type { CaptureResult, PostHog } from "posthog-js"

// Credential-bearing URLs must never reach the analytics processor.
// Activation, password-reset, and payment-return links carry tokens or
// session ids in the query string, and /verify/<claim_token> carries its
// token in the path. Pageviews would forward all of them verbatim, so
// before_send strips query and hash from every URL property and masks the
// verify segment. $pathname gets the same path mask since it has no query
// string to strip.
const VERIFY_PATH = /^\/verify\/[^/]+/

export function sanitizeAnalyticsPath(pathname: string): string {
  return pathname.replace(VERIFY_PATH, "/verify/[token]")
}

export function sanitizeAnalyticsUrl(href: string): string {
  try {
    const url = new URL(href)
    url.search = ""
    url.hash = ""
    url.pathname = sanitizeAnalyticsPath(url.pathname)
    return url.toString()
  } catch {
    return href
  }
}

let clientPromise: Promise<PostHog | null> | null = null
// The account this browser is currently identified as, so syncAnalyticsUser
// can tell a real logout apart from an anonymous page load.
let identifiedUserId: string | null = null

// Exception autocapture forwards error messages and stack frames, and this
// codebase's error paths can embed user-supplied values. Scrub the shapes
// that are unambiguously sensitive: email addresses and long token-like
// strings (JWTs, claim tokens, session ids). Type and stack frames stay so
// the event keeps its debugging value.
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const TOKEN_RE = /\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
// Single-segment secrets that are not JWT-shaped: Stripe session ids,
// signed-token signature segments, API keys. The 40-char floor keeps
// UUIDs (36) readable for debugging.
const LONG_TOKEN_RE = /\b[A-Za-z0-9_-]{40,}\b/g
// Error strings can embed the same credential-bearing URLs the pageview
// sanitizer strips: absolute URLs lose query and hash, and the /verify/
// claim-token segment is masked whether the URL is absolute or relative.
const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>)\]]+/g
const VERIFY_SEGMENT_RE = /\/verify\/[^/\s"'?#]+/g

export function scrubExceptionText(text: string): string {
  return text
    .replace(EMAIL_RE, "[email]")
    .replace(TOKEN_RE, "[token]")
    .replace(LONG_TOKEN_RE, "[token]")
    .replace(URL_IN_TEXT_RE, (href) => sanitizeAnalyticsUrl(href))
    .replace(VERIFY_SEGMENT_RE, "/verify/[token]")
}

function scrubExceptionEvent(event: CaptureResult | null): void {
  const list = event?.properties?.$exception_list
  if (!Array.isArray(list)) return
  for (const entry of list) {
    if (entry && typeof entry === "object" && typeof entry.value === "string") {
      entry.value = scrubExceptionText(entry.value)
    }
  }
}

export function isAnalyticsEnabled(): boolean {
  return typeof window !== "undefined" && Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY)
}

export function initAnalytics(): Promise<void> {
  if (!isAnalyticsEnabled()) return Promise.resolve()
  if (clientPromise) return clientPromise.then(() => undefined)
  clientPromise = (async () => {
    const { default: posthog } = await import("posthog-js")
    posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY as string, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
      // Manual events only. Autocapture's element text can carry user-written
      // content (reflections, feedback), which must never leave as a property.
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: true,
      capture_exceptions: true,
      person_profiles: "identified_only",
      persistence: "localStorage",
      session_recording: {
        maskAllInputs: true,
        maskTextFn: () => "***",
        // maskTextFn covers text nodes but not attributes, and this app puts
        // user-authored strings into aria-label/title/alt (journal entries,
        // reflection titles). Mask the attributes that can carry prose.
        maskAttributeFn: (name, value) =>
          ["aria-label", "aria-description", "aria-valuetext", "title", "alt", "placeholder"].includes(
            name.toLowerCase(),
          )
            ? "***"
            : value,
      },
      before_send: (event) => {
        if (event?.event === "$exception") scrubExceptionEvent(event)
        const props = event?.properties
        if (!props) return event
        for (const key of [
          "$current_url",
          "$referrer",
          "$initial_current_url",
          "$initial_referrer",
        ] as const) {
          const value = props[key]
          if (typeof value === "string") props[key] = sanitizeAnalyticsUrl(value)
        }
        if (typeof props.$pathname === "string") {
          props.$pathname = sanitizeAnalyticsPath(props.$pathname)
        }
        return event
      },
    })
    return posthog
  })().catch(() => null)
  return clientPromise.then(() => undefined)
}

// The SDK loads lazily, so helpers chain off the init promise rather than a
// resolved client: an event fired during the import window is not dropped.
function withClient(fn: (ph: PostHog) => void): void {
  if (!clientPromise) return
  void clientPromise.then((ph) => {
    if (!ph) return
    try {
      fn(ph)
    } catch {
      // Analytics must never break the page.
    }
  })
}

export function trackAnalyticsEvent(
  name: string,
  properties?: Record<string, string | number | boolean | null | undefined>,
): void {
  withClient((ph) => ph.capture(name, properties))
}

export function identifyAnalyticsUser(
  userId: string | number,
  properties?: Record<string, string | number | boolean | null | undefined>,
): void {
  withClient((ph) => ph.identify(String(userId), properties))
}

export function resetAnalytics(): void {
  withClient((ph) => ph.reset())
}

export interface AnalyticsUser {
  id?: number
  email?: string
  role?: string
  subscription_plan?: string
  subscription_status?: string
}

// Called whenever the auth context's user changes. Identifies the account
// once per id, and resets the distinct id only on a real identified→
// anonymous transition (logout): resetting on every anonymous page load
// would fragment anonymous session stats.
export function syncAnalyticsUser(user: AnalyticsUser | null): void {
  if (user?.id != null) {
    const id = String(user.id)
    if (identifiedUserId === id) return
    identifiedUserId = id
    identifyAnalyticsUser(id, {
      role: user.role,
      subscription_plan: user.subscription_plan,
      subscription_status: user.subscription_status,
    })
    return
  }
  if (identifiedUserId !== null) {
    identifiedUserId = null
    resetAnalytics()
  }
}
