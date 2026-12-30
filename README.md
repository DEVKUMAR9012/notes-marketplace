<div align="center">

<img src="frontend/public/preview.png" alt="NotesHere Banner" width="100%" />

<br />

<img src="frontend/public/favicon.svg" alt="NotesHere Logo" width="76" height="76" />

# NotesHere

**A full-stack academic resource platform and student notes marketplace with AI study tools, real-time chat, seller wallets, and a moderation-ready admin suite.**

<p>
  <a href="https://www.noteshere.site/">
    <img src="https://img.shields.io/badge/Live_Demo-noteshere.site-10B981?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Live Demo" />
  </a>
  <a href="https://github.com/DEVKUMAR9012/notes-marketplace/actions/workflows/ci.yml">
    <img src="https://github.com/DEVKUMAR9012/notes-marketplace/actions/workflows/ci.yml/badge.svg" alt="CI Status" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" alt="MIT License" />
  </a>
  <a href="https://github.com/DEVKUMAR9012/notes-marketplace/commits/main">
    <img src="https://img.shields.io/github/last-commit/DEVKUMAR9012/notes-marketplace?style=for-the-badge&color=6366F1" alt="Last Commit" />
  </a>
  <a href="https://github.com/DEVKUMAR9012/notes-marketplace/issues">
    <img src="https://img.shields.io/github/issues/DEVKUMAR9012/notes-marketplace?style=for-the-badge&color=F97B5B" alt="Open Issues" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/React-18.2-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18" />
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22" />
  <img src="https://img.shields.io/badge/Express-4.22-000000?style=flat-square&logo=express&logoColor=white" alt="Express 4" />
  <img src="https://img.shields.io/badge/MongoDB-Mongoose_7-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Socket.IO-4.8-010101?style=flat-square&logo=socket.io&logoColor=white" alt="Socket.IO" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-3.3-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Gemini_AI-Multi--Key-4285F4?style=flat-square&logo=googlegemini&logoColor=white" alt="Gemini AI" />
  <img src="https://img.shields.io/badge/Razorpay-Payments-3395FF?style=flat-square&logo=razorpay&logoColor=white" alt="Razorpay" />
  <img src="https://img.shields.io/badge/Cloudinary-Media-3448C5?style=flat-square&logo=cloudinary&logoColor=white" alt="Cloudinary" />
</p>

<p>
  <a href="https://www.noteshere.site/"><strong>Visit Live Website</strong></a> ·
  <a href="docs/API.md">API Docs</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/INSTALLATION.md">Install</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/DEVKUMAR9012/notes-marketplace/issues">Issues</a>
</p>

</div>

---

## Table of Contents

- [Problem Statement](#problem-statement)
- [The NotesHere Solution](#the-noteshere-solution)
- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [System Architecture](#system-architecture)
- [Database Schema Overview](#database-schema-overview)
- [Core Application Workflow](#core-application-workflow)
- [Screenshots](#screenshots)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Environment Variables](#environment-variables)
- [API Documentation](#api-documentation)
- [Testing & Verification](#testing--verification)
- [Deployment](#deployment)
- [Performance & Security Highlights](#performance--security-highlights)
- [Contributing](#contributing)
- [Roadmap](#roadmap)
- [Security](#security)
- [Maintainer](#maintainer)
- [License](#license)

---

## Problem Statement

Students across universities and schools—starting with Dayalbagh Educational Institute (DEI), Agra and expanding to broader college and Class 9–12 curricula—often rely on scattered WhatsApp groups, broken Drive links, and unstructured PDFs to prepare for exams. Good handwritten notes get buried, creators have no incentive or safe way to share paid study packs, and learners lack interactive tools to summarize PDFs or test understanding directly from their course material.

## The NotesHere Solution

**NotesHere** brings academic discovery, note sharing, AI-powered studying, peer communication, and creator monetization into one cohesive MERN application:

- **Zero-friction browsing:** New visitors automatically receive a guest session (with an 8-digit Guest Pass) so shared study links open immediately without forcing a login wall.
- **Structured discovery & preview:** Filter notes and books by college, subject, semester, rating, price (free/paid), or search query, and preview PDFs in-browser using a locally served `pdfjs-dist` worker.
- **Built-in AI Study Hub:** Summarize uploaded notes, chat with PDFs, generate quizzes, explain code, solve doubts, build study roadmaps, and practice interview prep via Google Gemini with multi-key failover.
- **Real marketplace & payouts:** Optional paid notes and bundles backed by Razorpay HMAC-SHA256 verification, server-side payment intents (`PendingPayment`), atomic wallet updates, seller onboarding, and payout moderation.
- **Real-time collaboration & moderation:** Socket.IO messaging with typing indicators, reactions, polls, attachments, read receipts, and a 10-tab Admin Dashboard for moderation, bulk uploads, banners, emails, and settings.

---

## Key Features

Every feature below maps directly to the implemented source code in `backend/` and `frontend/`.

| Domain | Implemented Capabilities |
|---|---|
| **Authentication & Onboarding** | Email/password signup with 6-digit OTP verification, password reset via OTP, Google Sign-In (`google-auth-library`), phone registration/login endpoints, auto-assigned 8-digit Guest Pass with resume and in-place account upgrade (`/api/auth/convert-guest`), rate limiting across auth endpoints. |
| **Marketplace & Discovery** | Notes and books listing with server-side pagination, allow-listed sorting (`createdAt`, `downloads`, `rating`, `price`), regex-escaped search, college/subject/semester/rating/price filters, wishlist ID batching, category stats, Q&A threads, verified reviews, and bundle creation. |
| **PDF Preview & Uploads** | Single upload with client-side validation and SHA-256 duplicate detection, Cloudinary storage (`multer-storage-cloudinary`), admin bulk upload (up to 500 PDFs via `adminBulkUpload`), in-browser PDF thumbnails & preview pages via local `pdf.worker.min.mjs`. |
| **AI Study Hub (Gemini)** | 7 core tools wired to `/api/ai`: Note Summarizer, PDF Chat (RAG), Quiz Generator & Evaluator, Doubt Solver (streaming), Code Explainer, Study Roadmap, and Interview Prep — plus saved AI chat history and multi-key LRU failover (`geminiKeyManager`). |
| **Real-Time Chat (Socket.IO)** | 1-to-1 and group chats, automatic welcome thread with admin, typing indicators, delivery/read receipts, reactions, edit/delete sync, polls, file/voice attachments, user search/suggestions, tags, block/unblock, report, and optional Redis adapter scaling. |
| **Payments & Seller Tools** | Razorpay order creation (`PendingPayment` intent tracking), constant-time HMAC-SHA256 verification (`crypto.timingSafeEqual`), compound unique order index for multi-item cart/bundle checkouts, configurable platform fee (`Setting.platformFee`), seller onboarding, dashboard charts, and payout requests with compensating rollback. |
| **Admin Dashboard (10 Tabs)** | Overview metrics, virtualized User Management (`react-window`), Bulk Upload pipeline, Content Moderation, Live Chats oversight, Financials & Withdrawals (with automatic refund on reject), Support & Reports, Email Campaigns/Logs, Broadcast Banners, and Platform Settings. |
| **Performance & Caching** | Bounded `O(1)` LRU + TTL + Stale-While-Revalidate cache with single-flight coalescing (`fastCache.js`), `O(1)` namespace generation invalidation, auth-user cache, native Node `zlib` Brotli/Gzip compression (`compressionMiddleware.js`), and batched `Note.bulkWrite` view increments (`viewBatcher.js`). |

> **Honest note on disabled/legacy features:** Firebase-backed `/api/auth/verify-phone` returns `501` because the `firebaseAdmin` module is not included in the repository. GitHub/Apple social login routes were previously removed; `/auth/github/callback` now redirects to `/login`.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, React Router 6, Tailwind CSS 3, Framer Motion, Zustand, Axios, Recharts, React Hook Form, React Hot Toast, React Virtuoso, React Window, `pdfjs-dist` 5.5, Mammoth, PapaParse, Socket.IO Client |
| **Backend** | Node.js 22, Express 4.22, Mongoose 7.8, Socket.IO 4.8, JWT (`jsonwebtoken`), `bcryptjs`, `express-rate-limit`, `ua-parser-js`, native `zlib` compression |
| **Database & Caching** | MongoDB (Atlas), compound indexes, in-memory bounded LRU/SWR cache, optional Redis adapter (`@socket.io/redis-adapter` + `ioredis`) |
| **Storage, Payments & Comms** | Cloudinary, Multer, Razorpay, Nodemailer (SMTP), Resend (installed), Google OAuth (`google-auth-library`) |
| **AI Services** | Google Generative AI SDK (`@google/generative-ai`), `pdf-parse`, Mammoth, custom multi-key failover manager |
| **Testing & CI** | Node built-in test runner (`node:test` + `node:assert/strict`), Jest (`react-scripts test`), GitHub Actions, Dependabot |

---

## System Architecture

```mermaid
flowchart TB
    User["Student / Seller / Admin Browser"] --> FE["React 18 SPA (Vercel / noteshere.site)"]
    FE -->|"REST API (HTTPS + Bearer JWT + Brotli/Gzip)"| API["Express 4 API Server (Render)"]
    FE <-->|"WebSocket / Polling (JWT Auth)"| WS["Socket.IO Server"]

    API --> MW["CORS, Compression, Rate Limit, Auth Cache"]
    MW --> Cache["FastLRUCache (LRU + TTL + SWR + Single-Flight)"]
    MW --> Batch["ViewBatcher (10s bulkWrite buffer)"]
    MW --> Routes["11 Route Groups / 13 Controllers"]

    Routes --> DB["MongoDB Atlas (18 Mongoose Models)"]
    WS --> DB
    WS -.->|"Optional when REDIS_URI is set"| Redis["Redis Adapter"]

    Routes --> Cloud["Cloudinary (PDFs, Images, Audio)"]
    Routes --> Rzp["Razorpay (Orders & HMAC Verification)"]
    Routes --> Gemini["Google Gemini API (Multi-Key Manager)"]
    Routes --> Google["Google OAuth 2.0 (ID Token Verification)"]
    Routes --> Mail["SMTP / Nodemailer (OTP, Alerts, Campaigns)"]
```

For full architectural details, caching lifecycles, and scaling notes, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Database Schema Overview

Core relationships across the 18 Mongoose models in `backend/models/`:

```mermaid
erDiagram
    USER ||--o{ NOTE : "uploads"
    USER ||--o{ ORDER : "buys / sells"
    USER ||--o{ PENDING_PAYMENT : "initiates"
    USER ||--o{ BUNDLE : "creates"
    USER ||--o{ REVIEW : "writes"
    USER ||--o{ QUESTION : "asks / answers"
    USER ||--o{ WITHDRAWAL : "requests"
    USER ||--o{ TRANSACTION : "records"
    USER ||--o{ AICHAT : "saves"
    USER ||--o{ MESSAGE : "sends"
    NOTE ||--o{ REVIEW : "receives"
    NOTE ||--o{ QUESTION : "has"
    NOTE ||--o{ ORDER : "sold in"
    BUNDLE }o--o{ NOTE : "contains"
    CHAT ||--o{ MESSAGE : "contains"
    CHAT }o--o{ USER : "participants"
```

Additional operational models: `AuditLog`, `Banner`, `Contact`, `EmailLog`, `Report`, and `Setting`.

---

## Core Application Workflow

```mermaid
sequenceDiagram
    participant U as User Browser
    participant A as Express API
    participant C as FastLRUCache
    participant M as MongoDB Atlas
    participant R as Razorpay

    U->>A: Visit "/" (no token)
    A->>M: POST /api/auth/guest-init (8-digit Guest Pass)
    M-->>A: Guest User
    A-->>U: JWT + Guest Profile (no login wall)

    U->>A: GET /api/notes?page=1&limit=12
    A->>C: Lookup versioned key
    C-->>A: HIT / STALE (single-flight on MISS)
    A-->>U: Brotli-compressed JSON

    U->>A: POST /api/payments/create-order
    A->>R: Create Razorpay Order
    A->>M: Save PendingPayment (server-trusted amount & noteIds)
    A-->>U: orderId + amount + key

    U->>A: POST /api/payments/verify (signature)
    A->>A: crypto.timingSafeEqual(HMAC-SHA256)
    A->>M: Atomic claim pending -> verified + upsert Order + credit Seller
    A-->>U: Unlocked PDF URL(s)
```

---

## Screenshots

Genuine captures from the deployed NotesHere web app (`screenshots/`, sanitized to exclude any user emails, phone numbers, or IP addresses). Note: these captures reflect the earlier dark theme; the latest live build uses the light pastel mint theme at [noteshere.site](https://www.noteshere.site/).

| Home Dashboard | Academic Explorer — Search & Filter |
| :---: | :---: |
| ![Home Dashboard](screenshots/Screenshot%202026-07-13%20145311.png) | ![Academic Explorer Search](screenshots/Screenshot%202026-07-13%20150242.png) |

| AI Summaries on Cards | Note Preview & Reviews |
| :---: | :---: |
| ![AI Summary on Card](screenshots/Screenshot%202026-07-13%20145453.png) | ![Note Preview and Reviews](screenshots/Screenshot%202026-07-13%20145504.png) |

| Upload a Note | Publish a Book |
| :---: | :---: |
| ![Upload Note](screenshots/Screenshot%202026-07-13%20145532.png) | ![Publish Book](screenshots/Screenshot%202026-07-13%20145522.png) |

| DEVAI — Gemini PDF Assistant | Admin Overview |
| :---: | :---: |
| ![DEVAI Assistant](screenshots/Screenshot%202026-07-13%20145649.png) | ![Admin Overview](screenshots/Screenshot%202026-07-13%20145845.png) |

| Admin Bulk Uploader |
| :---: |
| ![Admin Bulk Uploader](screenshots/Screenshot%202026-07-13%20150737.png) |

---

## Project Structure

```text
notes-marketplace/
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug, feature, docs YAML forms & config
│   ├── workflows/              # CI & PR validation GitHub Actions
│   ├── dependabot.yml          # Weekly npm & monthly Actions updates
│   └── PULL_REQUEST_TEMPLATE.md
├── backend/
│   ├── controllers/            # 13 REST controllers (auth, notes, AI, chat, admin, etc.)
│   ├── middleware/             # Auth cache, Brotli/Gzip compression, Multer uploaders
│   ├── models/                 # 18 Mongoose schemas & compound indexes
│   ├── routes/                 # 11 Express route modules
│   ├── scripts/                # Cross-platform syntax check & utility scripts
│   ├── tests/                  # Isolated node:test unit & HTTP integration tests
│   ├── utils/                  # fastCache, viewBatcher, validators, Gemini manager, email
│   ├── .env.example            # Safe backend environment template
│   ├── package.json
│   └── server.js               # Express + Socket.IO entry point
├── frontend/
│   ├── public/                 # Favicon, PNG/SVG banners, local pdf.worker.min.mjs, SEO files
│   ├── src/
│   │   ├── components/         # Navbar, AI tools (7), upload helpers, GoogleSignIn, modals
│   │   ├── context/            # AuthContext, CartContext, SocketContext, GuestGuardContext
│   │   ├── hooks/              # useFetchStream, useGuestGuard, usePdfPreview
│   │   ├── pages/              # 19 pages + 11 admin tabs + 9 chat subcomponents
│   │   ├── store/              # Zustand admin store
│   │   ├── utils/              # Axios API client, PDF download & URL helpers
│   │   └── App.jsx             # Lazy-loaded routes with Suspense & ErrorBoundary
│   ├── .env.example            # Safe frontend environment template
│   └── package.json
├── docs/                       # Architecture, API, Install, Deploy, Roadmap, FAQ, Troubleshooting
├── scripts/
│   └── check-docs-links.js     # Automated internal Markdown link checker
├── screenshots/                # Genuine production application screenshots
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── OPEN_SOURCE_READINESS.md
├── SECURITY.md
└── SUPPORT.md
```

---

## Prerequisites

- **Node.js** `22.x` (verified with `v22.16.0`; Node 20+ supports `node:test`)
- **npm** `10.x` (verified with `10.9.2`)
- **MongoDB** (local instance or MongoDB Atlas cluster)
- Optional external accounts for full feature testing: Cloudinary, Razorpay (Test Mode), Google Cloud OAuth Client ID, Google AI Studio (Gemini), and SMTP credentials.

---

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/DEVKUMAR9012/notes-marketplace.git
cd notes-marketplace

# 2. Backend setup
cd backend
npm ci
cp .env.example .env      # Fill in MONGO_URI and JWT_SECRET at minimum
npm run dev               # Starts Express + Socket.IO on http://localhost:5000

# 3. Frontend setup (in a new terminal)
cd ../frontend
npm ci
cp .env.example .env      # Defaults REACT_APP_API_URL to http://localhost:5000
npm start                 # Starts React dev server on http://localhost:3000
```

> On Windows PowerShell, replace `cp` with `Copy-Item .env.example .env`.

Verify the backend health endpoint:

```bash
curl http://localhost:5000/api/health
```

For detailed setup instructions (including MongoDB, Google OAuth, Cloudinary, Razorpay test mode, and optional Redis), see [docs/INSTALLATION.md](docs/INSTALLATION.md).

---

## Environment Variables

Never commit `.env` files containing real credentials. Use the provided templates:

- Backend template: [`backend/.env.example`](backend/.env.example)
- Frontend template: [`frontend/.env.example`](frontend/.env.example)

| Scope | Required for Basic Run | Optional Feature Integrations |
|---|---|---|
| **Backend** | `MONGO_URI`, `JWT_SECRET`, `PORT` | `FRONTEND_URL`, `BACKEND_URL`, `GOOGLE_CLIENT_ID`, `CLOUDINARY_*`, `RAZORPAY_*`, `SMTP_*`, `FROM_*`, `GEMINI_API_KEY` / `GEMINI_KEY_01..10`, `REDIS_URI`, `ENABLE_CLUSTER`, `CLUSTER_WORKERS`, `MONGO_MAX_POOL_SIZE`, `MONGO_MIN_POOL_SIZE`, `ADMIN_EMAIL` |
| **Frontend** | `REACT_APP_API_URL` | `REACT_APP_API_TIMEOUT`, `REACT_APP_GOOGLE_CLIENT_ID` |

---

## API Documentation

All backend endpoints are mounted under `/api`:

| Prefix | Auth | Summary |
|---|---|---|
| `/api/health` | Public | Server status, DB connectivity, and live cache hit-rate metrics |
| `/api/auth` | Mixed | Register, OTP verify, login, Google Sign-In, guest pass, reset password, profile update |
| `/api/notes` | Mixed | List/filter/sort/search notes, stats, category stats, upload, download, reviews, Q&A |
| `/api/profile` | Protected | Current/public profile, wallet, cart/wishlist/follow toggles, report user |
| `/api/payments` | Protected | Razorpay order creation, HMAC verification, purchase status, orders, withdrawals |
| `/api/bundles` | Mixed | List, inspect, and create discounted note bundles |
| `/api/seller` | Seller | Seller onboarding, dashboard analytics, orders, withdrawals, payout requests |
| `/api/chat` | Protected | Conversations, groups, messages, search, attachments, tags, block/report, SSRF-safe download proxy |
| `/api/ai` | Protected | Gemini summarizer, PDF chat, quiz generator/evaluator, doubt, code explainer, roadmap, interview prep |
| `/api/banners` | Protected | Active targeted announcement banners |
| `/api/email` | Mixed | Unsubscribe, contact form, admin email campaigns/logs/stats/test |
| `/api/admin` | Admin | Dashboard, users, notes moderation, bulk upload, chats, payouts, reports, contacts, settings, emails, banners |

See the complete endpoint reference in [docs/API.md](docs/API.md).

---

## Testing & Verification

All automated tests run in isolated environments with mocked external dependencies—no production database or real payments are touched.

```bash
# Backend syntax check + unit/integration tests (Node built-in test runner)
cd backend
npm run check
npm test

# Frontend unit tests + strict CI production build (warnings fail build)
cd ../frontend
CI=true npm test -- --watchAll=false
CI=true npm run build

# Documentation internal link validation (from repo root)
cd ..
node scripts/check-docs-links.js
```

---

## Deployment

NotesHere is deployed with the frontend on **Vercel** (`https://www.noteshere.site/`) and the backend API on **Render** (`https://notes-marketplace-hcwy.onrender.com`).

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for environment checklists, CORS configuration, Google Cloud authorized origins, and optional Redis/cluster settings.

---

## Performance & Security Highlights

- **Caching & Compression:** Versioned LRU + TTL + SWR caching with single-flight coalescing (`backend/utils/fastCache.js`), native Brotli/Gzip compression (`backend/middleware/compressionMiddleware.js`), and 10-second batched note view flushes (`backend/utils/viewBatcher.js`).
- **Measured Local Benchmarks** (captured on `2026-12-26` against MongoDB Atlas):
  - `GET /api/notes?page=1&limit=12`: `p50` `606.9 ms` → `1.5 ms` (warm cache hit), wire size `10,092 B` → `3,006 B` (Brotli).
  - `GET /api/profile/me` (312 notes): `5,496 ms` uncached → `365.1 ms` cold / `11.0–14.3 ms` warm hit.
- **Security Controls:** `crypto.timingSafeEqual` Razorpay HMAC verification, server-side `PendingPayment` intents, strict hostname allow-listing on `/api/chat/download-proxy` (SSRF protection), rate limiters on auth routes, CSPRNG OTP/guest pass generation, `escapeRegex` / `escapeHtml` sanitization, RBAC middleware (`protect`, `admin`, `requireSeller`), and blocked-user enforcement on REST and Socket.IO.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before opening an issue or pull request.

1. Fork the repository and create a feature branch (`git checkout -b feat/your-improvement`).
2. Keep changes focused and add tests for new logic or bug fixes.
3. Run backend checks/tests, frontend tests/build, and the docs link checker.
4. Open a PR using the [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md).

---

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for upcoming milestones, migration priorities (including CRA → Vite planning and dependency upgrades), and beginner-friendly `good first issue` candidates.

---

## Security

Please **do not** report security vulnerabilities in public GitHub issues. Follow the responsible disclosure process in [SECURITY.md](SECURITY.md).

For general setup questions, see [SUPPORT.md](SUPPORT.md), [docs/FAQ.md](docs/FAQ.md), and [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

---

## Maintainer

**Dev Kumar** — Primary Maintainer & Creator

- GitHub: [@DEVKUMAR9012](https://github.com/DEVKUMAR9012)
- Repository: [DEVKUMAR9012/notes-marketplace](https://github.com/DEVKUMAR9012/notes-marketplace)
- Live Platform: [https://www.noteshere.site/](https://www.noteshere.site/)

---

## License

This project is licensed under the [MIT License](LICENSE) — Copyright © 2026 Dev Kumar.
