# Security Policy

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

If you discover a security issue in **NotesHere**, please report it privately using one of the following channels:

1. **GitHub Private Vulnerability Reporting** (preferred): Open a draft advisory at `https://github.com/DEVKUMAR9012/notes-marketplace/security/advisories/new` (if enabled by the repository owner).
2. **Direct Contact**: Reach out to the maintainer (**Dev Kumar**) via GitHub profile [@DEVKUMAR9012](https://github.com/DEVKUMAR9012) or through the contact form at [https://www.noteshere.site/contact](https://www.noteshere.site/contact) stating you need a private channel for a security disclosure (do not paste exploit payloads or credentials into the public form).

Please include:
- A clear description of the vulnerability and affected endpoint/component
- Minimal steps to reproduce (using a local/test environment—never test against real user data or payment accounts)
- Potential impact and suggested remediation, if known

### Response Targets (Best-Effort)

As a maintainer-led open-source project, we aim to:
- Acknowledge receipt within **72 hours**
- Provide an initial severity triage and plan within **7 days**
- Publish a fix and credit reporters (with permission) after coordinated remediation

---

## Supported Versions

| Branch / Version | Supported |
|---|---|
| `main` (latest commit) | Yes — receives security fixes |
| Older commits / tags | No |

---

## Implemented Security Controls

NotesHere currently enforces the following protections in source code:

- **Authentication & Authorization:** JWT verification with `isBlocked` enforcement on both HTTP (`backend/middleware/authMiddleware.js`) and Socket.IO handshakes (`backend/server.js`); role guards (`admin`, `requireSeller`).
- **Rate Limiting:** `express-rate-limit` on registration, login, OTP requests, OTP verification, and admin bulk duplicate checks.
- **Cryptographic Safety:** `crypto.randomInt` for OTPs and 8-digit guest passes; `crypto.timingSafeEqual` for Razorpay HMAC-SHA256 verification.
- **Payment Integrity:** Server-side `PendingPayment` intents store trusted `expectedAmount`, `noteIds`, and `buyer` so verification never trusts client-supplied IDs or amounts; atomic `pending -> verified` claim prevents double-crediting.
- **Input & SSRF Hardening:** Shared `backend/utils/validators.js` (`escapeRegex`, `escapeHtml`, `isValidObjectId`, `isSafeRemoteUrl`); strict `URL.hostname === 'res.cloudinary.com'` check on initial and redirect targets in `/api/chat/download-proxy`.
- **Privacy:** Public profiles (`/api/profile/:id`) and chat participants use strict allow-listed field projections excluding `email`, `lastLoginMetadata`, `phoneNumber`, `password`, and `sellerProfile.upiId` (`select: false`).
- **CI Guardrails:** PR validation workflow scans added diff lines for common secret patterns; workflows use least-privilege `permissions: contents: read`.

---

## Known Security & Hygiene Items (Honest Disclosure)

The following items are tracked for remediation and documented openly for contributors and reviewers:

1. **Historical Credential Rotation:** Early commits prior to `c747b65` contained hardcoded MongoDB URI literals in helper scripts (`run-summaries.js`, `test-db.js`). Those literals were removed from code, but **the database password must be rotated in MongoDB Atlas** if it has not been rotated already.
2. **Transitive Dependency Vulnerabilities (`npm audit`, 2026-12-30):**
   - `backend`: 27 advisories (`10` moderate, `14` high, `3` critical).
   - `frontend`: 79 advisories (`10` low, `20` moderate, `45` high, `4` critical), largely driven by `react-scripts@5.0.1` transitive tooling. A planned migration from Create React App to Vite is tracked in [`docs/ROADMAP.md`](docs/ROADMAP.md).
3. **Passwordless Phone Auth (`phone-login` / `phone-register`):** Legacy phone login endpoints do not verify OTP tokens on-device (admin accounts are explicitly blocked from `phone-login`). Proper OTP/SMS verification is planned before broader production rollout.
4. **Firebase Phone Verification (`/api/auth/verify-phone`):** Currently returns `501` because the `firebaseAdmin` module is not bundled.
5. **Admin CLI Script Hardening:** `backend/makeAdmin.js` has been updated on this branch to require an explicit CLI argument or `ADMIN_EMAIL` environment variable instead of a hardcoded email.
6. **Secret Strength:** Ensure production `JWT_SECRET` uses at least 64 random hex characters and rotate any placeholder keys (e.g., `SUPPORT_CHAT_API_KEY`).

---

## Safe Testing Rules

- Do **not** run automated scanners against `https://www.noteshere.site/` or production Render APIs.
- Do **not** submit real payments or spam SMTP OTP endpoints.
- Conduct security testing against your own local isolated instance using mock credentials.
