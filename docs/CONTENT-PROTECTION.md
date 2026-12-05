# What we do and cannot do about content protection

Session 12. Companion to the backend's `docs/API_CONTRACTS.md` §
"Session 12 — Content Protection". <!-- deslop-disable-line em-dash -->

This document exists so the answer to "can you stop people screenshotting or
recording our audio?" is written down as **no**. Everyone who needs that
answer deserves to find it here before discovering it the hard way.

The product ships **deterrence and traceability**. Short-lived URLs bind to one
live session. A visible watermark follows a recording wherever it goes.
Deterrents make casual copying awkward. A behavioural detector feeds a
human-reviewed enforcement ladder on the server.

---

## The platform matrix

✅ implemented and effective · ⚠️ partial, with a caveat · ❌ not possible

| | Web (desktop) | iOS Safari / PWA | Android Chrome / PWA | Future native app |
| --- | --- | --- | --- | --- |
| **Screenshot blocking** | ❌ No web API exists | ❌ No web API exists | ❌ No web API exists, even in a PWA | ✅ `FLAG_SECURE` on Android and a secure overlay on `UIScreen.isCaptured` on iOS |
| **Recording detection** | ❌ No reliable signal | ⚠️ `screen.isCaptured` where the engine exposes it. Absent on most builds. | ❌ No signal exposed to the page | ✅ `UIScreen.isCaptured` / `MediaProjection` callbacks, reported as a first-class event |
| **Download blocking** | ⚠️ `controlsList="nodownload"` and a suppressed context menu. Devtools and the network tab still see the URL. | ⚠️ Same, plus long-press callout suppressed | ⚠️ Same. Some Android browsers still expose a download affordance. | ⚠️ Better. A rooted or jailbroken device can always reach the buffer. |
| **Watermark** | ⚠️ Drifting overlay · pseudonym · session · UTC clock · refreshes every 15s. The pseudonym is client-derivable and can be forged. See below. | ⚠️ Same | ⚠️ Same | ⚠️ Same, and it survives into the native capture path |
| **DRM** | ❌ Not implemented. EME/Widevine is a video path. There is no usable DRM story for bare `<audio>`. | ❌ Not implemented (FairPlay would need HLS + a licence server) | ❌ Not implemented | ⚠️ Possible with Widevine/FairPlay once content is packaged as encrypted HLS/DASH |

### Reading the ❌ column

- **Screenshots.** There is no browser equivalent of `FLAG_SECURE`. No
  page-side trick prevents an OS-level screen capture. Any product claiming
  otherwise on the web is wrong. We do not have this, and we do not imply we do
  in any UI copy.
- **Recording detection.** Chrome and Safari expose no "am I being recorded?"
  signal to a page. People reach for heuristics like frame-rate drops.
  `getDisplayMedia` presence is another. All of them detect ordinary behaviour
  far more often than capture. We deliberately report **nothing**. A fabricated signal would be
  worse, since a false "recording detected" looks like protection while
  flagging innocent people.
- **A phone pointed at a speaker** defeats every measure on this page on every
  platform, indefinitely. Watermarking is the answer to that scenario.

---

## What is implemented, and where

| Concern | Where | Notes |
| --- | --- | --- |
| Capability report | [lib/screen-protection.ts](../lib/screen-protection.ts) | `getScreenProtectionCapabilities()` → `{platform, canBlockScreenshots, canDetectRecording, isStandalonePWA}`. Both booleans are `false` on every web platform today. |
| Native seam | [lib/screen-protection.ts](../lib/screen-protection.ts) | `applySecureScreen()` is a documented no-op on the web. A Capacitor/RN host sets `window.__evonaireSecureScreen` and it upgrades with no player change. |
| Surface deterrents | [lib/screen-protection.ts](../lib/screen-protection.ts) | `protectSurface()` removes the context menu and drag-off affordance. It blocks selection and the iOS long-press callout. |
| Media hardening | [lib/screen-protection.ts](../lib/screen-protection.ts) | `hardenMediaElement()` sets `controlsList="nodownload"` on the element and disables picture-in-picture & remote playback. |
| URL kept out of React | [lib/screen-protection.ts](../lib/screen-protection.ts) | `assignStreamSource()` sets `.src` as a property. The URL stays out of the React tree and out of the server-rendered HTML, though the live element still carries it and devtools can read it. See "Deliberate decisions" below. It is never written to `localStorage` or history and never logged. |
| Obscure on hide/blur | [app/member/ritual/[id]/page.tsx](<../app/member/ritual/[id]/page.tsx>) | Artwork blurs and audio pauses when the tab is hidden or the window loses focus. Playback resumes cleanly on return. |
| Watermark | [components/player/dynamic-watermark.tsx](../components/player/dynamic-watermark.tsx) | Four tiles at ~0.25 opacity that drift and refresh every 15s. A `MutationObserver` plus a 2s integrity pass restores them if detached or restyled. `aria-hidden` and `pointer-events: none` are set. It is never focusable and honours `prefers-reduced-motion`. |
| Watermark identity | [lib/watermark.ts](../lib/watermark.ts) | 8-char pseudonym + short session id + live UTC clock. **Never** the email or raw user id. The mark is visible to anyone looking at the screen. |
| Session-bound streaming | [lib/playback-metering.ts](../lib/playback-metering.ts) | `POST /analytics/playback/stream-token/`. Rotates on transport events and before expiry. One request in flight, and every event echoes `stream_token`. |
| Enforcement UX | [components/player/playback-notice.tsx](../components/player/playback-notice.tsx) | Warning toast once per session. Calm locked and restricted cards. "Playback moved to your other device" with "Play here instead". |
| Review-queue protection | [components/player/protected-audio-preview.tsx](../components/player/protected-audio-preview.tsx) | The moderation preview is watermarked and hardened too. |

---

## Deliberate decisions for reviewers

**The watermark pseudonym is derived in the browser.** The Session 12 backend
contract does not yet expose a server-side HMAC pseudonym, so
`derivePseudonym()` computes SHA-256 over the user id with a fixed domain
prefix. It is opaque on screen and stable per user & the platform can
recompute the mapping, though anyone with the client bundle and a guess at the
user id could too. When the backend adds a pseudonym keyed on
`ANALYTICS_HASH_SALT`, pass it as `serverPseudonym` and the local derivation is
skipped. That is the preferred source.

**A pseudonym alone does not identify a leaker.** The derivation is
deterministic and public, so anyone holding the bundle can compute any user's
pseudonym and paint it onto a recording. What an outsider cannot mint is the
session label, which is the leaker's own playback session id. A forged mark
contradicts itself when the backend checks the pseudonym's owner against the
session's owner. Attribution therefore rests on that pair. A client-built
overlay deters casual copying. It carries no evidentiary weight on its own.

**The stream URL cannot be hidden from the DOM.** The brief asked for the URL
to be kept out of the markup by assigning `src` in JS. That is what we do.
Since `src` is a reflected IDL attribute, the live element carries the URL
either way and devtools reads it in one click. The property assignment keeps
the URL out of React props and out of the server-rendered HTML. Client-side
dumps of every kind stay clean as well. Hiding it outright would mean
buffering the whole file into a blob URL (losing range requests and streaming
on mobile) or driving an MSE `SourceBuffer`. Neither is worth it. The URL
expires in 180 seconds and is bound to one live session. That is the protection.

**Rotating a token does not reassign `src`.** The contract requires a fresh
token on every transport event. Reassigning the element's source mid-listen
would reload the media and throw away the listener's position, so the new URL
is held in memory and assigned only on initial load or on reconnect. The
contract obligation (previous token invalidated, request shape recorded) is met
either way. The audio already streaming continues from the old grant until it
ends. The backend documents the same limitation. S3 validates its own
signature and cannot ask whether our session is still blessed. Putting the
origin behind CloudFront with a signed-cookie edge check closes both halves at
once.

**Auto-pauses are not transport events.** Pausing because the tab was hidden
does *not* emit `PAUSE`/`RESUME` or rotate the token. Alt-tabbing is not
listener behaviour, and feeding it to the detector would let ordinary
multitasking trip `rapid_transport` <!-- deslop-disable-next-line magic-number -->
(>25 transport events in 10 minutes) and warn someone who did nothing wrong.

**Client capture reports are signals.** Where a platform exposes capture state
we send `CAPTURE_SUSPECTED`. The backend weights it at **zero** by design, so
it can never cost anyone access on its own. It is context for a reviewing
Guardian. Where no signal exists we send nothing.

**Nothing here is a security boundary against a determined attacker.** Every
client-side measure is removable by someone with devtools. They raise the effort
of casual copying and they make what does leak traceable. Real prevention lives
in the next two items.

---

## What a native wrapper or DRM would add

| Step | Adds | Cost |
| --- | --- | --- |
| **Capacitor / React Native shell** implementing `window.__evonaireSecureScreen` | Genuine screenshot blocking (`FLAG_SECURE` on Android, secure overlay on iOS) and real capture detection via `UIScreen.isCaptured` / `MediaProjection`. No player code changes are needed since the seam already exists. | App-store distribution and a native build pipeline. A bridge also needs maintaining. |
| **CloudFront + signed cookies** in front of the media origin | Session binding enforced at fetch time as well as at issuance. A leaked URL stops working the moment the session is superseded or flagged. | Backend/infra work. Named as the natural next step in the backend contract. |
| **Encrypted HLS/DASH + EME** (Widevine / FairPlay) | Content encrypted at rest and in transit to the decoder. Casual stream-ripping stops working. | Cost is packaging work and a licence server. Per-platform testing is also needed. An analogue recording still defeats it. |

None of these stop a phone pointed at a speaker. The watermark is the only
measure that survives that, which is why it is the piece we invested in first.
