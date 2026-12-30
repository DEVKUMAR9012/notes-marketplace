# NotesHere Architecture

This document describes how **NotesHere** is structured across the frontend, backend API, real-time messaging layer, caching subsystem, external integrations, and data model—matching the actual source code in this repository.

---

## High-Level Topology

```mermaid
flowchart TB
    Browser["Browser (Desktop & Mobile)"] --> Vercel["Vercel Static Hosting (www.noteshere.site)"]
    Vercel -->|"Initial load + SPA routes"| Browser

    Browser -->|"HTTPS REST + Bearer JWT"| Render["Express 4 API (Render)"]
    Browser <-->|"Socket.IO (polling -> websocket)"| Render

    subgraph Backend["backend/server.js"]
      MW["CORS -> Brotli/Gzip -> JSON (20 MB) -> Rate Limiters"]
      Auth["authMiddleware (JWT + lean userCache)"]
      Cache["FastLRUCache (public + profile + auth)"]
      Views["viewBatcher (10s bulkWrite buffer)"]
      Routes["11 Route Modules / 13 Controllers"]
    end

    Render --> MW --> Auth --> Routes
    Routes <--> Cache
    Routes --> Views

    Routes --> Atlas["MongoDB Atlas (18 Mongoose Models)"]
    Views --> Atlas
    Render -.->|"Optional (REDIS_URI)"| Redis["Redis Socket.IO Adapter"]

    Routes --> Cloudinary["Cloudinary Media & Raw PDFs"]
    Routes --> Razorpay["Razorpay Orders & HMAC Verification"]
    Routes --> Gemini["Google Gemini API (Multi-Key Failover)"]
    Routes --> Google["Google OAuth 2.0 ID Token Verify"]
    Routes --> SMTP["SMTP / Nodemailer"]
```

---

## Backend Architecture (`backend/`)

### Entry Point & Request Pipeline (`backend/server.js`)

1. **Optional clustering:** Multi-process Node clustering is opt-in via `ENABLE_CLUSTER=true` (disabled by default for single-dyno / free-tier memory limits).
2. **HTTP hardening & keep-alive:** `x-powered-by` disabled, weak ETags enabled, `keepAliveTimeout = 65_000 ms`, `headersTimeout = 66_000 ms`.
3. **Middleware order:** `cors` → `compressionMiddleware` (native Node `zlib` Brotli quality 4 / Gzip level 6 for compressible payloads ≥ 1 KB, skipping SSE) → `express.json({ limit: '20mb' })` → `express.urlencoded` → `/uploads` static fallback → 11 API route groups → `/api/health` → global error handler (handling `multer.MulterError` cleanly).
4. **MongoDB connection pooling:** `maxPoolSize: 50`, `minPoolSize: 5`, `maxIdleTimeMS: 60000`, `retryWrites: true`, `w: 'majority'`. Indexes on `User` sync once (worker 1 when clustered).
5. **Graceful shutdown:** `SIGINT` / `SIGTERM` flush buffered note views via `viewBatcher.flushViewCounts()` before closing the HTTP server.

### Caching & Performance Subsystem

| Component | File | Strategy | Complexity |
|---|---|---|---|
| `publicCache` | `backend/utils/fastCache.js` | Bounded LRU (`maxSize: 500`), TTL + Stale-While-Revalidate (SWR), single-flight coalescing, namespace generation counters | $O(1)$ get/set/evict/invalidate |
| `userCache` | `backend/utils/fastCache.js` | Bounded LRU (`maxSize: 2000`, `15s` TTL) for lean `AUTH_USER_SELECT` auth lookups | $O(1)$ get/set/del |
| `profile` namespace | `backend/controllers/profileController.js` | Per-user `15s` TTL + `60s` SWR, `Cache-Control: private, no-store`, invalidated on profile/cart/wishlist/follow/note changes | $O(1)$ hit, $O(N)$ in-memory chart |
| `viewBatcher` | `backend/utils/viewBatcher.js` | In-memory `Map<noteId, count>` (max `5000` IDs) flushed via one `Note.bulkWrite` every 10s | $O(1)$ write path |
| `geminiKeyManager` | `backend/utils/geminiKeyManager.js` | Round-robin / LRU failover across `GEMINI_API_KEY` and `GEMINI_KEY_01..10` | $O(K)$ key count |

### Authentication & Authorization Flow

```mermaid
flowchart LR
    Req["Incoming Request"] --> Header{"Bearer Token?"}
    Header -- No --> U401["401 Unauthorized"]
    Header -- Yes --> Verify["jwt.verify(token, JWT_SECRET)"]
    Verify -- Invalid/Expired --> U401
    Verify -- Valid --> UCache{"userCache Hit?"}
    UCache -- Yes --> Block{"isBlocked?"}
    UCache -- No --> DB["User.findById().select(AUTH_USER_SELECT).lean()"]
    DB -- Missing --> U401
    DB -- Found --> Store["Store in userCache (15s TTL)"] --> Block
    Block -- Yes --> U403["403 Forbidden"]
    Block -- No --> Role["Route RBAC: admin / requireSeller"]
```

### Real-Time Chat (`Socket.IO`)

- **Auth middleware:** Verifies `socket.handshake.auth.token` via `userCache` and rejects blocked users.
- **Presence tracking:** `onlineUsers` maps `userId -> Set<socketId>` so multi-tab sessions never prematurely mark users offline.
- **Room authorization:** `join_chat`, `typing_start/stop`, `messages_delivered`, `vote_poll`, `request_live_location`, and `respond_live_location` verify chat participation via `Chat`.
- **Horizontal scaling:** Attaches `@socket.io/redis-adapter` only when `REDIS_URI` is set; otherwise uses the in-memory adapter.

### Payment Integrity

- `POST /api/payments/create-order` resolves authoritative prices from `Note` / `Bundle` records in MongoDB and stores a server-side `PendingPayment` (with 24h TTL).
- `POST /api/payments/verify` validates the Razorpay HMAC-SHA256 signature using `crypto.timingSafeEqual`, checks `pending.buyer === req.user._id`, atomically transitions `status: 'pending' -> 'verified'`, upserts `Order` rows using compound unique index `{ razorpayOrderId: 1, note: 1 }`, logs `Transaction` records, and credits seller wallets using `Setting.platformFee`.

---

## Frontend Architecture (`frontend/`)

- **Routing & Code Splitting:** `src/App.jsx` lazy-loads all major page routes using `React.lazy` + `Suspense` wrapped in `ErrorBoundary` and providers: `AuthProvider` → `SocketProvider` → `CartProvider` → `BrowserRouter` → `GuestGuardProvider`.
- **API Client (`src/utils/api.js`):** Single Axios instance attaching Bearer JWT, normalizing backend errors (`err.message`, `err.status`, `err.code`, `err.response`), retrying only idempotent `GET`/`HEAD` requests (max 2 retries with backoff), and preventing 401 redirect loops on public auth routes.
- **Guest-First UX:** `AuthContext` auto-initializes a guest session (guarded against React 18 StrictMode double-init via `initInFlightRef`), falling back to a local explorer object if the backend is temporarily unreachable. `CartContext` and `ActiveBanners` defer protected calls until a real token exists.
- **PDF Rendering:** Uses `pdfjs-dist@5.5.207` configured with the locally served worker at `/pdf.worker.min.mjs` (`frontend/public/pdf.worker.min.mjs`), removing runtime dependency on external `unpkg.com` worker scripts.
- **State Management:** React Context for auth/cart/socket/guest guard; Zustand (`src/store/adminStore.js`) for admin dashboard tables/filters.

---

## Data Model Summary (18 Collections)

| Model | Purpose | Notable Indexes / Design Notes |
|---|---|---|
| `User` | Standard, Google, phone, guest, seller, admin accounts | Unique sparse `email` / `phone`; `sellerProfile.upiId` uses `select: false`; indexes on `{ role, isBlocked }`, `{ sellerStatus }`, `{ createdAt: -1 }` |
| `Note` | Notes and books metadata, PDF URL, hash, stats | Compound indexes for `{ status, itemType, createdAt }`, `{ status, downloads }`, `{ status, rating }`, `{ uploadedBy, createdAt }` |
| `Order` | Completed note purchases | Compound unique `{ razorpayOrderId, note }`, buyer/seller status indexes |
| `PendingPayment` | Server-trusted Razorpay checkout intent | Unique `razorpayOrderId`, 24h TTL |
| `Bundle` | Discounted collections of notes | References `creator` and `notes[]` |
| `Review` | Verified user ratings/comments | Aggregated into `Note.rating` and `Note.reviews` |
| `Question` | Q&A threads per note | Index `{ note, createdAt: -1 }` |
| `Chat` & `Message` | 1:1/group chats, polls, media, receipts | `Message` index `{ chat, createdAt: -1 }`; `'poll'` in `lastMessage.type` |
| `AIChat` | Saved Gemini conversations | Strips non-serializable React nodes on save |
| `Transaction` | Wallet credits/debits | Indexes `{ user, date: -1 }`, `{ date: -1 }` |
| `Withdrawal` | Seller/user payout requests | Atomic status transitions; indexes `{ user, status, createdAt }`, `{ status, createdAt }` |
| `Banner` | Targeted announcement banners | Indexes `{ isActive, targetGroup, createdAt }`, `{ isActive, specificUsers }` |
| `Report`, `Contact`, `EmailLog`, `AuditLog`, `Setting` | Moderation, support, email history, audit trail, platform config | `AuditLog` indexed on `{ timestamp: -1 }`; `Setting.platformFee` controls commission |
