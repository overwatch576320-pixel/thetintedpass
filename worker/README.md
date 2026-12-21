# The Tinted Pass — Cloudflare Worker Backend

This directory contains the Cloudflare Worker API, D1 database schema/migrations, and **Independent Password + TOTP MFA Administrator Authentication** for **The Tinted Pass**.

> **Current Status:** Local implementation & verification complete (`51+` automated tests, Playwright browser E2E checks). Remote production D1 (`thetintedpass_db`) has migrations `0001`–`0004` + seeded defaults applied; Worker deployment & secret uploads await explicit operator approval.

## Prerequisites

- Node.js (LTS / v20+)
- Local dependencies installed inside `worker/`

## Local Setup

1. Install Worker dev dependencies:

```bash
cd worker
npm install
```

2. Create local environment files (never commit `.dev.vars*`):

```bash
cp .dev.vars.example .dev.vars
cp .dev.vars.example .dev.vars.dev_local
```

3. Generate a password hash locally (never store plaintext passwords anywhere) and set `ADMIN_PASSWORD_HASH` in `.dev.vars*`:

```bash
npm run hash:password
```

4. Ensure `MFA_ENCRYPTION_KEY` (32+ random characters) and `MFA_BOOTSTRAP_CODE` (12+ random characters for first-time MFA setup) are configured in `.dev.vars*`.

5. Apply all D1 migrations (`0001`–`0004`) to your **local** SQLite-backed D1 store and seed baseline content:

```bash
npm run db:migrate:local
npm run db:seed:local
```

6. Start the Worker locally:

```bash
npm run dev:local
```

## Authentication & MFA Security Architecture

- **Password Hashing:** Native Web Crypto `PBKDF2-HMAC-SHA256` with `100,000` iterations (Cloudflare Workers Web Crypto maximum), 16-byte CSPRNG salt, 256-bit key, and optional HMAC-SHA256 server pepper (`pbkdf2-sha256-pepper-v1`). Constant-work dummy derivation resists account-enumeration timing differences.
- **TOTP Multi-Factor Authentication (Required for Every Session):**
  - **At-Rest Protection:** 160-bit CSPRNG TOTP secrets are encrypted via **AES-256-GCM** using HKDF subkeys derived from `MFA_ENCRYPTION_KEY` and bound with AAD (`ttp:mfa:<userId>:<purpose>`). Plaintext TOTP secrets never enter D1, logs, browser storage, or frontend bundles.
  - **No-Bypass Invariant:** Password verification alone never creates a row in `sessions` or sets a session cookie. `requireAdmin` + `verifyAdminSessionToken` enforce `mfa_enabled === 1` on every `/api/admin/*` request.
  - **Initial Enrollment Bootstrap Gate:** Before MFA is active (`mfa_enabled = 0`), enrollment requires **both** verified password (`enrollmentToken`) **and** the one-time Worker secret `MFA_BOOTSTRAP_CODE` (constant-time verified, separate brute-force rate limits, permanently consumed in D1 upon enrollment completion).
  - **RFC 6238 TOTP & Replay Prevention:** SHA-1, 6 digits, 30s period (`±1` step clock-drift tolerance), `otpauth://` URI encoded cleanly with `%20`, local QR SVG generation (`worker/src/utils/qrSvg.js`), and atomic D1 single-use time-step locking (`mfa:step:<userId>:<step>`).
  - **Single-Use Recovery Codes:** 10 CSPRNG backup codes (`XXXX-XXXX-XXXX`, 60-bit entropy each), stored strictly as salted HMAC-SHA256 digests and consumed atomically alongside the login challenge via D1 `DB.batch()`.
- **Sessions, Cookies & CSRF:** Opaque 256-bit session tokens hashed with SHA-256 in D1 `sessions` (`12h` TTL). Cookies set `HttpOnly; Path=/api/admin; SameSite=Lax; Secure` (no `Domain`). All authenticated `/api/admin/*` mutations require exact allowlisted `Origin` and in-memory `X-CSRF-Token`.
- **Rate Limiting:** Dual IP + account sliding windows (15 min) with `429 Retry-After`, separating `enroll/start` setup calls from failed verification and bootstrap guess quotas.

## Required Production Worker Secrets & Safe Bootstrap Procedure

Configure secrets directly via Wrangler (never commit values to Git or `wrangler.toml`):

1. `ADMIN_EMAIL` (authorized administrator address)
2. `ADMIN_PASSWORD_HASH` (generated via `npm run hash:password`)
3. `ADMIN_PASSWORD_PEPPER` (optional, recommended HMAC pepper)
4. `MFA_ENCRYPTION_KEY` (32+ bytes CSPRNG secret, e.g., `openssl rand -base64 32`)
5. `RATE_LIMIT_SALT` (32+ bytes CSPRNG secret, e.g., `openssl rand -base64 32`)
6. `IMAGEKIT_PRIVATE_KEY` (ImageKit private API key)
7. `MFA_BOOTSTRAP_CODE` (temporary 16+ char CSPRNG one-time code, set right before first enrollment)

**Safe Production First-Time Enrollment Sequence:**
1. Set `MFA_BOOTSTRAP_CODE` immediately before enrolling on `https://thetintedpass.in/admin`.
2. Sign in with `ADMIN_EMAIL`, password, and `MFA_BOOTSTRAP_CODE`, scan the QR code in Google Authenticator or Microsoft Authenticator, verify the 6-digit code, and store all 10 one-time recovery codes offline.
3. Upon completion, D1 permanently marks that `MFA_BOOTSTRAP_CODE` hash as consumed (`mfa:boot-used:*`). Delete the secret from Cloudflare Workers (`wrangler secret delete MFA_BOOTSTRAP_CODE`) immediately afterwards; future logins use email + password + TOTP/recovery code only.

## Endpoints

- **Public:** `GET /api/health`, `GET /api/content`, `POST /api/enquiries`
- **Authentication:** `POST /api/admin/auth/login`, `POST /api/admin/auth/logout`, `POST /api/admin/auth/mfa/enroll/start`, `POST /api/admin/auth/mfa/enroll/verify`, `POST /api/admin/auth/mfa/verify`
- **Protected Admin (`/api/admin/*`):**
  - `GET /api/admin/session`
  - `GET /api/admin/mfa/status`, `POST /api/admin/mfa/recovery-codes/acknowledge`, `POST /api/admin/mfa/recovery-codes/regenerate`, `POST /api/admin/mfa/disable`
  - `GET`/`PUT` `/api/admin/content`, `POST /api/admin/publish`
  - `/api/admin/media*`, `/api/admin/enquiries*`
  - `GET`/`PUT` `/api/admin/sketchbook`, `POST /api/admin/sketchbook/publish`

## Run Automated Tests

```bash
npm run check
npm test
```
