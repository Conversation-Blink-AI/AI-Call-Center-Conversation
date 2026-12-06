"use client"

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react"

/**
 * Google reCAPTCHA v2 checkbox for Hustle SMS start / resend (guide section 4.2).
 * Uses this product's own site key (NEXT_PUBLIC_RECAPTCHA_SITE_KEY). Never Hustle's key.
 * Tokens are single-use: call reset() after every SMS start or resend.
 */

type GrecaptchaApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => number
  reset: (widgetId?: number) => void
}

declare global {
  interface Window {
    grecaptcha?: GrecaptchaApi
    __hustleRecaptchaOnLoad?: () => void
  }
}

let scriptPromise: Promise<void> | null = null

function loadRecaptchaScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("reCAPTCHA requires a browser"))
  if (window.grecaptcha?.render) return Promise.resolve()

  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      window.__hustleRecaptchaOnLoad = () => resolve()
      const script = document.createElement("script")
      script.src =
        "https://www.google.com/recaptcha/api.js?onload=__hustleRecaptchaOnLoad&render=explicit"
      script.async = true
      script.defer = true
      script.onerror = () => {
        scriptPromise = null
        reject(new Error("Failed to load reCAPTCHA"))
      }
      document.head.appendChild(script)
    })
  }
  return scriptPromise
}

export interface RecaptchaV2Handle {
  /** Clears the widget and the current token. Call after each SMS start or resend. */
  reset: () => void
}

interface RecaptchaV2Props {
  siteKey: string
  onTokenChange: (token: string | null) => void
}

export const RecaptchaV2 = forwardRef<RecaptchaV2Handle, RecaptchaV2Props>(function RecaptchaV2(
  { siteKey, onTokenChange },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<number | null>(null)
  const onTokenChangeRef = useRef(onTokenChange)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange
  }, [onTokenChange])

  useEffect(() => {
    let cancelled = false

    loadRecaptchaScript()
      .then(() => {
        if (cancelled || !containerRef.current || widgetIdRef.current !== null || !window.grecaptcha) {
          return
        }
        widgetIdRef.current = window.grecaptcha.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token: string) => onTokenChangeRef.current(token),
          "expired-callback": () => onTokenChangeRef.current(null),
          "error-callback": () => onTokenChangeRef.current(null),
        })
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError("reCAPTCHA could not be loaded. Check your connection or disable blockers and try again.")
        }
      })

    return () => {
      cancelled = true
    }
  }, [siteKey])

  useImperativeHandle(
    ref,
    () => ({
      reset() {
        if (widgetIdRef.current !== null && window.grecaptcha) {
          window.grecaptcha.reset(widgetIdRef.current)
        }
        onTokenChangeRef.current(null)
      },
    }),
    [],
  )

  if (loadError) {
    return <p className="text-sm text-red-400">{loadError}</p>
  }

  return <div ref={containerRef} className="min-h-[78px]" />
})
