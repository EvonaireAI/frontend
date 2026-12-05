import { readFileSync } from "node:fs"

// Next does not transpile node_modules by default. Radix, react-day-picker,
// input-otp and their transitive dependencies ship optional chaining, which
// Chrome 69 (Android 8.0) cannot parse. Every locked package except the React
// runtime is transpiled to the browserslist targets in package.json.
const NODE_MODULES = "node_modules/"
const lock = JSON.parse(readFileSync(new URL("./package-lock.json", import.meta.url), "utf8"))
const transpilePackages = [
  ...new Set(
    Object.keys(lock.packages)
      .filter((key) => key.includes(NODE_MODULES))
      .map((key) => key.slice(key.lastIndexOf(NODE_MODULES) + NODE_MODULES.length)),
  ),
].filter((name) => !["next", "react", "react-dom"].includes(name))

/** @type {import('next').NextConfig} */

// The creator recorder at /creator/upload is the only surface that calls
// getUserMedia. Every other path keeps the mic disabled; the upload path
// allows it for same-origin frames only.
const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=()"
const RECORDER_PERMISSIONS_POLICY = "camera=(), microphone=(self), geolocation=()"

const securityHeaders = (permissionsPolicy) => [
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: permissionsPolicy,
  },
  // Content-Security-Policy is set per-request in middleware.ts so
  // script-src can carry a nonce; a static header here cannot.
]

const nextConfig = {
  transpilePackages,
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/creator/upload",
        headers: securityHeaders(RECORDER_PERMISSIONS_POLICY),
      },
      {
        // Excluding the upload path here keeps every path on exactly one
        // Permissions-Policy value, instead of depending on how duplicate
        // header keys merge across matching source entries. The lookahead is
        // anchored so a future /creator/upload/<sub> route falls back to the
        // restrictive policy rather than to no headers at all.
        source: "/((?!creator/upload$).*)",
        headers: securityHeaders(PERMISSIONS_POLICY),
      },
    ]
  },
}

export default nextConfig
