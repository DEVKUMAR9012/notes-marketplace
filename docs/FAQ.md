# Frequently Asked Questions (FAQ)

## General

**What is NotesHere?**  
NotesHere is a full-stack academic resource platform and student notes marketplace built with React, Node.js, Express, MongoDB, Socket.IO, Cloudinary, Razorpay, and Google Gemini.

**Why do I see a Guest Pass without logging in?**  
NotesHere auto-creates a guest session via `POST /api/auth/guest-init` when a new visitor opens a shared link, so students can browse immediately without hitting a forced login wall. You can upgrade your guest session to a permanent email or Google account at any time without losing your cart or wishlist.

**Is NotesHere licensed for commercial reuse right now?**  
Not yet. There is currently no `LICENSE` file in the repository, so standard copyright rules apply until the maintainer publishes an open-source license. See [`OPEN_SOURCE_READINESS.md`](../OPEN_SOURCE_READINESS.md) for the options under review.

---

## Running Locally

**Do I need Redis running locally?**  
No. Redis is completely optional. If `REDIS_URI` is not set, Socket.IO automatically uses the in-memory adapter.

**Do I need Razorpay, Cloudinary, or Gemini keys to run the backend tests?**  
No. All tests in `backend/tests/` and `frontend/src/**/*.test.*` use mocks and isolated environments—no external credentials or database connections are required.

**Why did my frontend build fail with ESLint warnings?**  
Production builds run with `CI=true`, which treats ESLint warnings as build errors (matching Vercel CI). Fix any unused imports or React Hook dependency warnings before committing.

---

## Features & Known Limitations

**Why isn't GitHub or Apple Sign-In available?**  
Those routes were previously removed from the codebase; `/auth/github/callback` redirects to `/login`. Email/password (with OTP) and Google Sign-In are actively supported.

**Why does `/api/auth/verify-phone` return `501`?**  
The Firebase Admin SDK server module is not included in this repository, so that endpoint is explicitly disabled with `501` instead of crashing or bypassing verification.

**Why isn't the Admin button showing in my Navbar?**  
The Admin link (`/admin/dashboard`) renders only when `user.role === 'admin'`. Promote a local user explicitly with `node backend/makeAdmin.js <email>` and refresh your session.

**Why does `GET /api/health` mention `cache.public` and `cache.user`?**  
Those are lightweight, live, in-memory counters for `FastLRUCache` (size, hit rate, SWR serves, single-flight coalesced calls, evictions) to help monitor backend performance without exposing secrets.
