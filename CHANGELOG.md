# Changelog

All notable changes to **NotesHere** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), grounded strictly in the repository's actual Git history. No formal Git tags have been published yet—see the suggested initial release notes (`v1.0.0`) at the bottom when ready to tag.

## [Unreleased] — `chore/open-source-readiness`

### Added
- Automated isolated backend test suite using Node built-in `node:test` (`backend/tests/`: validators, `FastLRUCache`, compression middleware, auth middleware, mocked controllers & HTTP RBAC/SSRF integration tests).
- Cross-platform backend syntax checker (`backend/scripts/check-syntax.js` via `npm run check`).
- Automated frontend unit tests (`frontend/src/utils/api.test.js`, `frontend/src/components/ErrorBoundary.test.jsx`).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) covering backend checks/tests, frontend tests & strict `CI=true` build, internal Markdown link & YAML validation, and advisory `npm audit`.
- PR validation workflow (`.github/workflows/pr-validation.yml`) for Conventional Commit PR titles and secret-pattern scanning.
- GitHub community templates (`.github/ISSUE_TEMPLATE/*.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/dependabot.yml`).
- Open-source documentation suite (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `OPEN_SOURCE_READINESS.md`, and 7 guides in `docs/`).
- Safe environment templates (`backend/.env.example`, `frontend/.env.example`).
- Internal Markdown link checker (`scripts/check-docs-links.js`).

### Changed
- Rebuilt `README.md` with project PNG banner (`frontend/public/preview.png`), logo, badges, CI & MIT badges, Mermaid architecture/ER/workflow diagrams, sanitized `screenshots/` captures (replacing broken `ss/` dev-overlay captures), and verified setup documentation.
- Added MIT `LICENSE` file with owner approval.
- Updated `.gitignore` and `backend/.gitignore` (kept `backend/package-lock.json` trackable for reproducible `npm ci`).
- Updated `backend/makeAdmin.js` to accept `<email>` CLI arg or `ADMIN_EMAIL` env var instead of a hardcoded email literal.

### Fixed
- Fixed `escapeRegex(null)` in `backend/utils/validators.js` returning the literal string `'null'` instead of `''`.

---

## [Recent Mainline Milestones] (2026-12-26)

- **`16c0c90`** — Added `ss/` screenshots, `take_screenshots.py`, and formatting cleanup in `Login.jsx`.
- **`a3cad26`** — Added private per-user SWR + single-flight caching for `/api/profile/me`, $O(N)$ in-memory chart computation, and a 15s timeout + Retry UI in `Profile.jsx`.
- **`259d8a6`** — Restored hardened Google Sign-In (`POST /api/auth/google-one-tap` + `GoogleSignInButton.jsx`) with Bearer JWT guest-upgrade ownership checks, role preservation, and `isBlocked` enforcement.
- **`c747b65`** — Full codebase audit, security hardening, and performance overhaul:
  - Fixed syntax errors, Mongoose `sellerProfile.upiId` projection collision, compound unique `Order` index, `note.reviews` field update, withdrawal rejection refund, SSRF proxy validation, rate limiting, and `validators.js`.
  - Added `FastLRUCache` (`backend/utils/fastCache.js`), native Brotli/Gzip compression (`backend/middleware/compressionMiddleware.js`), batched view counter flushes (`backend/utils/viewBatcher.js`), `PendingPayment` model, and auth user caching.
  - Switched `pdfjs-dist` worker to local `/pdf.worker.min.mjs`, fixed `WalletTab` contrast, removed unused `PreviewModal` blocks, fixed `react-window` v2 `<List>` props, and achieved a zero-warning `CI=true` frontend build.

## [Earlier Milestones] (2026-04 to 2026-07)

- **`79b59cc`** — Added Guest Auth, optional Redis/Cluster scaling scaffolding, and `IntroReel` UI.
- **`2ed369b`** — Added guest conversion modal after 30s of inactivity.
- **`4c8cfb1`** — Completed seller marketplace, payment flow, study material thumbnails, and redesigned auth pages.
- **`d25df82` / `0515449` / `51c1001`** — Light pastel theme overhaul and auto-guest session access for shared links.
- **`89e2a83`** — Migrated file storage to Cloudinary.
- **`485ea8a`** (2026-04-03) — Initial major release: AI tools, payments, and OTP authentication.
