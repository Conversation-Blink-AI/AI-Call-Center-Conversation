
"use client"

import { Suspense, useEffect, useState } from "react"
import { useSearchParams } from 'next/navigation'
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Mail } from "lucide-react"
import Link from "next/link"

function VerificationPendingContent() {
  const searchParams = useSearchParams()
  const email = searchParams.get('email')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState<number>(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (cooldownUntil <= now) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [cooldownUntil, now])

  const cooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - now) / 1000))

  const resend = async () => {
    if (!email) return
    setSending(true)
    setError(null)
    setMessage(null)
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      const result = await response.json()

      if (!response.ok || !result.success) {
        if (typeof result.retryAfterSeconds === "number") {
          setCooldownUntil(Date.now() + result.retryAfterSeconds * 1000)
        }
        setError(result.message || "Unable to resend the verification email.")
        return
      }

      setMessage(result.message)
    } catch {
      setError("Unable to resend the verification email. Please try again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      {/* Force light mode styles on this page regardless of global theme */}
      <Card className="w-full max-w-md bg-white text-slate-900">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-yellow-100">
            <Mail className="h-6 w-6 text-yellow-600" />
          </div>
          <CardTitle className="text-xl font-semibold">Verify Your Account</CardTitle>
          <CardDescription>
            Please verify your email address to access the platform
          </CardDescription>
        </CardHeader>
        <CardContent className="text-center space-y-4 text-slate-900">
          <div className="space-y-2">
            <p className="text-sm text-gray-600">
              We sent a verification email to:
            </p>
            <p className="font-medium text-gray-900">
              {email || 'your email address'}
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-sm text-gray-600">
              Please check your inbox and click the verification link to activate your account.
              You must verify your email before you can sign in.
            </p>
          </div>

          {message && <p className="text-sm text-green-700">{message}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex flex-col space-y-3 pt-4">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={resend}
              disabled={!email || sending || cooldownSeconds > 0}
            >
              {sending
                ? "Sending..."
                : cooldownSeconds > 0
                  ? `Resend email in ${cooldownSeconds}s`
                  : "Resend verification email"}
            </Button>
            <Button asChild className="w-full bg-blue-600 hover:bg-blue-700 text-white">
              <Link href="/login">
                Go to Login
              </Link>
            </Button>
          </div>

          <div className="pt-4 text-xs text-gray-500">
            <p>Didn't receive the email? Check your spam folder or try resending it.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export default function VerificationPendingPage() {
  return (
    <Suspense fallback={null}>
      <VerificationPendingContent />
    </Suspense>
  )
}
