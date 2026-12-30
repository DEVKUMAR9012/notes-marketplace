# Contributing to NotesHere

Thank you for your interest in contributing to **NotesHere**! Contributions of all sizes—bug fixes, tests, accessibility improvements, documentation updates, and new features—are welcome.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Ways to Contribute

- **Report bugs** using the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.yml).
- **Suggest features** using the [Feature Request template](.github/ISSUE_TEMPLATE/feature_request.yml).
- **Improve documentation** using the [Documentation template](.github/ISSUE_TEMPLATE/documentation.yml).
- **Pick up a beginner-friendly task** from the backlog in [`docs/ROADMAP.md`](docs/ROADMAP.md).
- **Add automated tests** for controllers, hooks, or UI components.
- **Review pull requests** with constructive, specific feedback.

> For security vulnerabilities, please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

---

## Local Development Setup

See [docs/INSTALLATION.md](docs/INSTALLATION.md) for full details. Quick summary:

```bash
git clone https://github.com/<your-username>/notes-marketplace.git
cd notes-marketplace

# Backend
cd backend && npm ci && cp .env.example .env

# Frontend
cd ../frontend && npm ci && cp .env.example .env
```

Never commit `.env` files, API keys, database URIs, or production data.

---

## Branch & Commit Conventions

Create a branch from `main` using a descriptive prefix:

- `feat/<short-name>` — new feature
- `fix/<short-name>` — bug fix
- `perf/<short-name>` — performance improvement
- `sec/<short-name>` — security hardening
- `docs/<short-name>` — documentation only
- `test/<short-name>` — tests only
- `chore/<short-name>` — tooling, config, maintenance

Follow **Conventional Commits** for commit messages and PR titles (enforced by `.github/workflows/pr-validation.yml`):

```text
feat(notes): add semester filter chip to explorer
fix(auth): clear stale error on tab switch
docs(api): document /api/seller/withdraw validation rules
test(payments): cover duplicate verifyPayment idempotency
```

---

## Pull Request Process

1. Keep each pull request focused on a single concern.
2. Follow existing project conventions:
   - **Backend:** CommonJS, Mongoose `.lean()` for read-only queries, validate ObjectIds and user input with `backend/utils/validators.js`, invalidate cache namespaces in `backend/utils/fastCache.js` when mutating cached resources.
   - **Frontend:** Functional React components, Tailwind CSS + theme variables from `frontend/src/index.css`, handle errors cleanly via `err.message` from `frontend/src/utils/api.js`.
3. Add or update automated tests using mocks—never hit real databases, email servers, or payment gateways in tests.
4. Run all verification checks locally before opening the PR:

```bash
# Backend
cd backend
npm run check
npm test

# Frontend
cd ../frontend
CI=true npm test -- --watchAll=false
CI=true npm run build

# Docs links (from repo root)
cd ..
node scripts/check-docs-links.js
```

5. Complete the [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md), including screenshots for UI changes.
6. Respond to review feedback politely and push follow-up commits.

---

## Code Quality & Security Guidelines

- Do not hardcode secrets, emails, IP addresses, or personal credentials.
- Escape user input before building MongoDB `$regex` queries (`escapeRegex`) or HTML email strings (`escapeHtml`).
- Use `crypto.timingSafeEqual` for signature comparisons and `crypto.randomInt` for security tokens/OTPs.
- Protect private/admin routes with `protect`, `requireSeller`, or `admin` middleware.
- Avoid introducing breaking dependency upgrades inside unrelated PRs.

---

## Need Help?

Check [SUPPORT.md](SUPPORT.md), [docs/FAQ.md](docs/FAQ.md), and [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) or ask in your draft PR.
