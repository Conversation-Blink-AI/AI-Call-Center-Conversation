import { NextResponse } from "next/server"
import { HUSTLE_PLATFORM, validateEmailField } from "@/lib/hustle-auth-shared"
import { normalizeEmail } from "@/lib/utils"
import { pickHustleErrorFields, postHustleJson } from "@/lib/hustle-server"

/** Resends the Hustle email verification link (guide 8.7). */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const email = String(body?.email ?? "")

    const emailError = validateEmailField(email)
    if (emailError) {
      return NextResponse.json({ success: false, message: emailError }, { status: 400 })
    }

    const result = await postHustleJson("/accounts/resend-verification", {
      email: normalizeEmail(email),
      platform: HUSTLE_PLATFORM,
    })

    if (!result) {
      return NextResponse.json({
        success: false,
        message: "External API configuration missing. Please configure FOREX_URL environment variable.",
      }, { status: 500 })
    }

    const fields = pickHustleErrorFields(result)

    // Cooldown: the API returns VERIFICATION_RESEND_COOLDOWN with a wait period (HTTP 429)
    if (result.httpStatus === 429 || fields.code === "VERIFICATION_RESEND_COOLDOWN") {
      return NextResponse.json({
        success: false,
        message: result.body?.message || "Please wait before requesting another verification email.",
        ...fields,
      }, { status: 429 })
    }

    // Hustle returns 200 for sent / not found / already verified; read data flags.
    const data = result.body?.data ?? {}
    if (!result.ok && result.httpStatus >= 400) {
      return NextResponse.json({
        success: false,
        message: result.body?.message || "Unable to resend the verification email.",
        ...fields,
      }, { status: result.httpStatus })
    }

    return NextResponse.json({
      success: true,
      sent: data.sent === true,
      alreadyVerified: data.alreadyVerified === true,
      message:
        data.alreadyVerified === true
          ? "This account is already verified. You can sign in now."
          : data.sent === true
            ? "Verification email sent. Check your inbox."
            : result.body?.message || "If an unverified account exists for this email, a new link has been sent.",
    })
  } catch (error: any) {
    console.error("[AUTH/RESEND-VERIFICATION] Error:", error)
    if (error.message?.includes("fetch")) {
      return NextResponse.json({
        success: false,
        message: "Unable to connect to the verification service. Please try again later.",
      }, { status: 503 })
    }
    return NextResponse.json({ success: false, message: "Internal server error" }, { status: 500 })
  }
}
