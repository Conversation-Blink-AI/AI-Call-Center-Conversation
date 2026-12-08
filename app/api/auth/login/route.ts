import { NextResponse } from "next/server"
import { Client } from "pg"
import * as jwt from "jsonwebtoken"
import { cookies } from "next/headers"
import { getSSLConfig } from "@/lib/db-client"
import { normalizeEmail } from "@/lib/utils"
import { encryptString, hashEmail, hashPhoneNumber, phoneLast4 } from "@/lib/encryption"
import { toE164Format } from "@/utils/phone-utils"
import { extractForexAuthFields } from "@/lib/forex-permissions"
import { syncForexOrgMemberships } from "@/lib/forex-org-sync"
import { decodeJwtPayload, mergeDefined } from "@/lib/forex-token"
import { HUSTLE_PLATFORM } from "@/lib/hustle-auth-shared"

const JWT_SECRET = process.env.JWT_SECRET || "your-secret-key"

export async function POST(request: Request) {
  try {
    const { email, password } = await request.json()

    if (!email || !password) {
      return NextResponse.json({
        success: false,
        message: "Email and password are required"
      }, { status: 400 })
    }

    // Normalize email to lowercase to prevent case-sensitivity issues
    const normalizedEmail = normalizeEmail(email)

    console.log("[AUTH/LOGIN] Attempting external API login for:", normalizedEmail)

    // Get external API URL
    const externalApiUrl = process.env.FOREX_URL || process.env.EXTERNAL_API_URL
    if (!externalApiUrl) {
      console.error("[AUTH/LOGIN] External API URL not configured")
      return NextResponse.json({
        success: false,
        message: "External API configuration missing. Please configure FOREX_URL environment variable."
      }, { status: 500 })
    }

    // Prepare external API login request
    const cleanApiUrl = externalApiUrl.endsWith('/') ? externalApiUrl.slice(0, -1) : externalApiUrl
    const apiEndpoint = `${cleanApiUrl}/api/accounts/login`

    const externalLoginData = {
      email: normalizedEmail,
      password,
      platform: HUSTLE_PLATFORM,
    }

    console.log("[AUTH/LOGIN] Calling external API:", apiEndpoint)
    console.log("[AUTH/LOGIN] Payload:", JSON.stringify(externalLoginData, null, 2))

    // Call external API for authentication
    const externalResponse = await fetch(apiEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(externalLoginData)
    })

    const responseText = await externalResponse.text()
    console.log("[AUTH/LOGIN] External API response status:", externalResponse.status)
    console.log("[AUTH/LOGIN] External API response:", responseText.substring(0, 500) + (responseText.length > 500 ? '...' : ''))

    // Parse external API response
    let externalResult
    try {
      externalResult = JSON.parse(responseText)
    } catch (parseError) {
      console.error("[AUTH/LOGIN] Failed to parse external API response:", parseError)
      const status = externalResponse.status
      const serviceUnavailable = status >= 500 || status === 0
      return NextResponse.json({
        success: false,
        message: serviceUnavailable
          ? `Authentication service is temporarily unavailable (${status || "no response"}). The FOREX API may be down — please try again later.`
          : "Invalid response from authentication service"
      }, { status: serviceUnavailable ? 503 : 500 })
    }

    // Handle 2FA required responses
    if (externalResult.status === "pending_2fa") {
      console.log("[AUTH/LOGIN] 2FA required for:", normalizedEmail)
      return NextResponse.json({
        success: false,
        requires2FA: true,
        message: externalResult.message || "Please check your email for the verification code",
        pending2FAToken: externalResult.data?.pending2FAToken,
        email: externalResult.data?.email || normalizedEmail
      }, { status: 200 })
    }

    // Email verification is mandatory before login (guide section 2)
    if (externalResult.code === "ACCOUNT_NOT_VERIFIED") {
      console.log("[AUTH/LOGIN] Account not verified:", normalizedEmail)
      return NextResponse.json({
        success: false,
        message: externalResult.message || "Please verify your email address before logging in.",
        requiresVerification: true,
        email: normalizedEmail
      }, { status: 403 })
    }

    // Check if external authentication failed
    if (!externalResponse.ok || externalResult.status !== "success") {
      console.log("[AUTH/LOGIN] External authentication failed:", externalResult.message)
      return NextResponse.json({
        success: false,
        message: externalResult.message || "Invalid email or password"
      }, { status: 401 })
    }

    console.log("[AUTH/LOGIN] External authentication successful")
    const externalUserData = externalResult.data
    const externalToken = externalUserData?.token || externalResult.token
    const externalTokenPayload = decodeJwtPayload(externalToken)
    const externalProfile = mergeDefined(externalTokenPayload, externalUserData)
    const forexAuthFields = extractForexAuthFields(externalProfile, externalUserData?.role || "client")
    const normalizedPhone = externalUserData?.phoneNumber ? toE164Format(externalUserData.phoneNumber) : ""
    const emailEnc = encryptString(normalizedEmail)
    const emailHash = hashEmail(normalizedEmail)
    const phoneEnc = normalizedPhone ? encryptString(normalizedPhone) : null
    const phoneHash = normalizedPhone ? hashPhoneNumber(normalizedPhone) : null
    const phoneLast = normalizedPhone ? phoneLast4(normalizedPhone) : null

    // Validate DATABASE_URL
    if (!process.env.DATABASE_URL) {
      console.error("[AUTH/LOGIN] DATABASE_URL environment variable is not set")
      return NextResponse.json({
        success: false,
        message: "Database configuration missing. Please configure DATABASE_URL environment variable."
      }, { status: 500 })
    }

    // Connect to PostgreSQL to sync user data
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: getSSLConfig(),
      connectionTimeoutMillis: 10000, // 10 seconds timeout for connection
      query_timeout: 30000, // 30 seconds timeout for queries
    })

    let localUser = null
    try {
      await client.connect()
      console.log("[AUTH/LOGIN] Successfully connected to database")

      // Check if user exists in local database (case-insensitive lookup)
      const existingUserResult = await client.query(
        'SELECT * FROM users WHERE email_hash = $1 OR LOWER(email) = LOWER($2)',
        [emailHash, normalizedEmail]
      )

      if (existingUserResult.rows.length > 0) {
        // Update existing user with latest data from external API
        const updateResult = await client.query(
          `UPDATE users SET
           first_name = $1,
           last_name = $2,
           phone_number = $3,
           phone_number_enc = $4,
           phone_number_hash = $5,
           phone_number_last4 = $6,
           role = $7,
           external_id = $8,
           external_token = $9,
           is_verified = $10,
           platform = $11,
           last_login = NOW(),
           updated_at = NOW()
           WHERE email_hash = $12 OR email = $13
           RETURNING *`,
          [
            externalUserData.firstName,
            externalUserData.lastName,
            normalizedPhone || null,
            phoneEnc,
            phoneHash,
            phoneLast,
            externalUserData.role || 'client',
            externalUserData._id || externalProfile.id,
            externalToken,
            Boolean(externalUserData.verified), // Ensure boolean conversion
            'AI Call', // Corrected platform
            emailHash,
            normalizedEmail
          ]
        )
        localUser = updateResult.rows[0]
        console.log("[AUTH/LOGIN] Updated existing local user:", localUser.id)
      } else {
        // Create new local user record
        const insertResult = await client.query(
          `INSERT INTO users (
            email,
            email_enc,
            email_hash,
            first_name,
            last_name,
            phone_number,
            phone_number_enc,
            phone_number_hash,
            phone_number_last4,
            role,
            external_id,
            external_token,
            is_verified,
            platform,
            password_hash,
            created_at,
            updated_at,
            last_login
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW(), NOW(), NOW())
          RETURNING *`,
          [
            normalizedEmail, // Store normalized email
            emailEnc,
            emailHash,
            externalUserData.firstName,
            externalUserData.lastName,
            normalizedPhone || null,
            phoneEnc,
            phoneHash,
            phoneLast,
            externalUserData.role || 'client',
            externalUserData._id || externalProfile.id,
            externalToken,
            Boolean(externalUserData.verified), // Ensure boolean conversion
            'AI Call', // Corrected platform
            password // Store password as backup
          ]
        )
        localUser = insertResult.rows[0]
        console.log("[AUTH/LOGIN] Created new local user:", localUser.id)
      }

      if (localUser?.id) {
        await syncForexOrgMemberships(client, localUser.id, externalProfile as any)
      }

    } catch (dbError: any) {
      console.error("[AUTH/LOGIN] Database error:", dbError)
      console.error("[AUTH/LOGIN] Error code:", dbError.code)
      console.error("[AUTH/LOGIN] Error message:", dbError.message)
      await client.end().catch(() => {}) // Try to close connection, ignore errors
      
      // Return more specific error message
      if (dbError.code === 'ECONNREFUSED') {
        return NextResponse.json({
          success: false,
          message: "Unable to connect to database. The database server may be down or unreachable. Please check your database configuration."
        }, { status: 500 })
      } else if (dbError.code === 'ENOTFOUND') {
        return NextResponse.json({
          success: false,
          message: "Database host not found. Please check your DATABASE_URL configuration."
        }, { status: 500 })
      } else if (dbError.code === 'ETIMEDOUT' || dbError.message?.includes('ETIMEDOUT') || dbError.message?.includes('timeout')) {
        return NextResponse.json({
          success: false,
          message: "Database connection timed out. The database server may be slow to respond or unreachable. Please check your network connection and database server status."
        }, { status: 500 })
      } else if (dbError.message?.includes('password authentication failed')) {
        return NextResponse.json({
          success: false,
          message: "Database authentication failed. Please check your DATABASE_URL credentials."
        }, { status: 500 })
      } else if (dbError.message?.includes('SSL') || dbError.code === 'SELF_SIGNED_CERT_IN_CHAIN') {
        return NextResponse.json({
          success: false,
          message: "Database SSL connection error. Please check your SSL configuration."
        }, { status: 500 })
      } else {
        return NextResponse.json({
          success: false,
          message: `Database error: ${dbError.message || 'Unknown database error'}. Please check your database connection and try again.`
        }, { status: 500 })
      }
    } finally {
      try {
        await client.end()
      } catch (closeError) {
        console.error("[AUTH/LOGIN] Error closing database connection:", closeError)
      }
    }

    // Check if user is verified before allowing login
    if (!localUser.is_verified) {
      console.log("[AUTH/LOGIN] User is not verified:", normalizedEmail)
      return NextResponse.json({
        success: false,
        message: "Please verify your email address before logging in. Check your inbox for the verification email.",
        requiresVerification: true,
        email: normalizedEmail
      }, { status: 403 })
    }

    // Create local JWT token for compatibility
    const localToken = jwt.sign(
      {
        userId: localUser.id,
        email: localUser.email,
        externalId: externalUserData._id || externalProfile.id,
        externalToken,
        exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) // 7 days
      },
      JWT_SECRET
    )

    // Set HTTP-only cookie for server-side authentication
    const cookieStore = await cookies()
    cookieStore.set("auth-token", localToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax", // Changed from "strict" to "lax" to allow cookies in POST requests
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: "/", // Ensure cookie is available for all paths
      domain: process.env.NODE_ENV === "production" ? undefined : undefined // Use default domain
    })
    
    console.log("[AUTH/LOGIN] ✅ Cookie set successfully:", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60
    })

    // Return user data with external token for localStorage storage
    return NextResponse.json({
      success: true,
      message: "Logged in successfully",
      user: {
        id: localUser.id,
        _id: externalUserData._id,
        firstName: externalUserData.firstName,
        lastName: externalUserData.lastName,
        email: externalUserData.email,
        phoneNumber: externalUserData.phoneNumber,
        role: externalUserData.role,
        status: externalUserData.status,
        verified: externalUserData.verified,
        platforms: externalUserData.platforms,
        permissions: forexAuthFields.permissions,
        orgMemberships: forexAuthFields.orgMemberships,
        activeOrgId: forexAuthFields.activeOrgId,
        activeRole: forexAuthFields.activeRole,
        createdDate: externalUserData.createdDate,
        updatedDate: externalUserData.updatedDate
      },
      // Include external token for frontend localStorage storage
      token: externalToken,
      externalToken
    })

  } catch (error: any) {
    console.error("[AUTH/LOGIN] Unexpected error:", error)
    console.error("[AUTH/LOGIN] Error stack:", error.stack)

    // Handle network errors
    if (error.message?.includes('fetch') || error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      return NextResponse.json({
        success: false,
        message: "Unable to connect to authentication service. Please check your network connection and try again later."
      }, { status: 503 })
    }

    // Handle JSON parsing errors
    if (error instanceof SyntaxError) {
      return NextResponse.json({
        success: false,
        message: "Invalid response from server. Please try again."
      }, { status: 500 })
    }

    // Return more descriptive error message
    return NextResponse.json({
      success: false,
      message: error.message || "An internal server error occurred. Please try again later."
    }, { status: 500 })
  }
}