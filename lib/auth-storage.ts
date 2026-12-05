// Session marker keys in localStorage. The JWT itself lives in httpOnly
// cookies the page cannot read; `session_uid` is a non-credential hint that
// records which account the session belongs to so isAuthenticated() and the
// cross-tab storage listener have something synchronous to check.
export const SESSION_UID_KEY = "session_uid"
export const LEGACY_ACCESS_KEY = "access_token"
export const LEGACY_REFRESH_KEY = "refresh_token"

export function sessionUid(): string | null {
  if (typeof localStorage === "undefined") return null
  return localStorage.getItem(SESSION_UID_KEY)
}

// AuthProvider watches storage events for these keys: a write in another
// tab means the identity this tab displays no longer owns the session and
// must be reloaded. The legacy token keys stay listed so a mid-migration
// write still triggers the reset.
export function isAuthStorageKey(key: string | null): boolean {
  // localStorage.clear() reports a null key; the session is gone either way.
  return (
    key === null ||
    key === SESSION_UID_KEY ||
    key === LEGACY_ACCESS_KEY ||
    key === LEGACY_REFRESH_KEY
  )
}
