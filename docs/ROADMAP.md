# Roadmap & Actionable Issue Backlog

This roadmap lists verified, genuine engineering improvements based on the current codebase—no fabricated milestones or artificial issues.

---

## Short-Term (Priority)

- **Security hygiene:** Rotate MongoDB Atlas credentials (from pre-`c747b65` commits) and enforce strong 64+ char `JWT_SECRET` in all environments.
- **Open-source licensing:** Maintainer selection and addition of a `LICENSE` file (see [`OPEN_SOURCE_READINESS.md`](../OPEN_SOURCE_READINESS.md)).
- **First tagged release:** Publish `v1.0.0` once license and env rotation are finalized.
- **Phone authentication hardening:** Replace passwordless `/api/auth/phone-login` with real OTP verification (or remove the tab until SMS verification is configured).
- **Clean up dead/unused files:** Remove or wire `GitHubCallback.jsx`, `GuestPassResumeWidget.jsx`, and legacy `admin/UserManagement.jsx` duplicates.

## Medium-Term

- **Migrate frontend from `react-scripts@5.0.1` to Vite:** Resolves the bulk of the 79 transitive `npm audit` advisories in `frontend/`, improves HMR speed, and shrinks build times.
- **Upgrade backend dependencies incrementally:** Address the 27 `npm audit` advisories in `backend/` with test verification after each group.
- **Server-side pagination for `/api/profile/me` uploads:** Currently returns all uploaded notes for a user (312+ for the primary account); adding paginated `uploadedNotes` keeps payloads tiny as libraries grow.
- **Automated backend ESLint / Prettier config:** Add a root `.eslintrc` / `.prettierrc` and enforce consistent LF line endings via `.gitattributes`.
- **Replace browser `alert()`/`confirm()` dialogs** with accessible toast/confirmation modals across remaining pages.

## Long-Term

- **TypeScript gradual adoption** for shared validators, cache utilities, and API response contracts.
- **Real-time E2E browser CI** (Playwright smoke tests against a mocked API + ephemeral MongoDB service container).
- **Multi-university onboarding packs** and verified contributor badges.
- **Full-text search index (MongoDB Atlas Search / `$text`)** replacing regex scans at higher catalog scale.

---

## Suggested GitHub Issues Backlog (Not Yet Opened)

Below are genuine, actionable issues ready for the maintainer to open when desired.

### Beginner-Friendly (`good first issue`)

1. **`chore(repo): add .gitattributes to normalize LF line endings`**
   - *Why:* Git currently emits `LF will be replaced by CRLF` warnings across Windows/Linux contributors.
   - *Acceptance Criteria:* Add `.gitattributes` enforcing LF for `.js`, `.jsx`, `.md`, `.yml`, `.json`; confirm CI stays green.

2. **`fix(contact): wire up the "Search your issue..." input in Contact.jsx`**
   - *Why:* The search input in `frontend/src/pages/Contact.jsx` currently renders without filtering FAQ items.
   - *Acceptance Criteria:* Typing filters visible help/FAQ items case-insensitively; empty state displays when nothing matches; clearing restores all items.

3. **`chore(frontend): remove unused legacy files (GuestPassResumeWidget, GitHubCallback, duplicate UserManagement)`**
   - *Why:* Unimported dead files (`GuestPassResumeWidget.jsx` using old `NM-XXXX-XXXX` format, duplicate `components/admin/UserManagement.jsx` and `pages/admin/UserManagement.jsx`) confuse new contributors.
   - *Acceptance Criteria:* Confirm zero imports via repo search; remove dead files; `CI=true npm run build` passes with zero warnings.

4. **`fix(ux): replace remaining alert() calls with react-hot-toast notifications`**
   - *Why:* Native `alert()` blocks the main thread and breaks the visual design.
   - *Acceptance Criteria:* Replace remaining `alert()` calls in user-facing pages with toast success/error messages; verify build and tests pass.

5. **`test(backend): add unit tests for viewBatcher.js flush and retry behavior`**
   - *Why:* `backend/utils/viewBatcher.js` handles buffered writes and re-queueing on failure but lacks dedicated unit tests.
   - *Acceptance Criteria:* Mock `Note.bulkWrite`; test increment batching, successful flush clearing buffer, failure re-queueing, and `MAX_PENDING_IDS` guard.

### Intermediate / Advanced

6. **`sec(auth): add OTP verification or feature flag to phone-login / phone-register`**
   - *Why:* Passwordless phone auth currently skips OTP verification (admin accounts are blocked, but regular accounts can be signed in with a known number).
   - *Acceptance Criteria:* Gate behind env feature flag or implement SMS/OTP verification with rate limiting and unit tests.

7. **`perf(profile): paginate uploadedNotes on GET /api/profile/me`**
   - *Why:* Accounts with 300+ uploads transfer >100 KB uncompressed JSON on profile load.
   - *Acceptance Criteria:* Support `notesPage` and `notesLimit` query params while preserving total count and 6-month earnings chart accuracy.

8. **`build(frontend): migrate Create React App (react-scripts@5.0.1) to Vite`**
   - *Why:* Eliminates outdated CRA toolchain and addresses the majority of frontend transitive `npm audit` findings.
   - *Acceptance Criteria:* All routes, local PDF worker, Tailwind CSS, env vars (`VITE_*`), unit tests, and production build pass identically.
