import { tr } from "./i18n/index.ts"
import { sessionUid } from "./auth-storage.ts"
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "/api"

// Access tokens expire mid-session. Refresh once and retry on 401 so a
// continuous session keeps working instead of failing every request until
// reload. Concurrent 401s share the in-flight refresh — a second refresh
// with a just-rotated (now blacklisted) token would clear the session
// outright. The session lives in httpOnly cookies; credentials:"include"
// is what attaches it, and any Authorization header a caller still passes
// is dropped so a stale bearer token cannot shadow the cookie session.
let refreshInFlight: Promise<unknown> | null = null

function refreshAccessToken(): Promise<unknown> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const response = await fetch(`${API_BASE_URL}/auth/refresh/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        credentials: "include",
      })
      if (!response.ok) throw new Error(tr("Token refresh failed"))
      await response.json()
    })().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

function authedInit(init: RequestInit): RequestInit {
  const headers = new Headers(init.headers)
  headers.delete("Authorization")
  return { ...init, headers, credentials: "include" }
}

/**
 * fetch that attaches the cookie session and retries once on 401 after a
 * deduplicated refresh. A delayed 401 can arrive after the account changed:
 * refreshing then would renew whichever account is current, and the retry
 * would carry this request — made for the original account — under the new
 * one's session. The session_uid marker identifies the account; an
 * unchanged marker is trivially the same session. No marker means the
 * request was anonymous and there is nothing to refresh.
 */
export async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const sentAccount = sessionUid()
  const first = authedInit(init)
  const response = await fetch(url, first)
  if (response.status !== 401 || !sentAccount) return response
  if (sessionUid() !== sentAccount) return response
  try {
    await refreshAccessToken()
  } catch {
    return response
  }
  // The refresh could also have resolved across an account switch; the
  // retry rides whatever session is current, so check it still belongs to
  // the sender.
  if (sessionUid() !== sentAccount) return response
  return fetch(url, first)
}
