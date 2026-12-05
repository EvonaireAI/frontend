# Session 13 (frontend): provenance and license API notes

What the UI assumed where `docs/API_CONTRACTS.md` (Session 13) left room, and
what would break if the assumption is wrong. Ordered by risk, worst first.

---

## 1. `events[]` may not chain contiguously in a per-ritual view

**The risk this session should worry about most.**

The contract describes **one global chain**. `prev_hash` carries a UNIQUE
constraint, and concurrent appends race for the same tail. But
`GET /api/claimchain/content/{ritual_id}/` returns only the events *about that
ritual*. If the global chain interleaves events from other creators, and with a
single chain it must, then event N's `prev_hash` in this filtered list will not
equal event N-1's `payload_hash`, because an unrelated event sits between them.

The contract nonetheless states the response is self-verifying: *"walk `events`
in order and confirm each event's `prev_hash` equals the previous event's
`payload_hash`."* Both cannot be true unless the backend serves per-subject
chains, or filters while preserving links some other way.

**What the UI does.** It implements the check as specified. On a mismatch it
names the two event ids and tells the user to contact a Steward. It also adds one
muted line noting that this view lists only events about this ritual, so an
intervening unrelated event would look the same from here.

**If the chain is global, this needs a backend answer before launch.** Every
creator with more than one event would be told their record failed verification
and to contact a Steward. That is a support-load and trust problem.
Calling it cosmetic would undersell it. Possible fixes include a per-subject
`prev_subject_hash` or returning the intervening links. `/content/{id}/` could
also state the verification result itself.

## 2. Event ordering in `events[]` is unspecified

`fingerprints` is documented as newest first. `events` says nothing. Since the
timeline reads oldest first and the chain walk depends on order, the UI sorts by
`created_at` then `id` ascending before doing anything. The chain is append-only,
so creation order is chain order, an inference the doc leaves implicit.
Worth stating explicitly in the doc either way.

## 3. Empty states are the common case and are under-specified

Content is fingerprinted at **approval**, and older rituals need
`backfill_fingerprints`. Until that has run in production, most creators will hit
empty responses. The contract shows only populated payloads. The UI treats the
following as ordinary responses.

- `GET /api/claimchain/content/` → `{count: 0, results: []}`. The index says
  *"Nothing recorded yet. Rituals are added to your provenance record when
  they're approved."*
- `GET /api/claimchain/content/{id}/` with `fingerprints: []` is assumed possible
  (an approved ritual whose stored object was unreadable, which §8 says the
  backfill reports and skips). The detail page renders the same sentence in place
  of an empty block. **Unconfirmed:** does this endpoint 404 in that case?
- `licenses: []` and `events: []` are treated as ordinary.
- An empty `events[]` fails verification outright. It reports "nothing to
  verify, this is not a pass" in place of a green tick over zero events.

## 4. No `GET /api/claimchain/licenses/{id}/`

The revoke flow re-reads one license after a `400` "already revoked" so the row
refreshes in place of a raw error. With no detail endpoint, the UI
calls `GET /api/claimchain/licenses/?ritual={id}` and picks the row out. Works,
but fetches up to 200 records to update one. A detail route would be cheaper.

## 5. `revoked_by` shape is never shown populated

Every example prints `"revoked_by": null`. The UI accepts `revoked_by` as an
object (`{id, email}`) or a bare id. A plain string works too. It renders `email`
→ `account #id` → the raw string in that order. Worth pinning down. If it
serialises as a bare id, the creator sees "by account #5", which is not useful.

## 6. Matching held licenses to purchases

`GET /api/commons/purchases/` returns entitlements with `id: 55`.
`LicenseRecord.entitlement` is `315` in the example. The library screen assumes
`LicenseRecord.entitlement === Purchase.id` (a Commons purchase *is* an
entitlement), and falls back to matching on `listing` id. If those id spaces are
not the same, the fallback silently attaches the wrong license to a purchase.
Worth confirming, since the failure is silent.

Entitlements predating the ledger have no license record at all, so the
library shows nothing extra for them and no error appears.

## 7. Pagination on `/claimchain/content/` and `/claimchain/licenses/`

Both are documented as paginated (limit/offset, default 50, max 200). The UI
<!-- deslop-disable-next-line magic-number -->
requests `limit=200` and does not page further. A creator with more than 200
fingerprints or a ritual with more than 200 licenses would silently see a
truncated record. That is acceptable now and wrong eventually. The pager is
deferred until the case can occur.

## 8. `verify_url` is an absolute API-host URL

The example is `https://api.evonaire.com/api/verify/u7Kx…/`, i.e. the URL targets
the API host, while the front end's page lives at `/verify/{claim_token}`. The UI
links and copies `verify_url` verbatim. It is the field a creator sends to a
platform, and rewriting it client-side would mean shipping two different
"official" URLs for the same license.

**This needs a product decision.** If `verify_url` resolves to raw JSON, a lawyer
following that link gets a JSON blob in place of the certificate page. Either the
backend should emit the front-end URL, or `/api/verify/{token}/` should
content-negotiate and redirect browsers to `/verify/{token}`.

## 9. Anchoring copy is runtime-driven, as instructed

No copy is hardcoded to today's `enabled: false`. `anchorStatusLabel()` branches
<!-- deslop-disable-next-line not-x-y -->
on `anchoring.enabled`, so `pending` reads "Sealed, not yet published
externally" now and "Sealed, awaiting publication" the day anchoring is turned
on, with no redeploy. `anchoring.note` is rendered verbatim in plain type.

A null `anchor_status` (event not yet batched) renders "Not yet sealed" with the
note that batches seal every few minutes. That state is transient, unlike
`pending`.

## 10. What the public verification page deliberately does not do

- Fetched **client-side with no `Authorization` header**, so the response cannot
  vary by who is looking, even for a signed-in visitor.
- `AppShell` skips the auth providers and navigation on `/verify/*`. The consent
  guard and footer are skipped too, so `AuthProvider` never mounts and never
  calls `/api/me/`. In the browser the only request the page makes is
  `/api/verify/{token}/`.
- The `<title>` is static with no token. `robots` is `noindex` and `og:image` is
  absent. Analytics do not run.
- No lookup happens for listing or creator records, and ritual records are not
  fetched. `creator_ref` and `holder_ref` stay unresolved.
- `404` renders "No license matches this link." with no speculation and no
  sign-up prompt.
