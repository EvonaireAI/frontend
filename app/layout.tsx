import type React from "react"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { Inter, Lexend, Playfair_Display } from "next/font/google"
import { GeistSans } from "geist/font/sans"
import { GeistMono } from "geist/font/mono"
import { AppShell } from "@/components/app-shell"
import "./globals.css"


const lexend = Lexend({
  subsets: ["latin"],
  variable: "--font-dyslexia-friendly",
  display: "swap",
})

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
})

const playfair = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-playfair",
  display: "swap",
})

export const metadata: Metadata = {
  title: "Evonaire - Sacred Rituals & Reflections",
  description: "A sanctuary for rituals and reflections, grounded in NeuroPrivacy and somatic protections",
  generator: "v0.app",
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // Reading headers() opts every route into dynamic rendering, which the
  // nonce-based CSP requires: a statically prerendered page cannot carry a
  // per-request nonce. middleware.ts sets x-nonce on each request.
  const nonce = (await headers()).get("x-nonce") ?? undefined

  const fontStyle = `
html {
  font-family: ${GeistSans.style.fontFamily};
  --font-sans: ${GeistSans.variable};
  --font-mono: ${GeistMono.variable};
}
  `

  return (
    <html lang="en" className={`${lexend.variable} ${inter.variable} ${playfair.variable}`}>
      <head>
        {/* Chrome 69 (Android 8.0) has no globalThis, and Next's runtime
            assigns to it before any polyfill chunk loads. Define it first. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: "if(typeof globalThis==='undefined'){window.globalThis=window}" }} />
        <style suppressHydrationWarning dangerouslySetInnerHTML={{ __html: fontStyle }} />
      </head>
      <body>
        {/* The auth providers, nav and consent guard live in AppShell, which
            skips them entirely on standalone public routes like /verify. */}
        <AppShell>{children}</AppShell>
      </body>
    </html>
  )
}
