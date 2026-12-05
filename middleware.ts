import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { buildContentSecurityPolicy } from "./lib/csp"

// NOTE (security): The session-cookie check below provides UX-level route
// gating only. The `session` cookie is a non-HttpOnly marker set
// client-side in lib/auth.ts and MUST NOT be treated as a security
// boundary: it can be forged by any script running in the page or via
// devtools. Real authorization is enforced by the backend on every API
// call via the JWT bearer token. Do not rely on this middleware to protect
// sensitive data; it only prevents an unauthenticated user from
// momentarily seeing a protected page shell before client-side auth
// checks redirect them.
const protectedRoutes = [
  "/admin",
  "/steward",
  "/creator",
  "/member",
  "/moderate",
  "/profile",
  "/dashboard",
  "/gateway-quiz",
]

export function middleware(request: NextRequest) {
  // Per-request nonce for the CSP. It goes on the request headers so the
  // Next.js renderer can stamp it onto framework scripts, on x-nonce so
  // server components can read it for their own inline elements, and in
  // the response CSP header itself.
  const nonce = btoa(crypto.randomUUID())
  const csp = buildContentSecurityPolicy({
    nonce,
    apiBase: process.env.NEXT_PUBLIC_API_BASE_URL,
    posthogHost: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    isDev: process.env.NODE_ENV === "development",
  })

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-nonce", nonce)
  requestHeaders.set("Content-Security-Policy", csp)

  const { pathname } = request.nextUrl
  const isProtected = protectedRoutes.some((route) =>
    pathname.startsWith(route)
  )

  const response = isProtected && !request.cookies.get("session")
    ? NextResponse.redirect(
        (() => {
          const loginUrl = new URL("/auth/login", request.url)
          loginUrl.searchParams.set("from", pathname)
          return loginUrl
        })(),
      )
    : NextResponse.next({ request: { headers: requestHeaders } })

  response.headers.set("Content-Security-Policy", csp)

  // Defense-in-depth: ensure protected pages are never cached by
  // shared/proxy caches, reducing risk of stale authenticated content
  // being served to a different user.
  if (isProtected) {
    response.headers.set("Cache-Control", "no-store, must-revalidate")
  }

  return response
}

export const config = {
  // The CSP is per-request, so middleware must run on every HTML route,
  // not just the protected prefixes. Only Next's build output is excluded;
  // public assets are few and an extra header on them is harmless.
  matcher: ["/((?!_next/).*)"],
}
