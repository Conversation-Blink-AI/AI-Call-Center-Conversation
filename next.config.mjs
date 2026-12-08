/** @type {import('next').NextConfig} */
const nextConfig = {
  // Expose the reCAPTCHA site key to the browser (supports either SITE_KEY or NEXT_PUBLIC_RECAPTCHA_SITE_KEY).
  // Never expose SECRET_KEY here — Hustle's accounts service verifies tokens server-side.
  env: {
    NEXT_PUBLIC_RECAPTCHA_SITE_KEY:
      process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || process.env.SITE_KEY || "",
  },
  // Keep heavy / native-ish packages out of the server bundle so they load
  // from node_modules at runtime (avoids ESM/CJS bundling issues in serverless).
  serverExternalPackages: ["jsdom", "cheerio", "@mozilla/readability", "pdf-parse", "mammoth"],
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // Enable standalone output for better deployment
  output: 'standalone',
  // Enable cross-origin requests
  allowedDevOrigins: ['*'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ]
  },
  async rewrites() {
    return [
      {
        source: '/Public_api/:path*',
        destination: '/api/Public_api/:path*',
      },
      // Case-sensitive hosts: allow both /FAQ and /faq
      {
        source: '/FAQ',
        destination: '/faq',
      },
    ]
  },
}

export default nextConfig