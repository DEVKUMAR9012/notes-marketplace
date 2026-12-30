## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

<!-- Example: Fixes #123 -->

## Type of Change

- [ ] Bug fix (non-breaking change that fixes an issue)
- [ ] New feature (non-breaking change that adds functionality)
- [ ] Performance improvement
- [ ] Security fix
- [ ] Documentation update
- [ ] Tests / CI / Tooling
- [ ] Refactor (no behavior change)
- [ ] Breaking change (explain migration below)

## Verification

<!-- Check all commands you ran locally and paste a short summary of results. -->

- [ ] Backend syntax check (`cd backend && npm run check`)
- [ ] Backend tests (`cd backend && npm test`)
- [ ] Frontend tests (`cd frontend && CI=true npm test -- --watchAll=false`)
- [ ] Frontend production build (`cd frontend && CI=true npm run build`)
- [ ] Documentation link check (`node scripts/check-docs-links.js`)

## Security & Quality Checklist

- [ ] No secrets, tokens, `.env` files, or credentials are included in this diff.
- [ ] User inputs are validated and sanitized (regex/HTML/ObjectId checks where applicable).
- [ ] Auth / RBAC checks protect any new private or admin routes.
- [ ] External services are mocked in tests (no real DB writes or payments).
- [ ] Documentation is updated if API routes, env vars, or behavior changed.

## Screenshots (if UI changed)

<!-- Attach before/after screenshots for desktop and mobile if applicable. -->
