import { PLAN_MARKETING_NAMES } from "./plans"
import { throwIfEntitlementDenied } from "./entitlements"
import { authedFetch } from "./authed-fetch"
import { clearDeviceId } from "./device-identity"
import { toApiError } from "./api-errors"
import { unwrapList } from "./moderation"
import {
  LEGACY_ACCESS_KEY,
  LEGACY_REFRESH_KEY,
  SESSION_UID_KEY,
  sessionUid,
} from "./auth-storage"
import { tr } from "./i18n/index.ts"

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "/api"

export type SubscriptionPlan = "Wanderer" | "Scholar" | "Steward" | "evoluxe"
export type SubscriptionStatus = "active" | "trialing" | "past_due" | "canceled" | "incomplete"

export const PAID_PLANS: SubscriptionPlan[] = ["Wanderer", "Scholar", "Steward", "evoluxe"]

export const PLAN_DISPLAY_NAMES: Record<SubscriptionPlan, string> = {
  Wanderer: "Wanderer",
  Scholar: "Scholar",
  Steward: "Steward",
  evoluxe: "evoluxe",
}

export function getSubscriptionAccess(plan?: SubscriptionPlan | "free", status?: SubscriptionStatus) {
  const isPaidActive =
    !!plan &&
    plan !== "free" &&
    PAID_PLANS.includes(plan) &&
    (status === "active" || status === "trialing")
  const isPastDue = !!plan && plan !== "free" && PAID_PLANS.includes(plan) && status === "past_due"
  const isFree = !isPaidActive
  return { isPaidActive, isPastDue, isFree }
}

export interface User {
  id?: number
  email: string
  first_name: string
  last_name: string
  // `superadmin` is a real role on the account, not just the Django superuser
  // flag — the backend admits it everywhere `admin` is admitted.
  role: "member" | "creator" | "moderator" | "admin" | "superadmin"
  profile_picture?: string
  date_joined: string
  consent_privacy_policy?: boolean
  consent_terms_of_service?: boolean
  consent_accepted_at?: string | null
  consents_accepted?: boolean
  subscription_plan?: SubscriptionPlan
  subscription_status?: SubscriptionStatus
}

export interface LoginResponse {
  refresh: string
  access: string
  role: string
  consent_privacy_policy?: boolean
  consent_terms_of_service?: boolean
  consents_accepted?: boolean
  subscription_plan?: SubscriptionPlan
  subscription_status?: SubscriptionStatus
}

export interface RoleRequest {
  id: number
  user: User
  requested_role: "creator" | "moderator"
  reason: string
  status: "pending" | "approved" | "rejected"
  created_at: string
}

// Added ritual-related interfaces
export interface Ritual {
  id: number
  title: string
  description: string
  care_level: "level1" | "level2" | "level3"
  tags: Array<{ id: number; name: string }>
  cultural_declaration: string
  status: "draft" | "submitted" | "approved" | "pending_review"
  audio_file?: string
  duration_seconds?: number | null
  created_at: string
  updated_at: string
  creator: User
  // Entitlement fields on /rituals/public/ — locked is computed server-side
  // from the caller's plan (anonymous callers get free-plan locks)
  locked?: boolean
  required_plan?: string | null
}

export interface RitualUpload {
  title: string
  description: string
  care_level: "level1" | "level2" | "level3"
  tags: string[]
  cultural_declaration: string
  audio_file: File
}

export interface RitualAnalytics {
  total_plays: number
  total_completions: number
  total_blessings: number
}

export interface RitualFeedback {
  id: number
  ritual: number
  content: string
  is_anonymous: boolean
  created_at: string
  user?: User
}

export interface PlaySession {
  id: number
  ritual: number
  started_at: string
  current_position: number
  completed: boolean
}

export interface Blessing {
  id: number
  ritual: number
  user: number
  created_at: string
}

export interface FeedbackSubmission {
  ritual: number
  feedback_text: string
  is_anonymous: boolean
}

export interface CreatorDashboardMetrics {
  total_plays: number
  total_completions: number
  completion_rate: number
  total_blessings: number
}

export interface CreatorFeedbackItem {
  id: number
  ritual: {
    id: number
    title: string
  }
  user: User | null
  feedback_text: string
  is_anonymous: boolean
  created_at: string
}

export interface PendingRitual {
  id: number
  title: string
  description: string
  creator: number
  creator_email: string
  audio_file: string
  duration_seconds: number
  language: string
  is_ai_generated: boolean
  care_level: "level1" | "level2" | "level3"
  cultural_declaration: string
  status: "submitted" | "pending_review"
  licensing: { type: string }
  tags: Array<{ id: number; name: string }>
  created_at: string
  updated_at: string
}

// The care-case types and every case read/transition live in lib/moderation.ts
// (the Guardian data layer). Re-exported here so existing importers keep
// working.
export type { ModerationCase, CareFeedItem } from "./moderation"

export interface ReviewResponse {
  id: number
  ritual: number
  reviewer: number
  reviewer_email: string
  status_before: string
  status_after: string
  note: string
  created_at: string
}

class AuthService {
  // The session lives in httpOnly cookies; authedFetch attaches it via
  // credentials:"include". This stays so existing call sites keep compiling
  // — it deliberately returns no headers.
  getAuthHeaders(): Record<string, string> {
    return {}
  }

  // The account id claim in a SimpleJWT access token. Used once at login
  // to seed the session_uid marker before the profile fetch confirms it.
  private jwtUserId(token: string): string | null {
    const segment = token.split(".")[1]
    if (!segment) return null
    try {
      const payload = JSON.parse(atob(segment.replace(/-/g, "+").replace(/_/g, "/")))
      const id = payload?.user_id ?? payload?.sub
      return id == null ? null : String(id)
    } catch {
      return null
    }
  }

  async register(data: {
    first_name: string
    last_name: string
    email: string
    password: string
    role?: "creator" | "moderator"
    reason?: string
  }) {
    const response = await fetch(`${API_BASE_URL}/auth/register/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })

    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw toApiError(error, tr("Registration failed"), response.status)
    }

    return response.json()
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    const response = await fetch(`${API_BASE_URL}/auth/login/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      credentials: "include",
    })

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Login failed"))
    }

    const data = await response.json()
    // The tokens stay in the httpOnly cookies the server just set; only the
    // non-credential account marker is kept for synchronous auth checks.
    const uid = this.jwtUserId(data.access)
    if (uid) localStorage.setItem(SESSION_UID_KEY, uid)
    if (typeof document !== "undefined") {
      document.cookie = `session=1; path=/; SameSite=Lax`
    }
    return data
  }

  async activate(code: string) {
    const response = await fetch(`${API_BASE_URL}/auth/activate/${encodeURIComponent(code)}/`)

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Activation failed"))
    }

    return response.json()
  }

  async resendActivation(email: string) {
    const response = await fetch(`${API_BASE_URL}/auth/resend-activation/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    })

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error(tr("Too many attempts. Please wait before requesting another link."))
      }
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Failed to resend activation"))
    }

    return response.json()
  }

  async refreshToken() {
    // The refresh token rides the path-scoped httpOnly cookie; the body is
    // empty on purpose so cookie rotation is the only path exercised.
    const response = await fetch(`${API_BASE_URL}/auth/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      credentials: "include",
    })

    if (!response.ok) {
      this.logout()
      throw new Error(tr("Token refresh failed"))
    }

    return response.json()
  }

  async getProfile(): Promise<User> {
    const response = await authedFetch(`${API_BASE_URL}/me/`)

    if (response.status === 401) {
      this.logout()
      throw new Error(tr("Authentication required"))
    }
    if (!response.ok) {
      throw new Error(tr("Failed to fetch profile"))
    }

    const user: User = await response.json()
    localStorage.setItem(SESSION_UID_KEY, String(user.id ?? user.email))
    return user
  }

  async updateProfile(data: FormData): Promise<User> {
    const response = await authedFetch(`${API_BASE_URL}/me/`, {
      method: "PATCH",
      headers: this.getAuthHeaders(),
      body: data,
    })

    if (!response.ok) {
      throw new Error(tr("Failed to update profile"))
    }

    return response.json()
  }

  async getRoleRequests(): Promise<RoleRequest[]> {
    const response = await authedFetch(`${API_BASE_URL}/admin/role-requests/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch role requests"))
    }

    return response.json()
  }

  async approveRoleRequest(id: number) {
    const response = await authedFetch(`${API_BASE_URL}/admin/role-requests/${encodeURIComponent(id)}/approve/`, {
      method: "POST",
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to approve role request"))
    }

    return response.json()
  }

  async rejectRoleRequest(id: number) {
    const response = await authedFetch(`${API_BASE_URL}/admin/role-requests/${encodeURIComponent(id)}/reject/`, {
      method: "POST",
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to reject role request"))
    }

    return response.json()
  }

  async uploadRitual(data: FormData): Promise<Ritual> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/`, {
      method: "POST",
      headers: this.getAuthHeaders(),
      body: data,
    })

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Failed to upload ritual"))
    }

    return response.json()
  }

  async getMyRituals(): Promise<Ritual[]> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/mine/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch rituals"))
    }

    return response.json()
  }

  async updateRitual(id: number, data: Partial<RitualUpload>): Promise<Ritual> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/${encodeURIComponent(id)}/`, {
      method: "PATCH",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to update ritual"))
    }

    return response.json()
  }

  async deleteRitual(id: number): Promise<void> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/${encodeURIComponent(id)}/`, {
      method: "DELETE",
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to delete ritual"))
    }
  }

  async getRitualAnalytics(id: number): Promise<RitualAnalytics> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/${encodeURIComponent(id)}/analytics/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch ritual analytics"))
    }

    return response.json()
  }

  async getRitualFeedback(id: number): Promise<RitualFeedback[]> {
    const response = await authedFetch(`${API_BASE_URL}/rituals/${encodeURIComponent(id)}/feedback/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch ritual feedback"))
    }

    return response.json()
  }

  async getAllRituals(search?: string, tags?: string[]): Promise<Ritual[]> {
    const params = new URLSearchParams()
    if (search) params.append("search", search)
    if (tags && tags.length > 0) params.append("tags", tags.join(","))

    // Send auth when available so locked/required_plan reflect the caller's plan.
    // The list endpoint is paginated server-side; follow `next` to preserve
    // the full-list behavior callers rely on.
    const rituals: Ritual[] = []
    let url: string | null = `${API_BASE_URL}/rituals/public/?${params.toString()}`
    for (let pages = 0; url && pages < 100; pages++) {
      const response = await authedFetch(url, {
        headers: this.getAuthHeaders(),
      })

      if (!response.ok) {
        throw new Error(tr("Failed to fetch rituals"))
      }

      const page = unwrapList<Ritual>(await response.json())
      rituals.push(...page.results)
      url = page.next
    }
    return rituals
  }

  async getPublicRituals(search?: string, tags?: string[]): Promise<Ritual[]> {
    return this.getAllRituals(search, tags)
  }

  getRitualStreamUrl(id: number): string {
    return `${API_BASE_URL}/rituals/${encodeURIComponent(id)}/stream/`
  }

  async blessRitual(ritualId: number): Promise<Blessing> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/blessings/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ritual: ritualId }),
    })

    if (!response.ok) {
      if (response.status === 400) {
        throw new Error(tr("You have already blessed this ritual"))
      }
      throw new Error(tr("Failed to bless ritual"))
    }

    return response.json()
  }

  async submitFeedback(feedback: FeedbackSubmission): Promise<void> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/feedback/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(feedback),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to submit feedback"))
    }
  }

  /**
   * @deprecated The ritual player now registers plays via
   * POST /analytics/playback/start/ (see lib/playback-metering.ts), which
   * also handles quota. Calling this for the same listen would create a
   * second play.
   */
  async startPlaySession(ritualId: number): Promise<PlaySession> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/plays/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ritual: ritualId }),
    })

    if (!response.ok) {
      // Structured 403s (quota_exceeded / care_level) open the upgrade modal
      await throwIfEntitlementDenied(response)
      throw new Error(tr("Failed to start play session"))
    }

    return response.json()
  }

  async updatePlayProgress(playId: number, currentTime: number): Promise<void> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/plays/${encodeURIComponent(playId)}/progress/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ timestamp: Math.floor(currentTime) }),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to update play progress"))
    }
  }

  async completePlaySession(playId: number): Promise<void> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/plays/${encodeURIComponent(playId)}/complete/`, {
      method: "POST",
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to complete play session"))
    }
  }

  async getCreatorDashboardMetrics(): Promise<CreatorDashboardMetrics> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/creator/dashboard/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch creator dashboard metrics"))
    }

    return response.json()
  }

  async getCreatorFeedback(): Promise<CreatorFeedbackItem[]> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/creator/feedback/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch creator feedback"))
    }

    return response.json()
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/forgot-password/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    })
    if (!response.ok) {
      throw new Error(tr("Unable to process request. Please try again."))
    }
    return response.json()
  }

  async resetPassword(
    token: string,
    newPassword: string,
    confirmPassword: string,
  ): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE_URL}/auth/reset-password/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, new_password: newPassword, confirm_password: confirmPassword }),
    })
    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(
        error?.detail ||
          (Array.isArray(error?.confirm_password) ? error.confirm_password[0] : undefined) ||
          tr("Failed to reset password"),
      )
    }
    return response.json()
  }

  // One-time migration for sessions created before the cookie cutover:
  // exchange the stored refresh token for cookies, then drop the legacy
  // keys. A definitive rejection clears them; a network failure leaves
  // them so a retry can still migrate.
  async migrateLegacySession(): Promise<void> {
    if (typeof window === "undefined") return
    const legacyRefresh = localStorage.getItem(LEGACY_REFRESH_KEY)
    if (!legacyRefresh || sessionUid()) return
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: legacyRefresh }),
        credentials: "include",
      })
      if (!response.ok) {
        localStorage.removeItem(LEGACY_ACCESS_KEY)
        localStorage.removeItem(LEGACY_REFRESH_KEY)
        return
      }
      const data = await response.json().catch(() => null)
      const uid = data?.access ? this.jwtUserId(data.access) : null
      if (uid) localStorage.setItem(SESSION_UID_KEY, uid)
      localStorage.removeItem(LEGACY_ACCESS_KEY)
      localStorage.removeItem(LEGACY_REFRESH_KEY)
    } catch {
      // Offline or API down — keep the legacy keys for the next attempt.
    }
  }

  logout() {
    // Server-side logout blacklists the refresh cookie and clears both
    // session cookies; fire-and-forget so sync callers (route guards,
    // unload handlers) are not blocked on the network.
    fetch(`${API_BASE_URL}/auth/logout/`, {
      method: "POST",
      credentials: "include",
      keepalive: true,
    }).catch(() => {})
    localStorage.removeItem(SESSION_UID_KEY)
    localStorage.removeItem(LEGACY_ACCESS_KEY)
    localStorage.removeItem(LEGACY_REFRESH_KEY)
    // The metering device id is scoped to one signed-in session, so accounts
    // that share a browser cannot be linked through it.
    clearDeviceId()
    if (typeof document !== "undefined") {
      document.cookie = `session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`
    }
  }

  isAuthenticated(): boolean {
    return sessionUid() !== null
  }

  // Consent API
  async acceptConsent(privacyPolicy: boolean, termsOfService: boolean): Promise<{
    message: string
    consents_accepted: boolean
    consent_accepted_at: string
  }> {
    const response = await authedFetch(`${API_BASE_URL}/auth/consent/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        privacy_policy: privacyPolicy,
        terms_of_service: termsOfService,
      }),
    })

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Failed to accept consent"))
    }

    return response.json()
  }

  // Report API
  async submitReport(data: {
    content_type: "ritual" | "sanctuary" | "user"
    content_id: number
    violation_type: "cultural_harm" | "safety_risk" | "misinformation" | "inappropriate_content" | "spam" | "other"
    description: string
  }): Promise<{ detail: string; case_id: number }> {
    const response = await authedFetch(`${API_BASE_URL}/moderations/report/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    })

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Failed to submit report"))
    }

    return response.json()
  }

  // Member Dashboard APIs
  async getMyPlayHistory(): Promise<Array<{
    id: number
    ritual: number
    ritual_title: string
    ritual_care_level: string
    started_at: string
    completed_at: string | null
    progress_seconds: number
    is_completed: boolean
  }>> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/me/plays/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch play history"))
    }

    return response.json()
  }

  async getMyBlessings(): Promise<Array<{
    id: number
    ritual: number
    ritual_title: string
    ritual_care_level: string
    created_at: string
  }>> {
    const response = await authedFetch(`${API_BASE_URL}/analytics/me/blessings/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch blessings"))
    }

    return response.json()
  }

  async getJoinedSanctuaries(): Promise<Array<{
    id: number
    sanctuary_id: number
    title: string
    description: string
    privacy: string
    sanctuary_status: string
    active_members_count: number
    status: string
    member_since: string
    requested_at: string
  }>> {
    const response = await authedFetch(`${API_BASE_URL}/sanctuaries/joined/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch joined sanctuaries"))
    }

    return response.json()
  }

  // Care cases — reads, the five workflow transitions and crisis escalation all
  // live in `moderationService` (lib/moderation.ts). The PATCH-based helpers
  // that used to live here are gone on purpose: writing `status` directly
  // leaves `assigned_at` / `resolved_by` / `archived_at` unstamped, so the case
  // never appears correctly in Care History or The Archive.

  async getPendingRituals(): Promise<PendingRitual[]> {
    const response = await authedFetch(`${API_BASE_URL}/moderations/rituals/pending/`, {
      headers: this.getAuthHeaders(),
    })

    if (!response.ok) {
      throw new Error(tr("Failed to fetch pending rituals"))
    }

    return response.json()
  }

  async reviewRitual(ritualId: number, action: "approve" | "reject", note?: string): Promise<ReviewResponse> {
    const response = await authedFetch(`${API_BASE_URL}/moderations/rituals/${encodeURIComponent(ritualId)}/review/`, {
      method: "POST",
      headers: {
        ...this.getAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, note }),
    })

    if (!response.ok) {
      const error = await readJson(response)
      throw new Error(error?.detail || tr("Failed to review ritual"))
    }

    return response.json()
  }
}

// Read an error body without assuming it is JSON — a proxy/WAF error page or
// an empty 502 must still produce the caller's fallback message, not a
// SyntaxError from response.json(). Same helper as lib/sanctuaries.ts.
async function readJson(response: Response): Promise<any> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

export const authService = new AuthService()
