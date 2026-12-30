# API Reference

All REST endpoints are served under the `/api` prefix. Authenticated routes expect:

```http
Authorization: Bearer <jwt_token>
```

---

## Health

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `{ status, message, dbConnected, cache, timestamp }` |

---

## Authentication (`/api/auth`)

Rate limits apply via `express-rate-limit` (`registerLimiter`, `loginLimiter`, `otpLimiter`, `verifyLimiter`).

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/register` | Public | Create unverified account and email 6-digit OTP |
| `POST` | `/api/auth/verify-email` | Public | Verify 6-digit OTP; sets `isVerified` & `isEmailVerified`, returns JWT |
| `POST` | `/api/auth/resend-otp` | Public | Resend email verification OTP |
| `POST` | `/api/auth/login` | Public | Email/password login; blocks `isBlocked` accounts |
| `POST` | `/api/auth/forgot-password` | Public | Sends password reset OTP (uniform anti-enumeration response) |
| `POST` | `/api/auth/reset-password` | Public | Verifies reset OTP and updates password |
| `POST` | `/api/auth/google-one-tap` | Public* | Verifies Google ID token (`google-auth-library`); optional Bearer JWT to safely upgrade owned guest session |
| `POST` | `/api/auth/phone-register` | Public | Legacy phone registration endpoint |
| `POST` | `/api/auth/phone-login` | Public | Legacy phone login endpoint (blocks admin accounts) |
| `POST` | `/api/auth/verify-phone` | Public | Returns `501` (`firebaseAdmin` not bundled) |
| `POST` | `/api/auth/guest-init` | Public | Creates a guest user with an 8-digit CSPRNG Guest Pass & JWT |
| `POST` | `/api/auth/resume-guest` | Public | Restores a guest session from a valid 8-digit `guestTokenNo` |
| `POST` | `/api/auth/convert-guest` | Guest JWT | Upgrades owned guest account in-place (enforces Bearer JWT ownership) |
| `GET` | `/api/auth/me` | Protected | Returns cached lean `req.user` |
| `PUT` | `/api/auth/update` | Protected | Updates allow-listed `name` / `college` and invalidates `userCache` |

---

## Notes & Study Materials (`/api/notes`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/notes` | Public | Paginated list supporting `page`, `limit` (1–50), `search`, `semester`, `subject`, `college`, `priceType`, `itemType`, `sort` (`createdAt`, `downloads`, `rating`, `price`), `order` (`asc`/`desc`), `minRating`, `ids` |
| `GET` | `/api/notes/stats` | Public | Cached platform counters (`totalNotes`, `totalStudents`, `totalDownloads`, `avgRating`) |
| `GET` | `/api/notes/category-stats` | Public | Cached university/school category counters (word-boundary regex matchers) |
| `GET` | `/api/notes/my-notes` | Protected | Notes uploaded by current user |
| `GET` | `/api/notes/:id` | Public | Single cached note (excludes `fileHash` & `purchasedBy`); buffers view count |
| `POST` | `/api/notes` | Protected | Upload note (`multipart/form-data`: `pdf`, optional `previewImage`) |
| `PUT` | `/api/notes/:id` | Owner/Admin | Update note metadata/price (invalidates notes & profile cache) |
| `DELETE` | `/api/notes/:id` | Owner/Admin | Delete note and cascade-delete its reviews & questions |
| `GET` | `/api/notes/:id/download` | Protected | Authorized download URL (free, owner, admin, or purchased) |
| `GET` | `/api/notes/:id/check-purchase` | Protected | Returns `{ purchased: boolean }` |
| `POST` | `/api/notes/:id/reviews` | Protected | Add verified review; recomputes `rating` & `reviews` via `$group` |
| `GET` | `/api/notes/:id/reviews` | Public | List reviews for a note |
| `POST` | `/api/notes/:id/questions` | Protected | Ask a Q&A question on a note |
| `GET` | `/api/notes/:id/questions` | Public | List Q&A threads for a note |
| `POST` | `/api/notes/:id/questions/:qId/answers` | Protected | Post an answer to a question |
| `POST` | `/api/notes/generate-summaries` | Admin | Bulk-generate Gemini AI summaries for notes missing `aiSummary` |

---

## Profile & Social (`/api/profile`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/profile/me` | Protected | Private SWR-cached full profile, uploads, purchased notes, cart, wishlist, and 6-month chart |
| `GET` | `/api/profile/wallet` | Protected | Wallet balance, earnings, sales, latest 50 transactions |
| `PUT` | `/api/profile/update` | Protected | Update profile fields + optional `profileImage` upload (Cloudinary) |
| `GET` | `/api/profile/:id` | Protected | Public profile (strict allow-list: hides `email`, `lastLoginMetadata`, `phoneNumber`, `upiId`) |
| `POST` | `/api/profile/cart/toggle` | Protected | Atomic `$addToSet`/`$pull` returning populated cart |
| `POST` | `/api/profile/wishlist/toggle` | Protected | Atomic wishlist toggle |
| `POST` | `/api/profile/follow/toggle` | Protected | Atomic follow/unfollow on both users |
| `POST` | `/api/profile/:id/report` | Protected | File user abuse report |

---

## Payments (`/api/payments`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/payments/create-order` | Protected | Creates Razorpay order + server-trusted `PendingPayment` for `noteId`, `noteIds[]`, or `bundleId` |
| `POST` | `/api/payments/verify` | Protected | Constant-time HMAC-SHA256 verification, atomic unlock, `Order` upsert, seller credit |
| `GET` | `/api/payments/status/:noteId` | Protected | Check purchase/access status |
| `GET` | `/api/payments/my-orders` | Protected | List buyer's paid orders |
| `POST` | `/api/payments/withdraw` | Protected | Request wallet withdrawal (`>= ₹50`, valid UPI ID) with compensating rollback on error |

---

## Bundles (`/api/bundles`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/bundles` | Public | List note bundles |
| `POST` | `/api/bundles` | Protected | Create discounted bundle from caller's own notes |
| `GET` | `/api/bundles/:id` | Public | Single bundle details (omits `pdfUrl`) |

---

## Seller Portal (`/api/seller`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/seller/onboard` | Protected | Complete seller onboarding (preserves `admin` role if already admin) |
| `GET` | `/api/seller/dashboard` | Seller/Admin | Seller analytics, notes, orders, withdrawals, owner `upiId`, 6-month chart |
| `GET` | `/api/seller/orders` | Seller/Admin | Seller's completed order history |
| `GET` | `/api/seller/withdrawals` | Seller/Admin | Seller's payout history |
| `POST` | `/api/seller/withdraw` | Seller/Admin | Submit payout request (`>= ₹50`, valid UPI ID) |

---

## Real-Time Chat (`/api/chat`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/chat/download-proxy` | Public | SSRF-hardened proxy restricted strictly to `https://res.cloudinary.com` (including redirects) |
| `GET` | `/api/chat/users/search` | Protected | Regex-escaped user search |
| `GET` | `/api/chat/users/suggestions` | Protected | Suggested users |
| `GET` | `/api/chat` | Protected | List caller's conversations (auto-creates admin welcome thread if needed) |
| `POST` | `/api/chat` | Protected | Get or create 1:1 conversation |
| `POST` | `/api/chat/group` | Protected | Create group chat |
| `GET` | `/api/chat/:chatId` | Protected | Single conversation (participant-checked) |
| `GET` | `/api/chat/:chatId/messages` | Protected | Paginated messages (auth + query run in parallel) |
| `PUT` | `/api/chat/:chatId/read` | Protected | Mark messages as read |
| `GET` | `/api/chat/:chatId/search` | Protected | Regex-escaped search inside chat |
| `POST` | `/api/chat/:chatId/upload` | Protected | Upload image/PDF/audio attachment (checks `blockedBy`) |
| `PUT` | `/api/chat/:chatId/tags` | Protected | Update conversation tags |
| `POST` | `/api/chat/:chatId/report` | Protected | Report chat |
| `POST` | `/api/chat/:chatId/block` | Protected | Block participant |
| `DELETE` | `/api/chat/:chatId/block` | Protected | Unblock (restricted to `chat.blockedBy`) |
| `PUT` | `/api/chat/messages/:msgId` | Protected | Edit message & sync `chat.lastMessage` |
| `DELETE` | `/api/chat/messages/:msgId` | Protected | Delete message & sync `chat.lastMessage` |
| `POST` | `/api/chat/messages/:msgId/react` | Protected | Toggle emoji reaction (participant-checked) |

---

## AI Study Hub (`/api/ai`) — All Protected

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/ai/status` | Gemini key pool health metadata |
| `POST` | `/api/ai/summarize` | Summarize study text |
| `POST` | `/api/ai/pdf/upload` | Upload PDF into bounded in-memory RAG store |
| `GET` | `/api/ai/pdf/list` | List uploaded PDFs for caller |
| `POST` | `/api/ai/pdf/chat` | Query uploaded PDF content |
| `DELETE` | `/api/ai/pdf/:pdfId` | Remove PDF from session store |
| `POST` | `/api/ai/quiz/generate` | Generate quiz JSON (`1–20` questions) |
| `POST` | `/api/ai/quiz/evaluate` | Evaluate submitted quiz answers |
| `POST` | `/api/ai/doubt` | Doubt solver (SSE streaming) |
| `POST` | `/api/ai/explain-code` | Explain code snippets |
| `POST` | `/api/ai/roadmap` | Generate learning roadmap |
| `POST` | `/api/ai/interview-prep` | Interview preparation assistant |
| `POST` | `/api/ai/chat-stream` | Streaming AI chat (summarize / explain / roadmap) |
| `POST` | `/api/ai/chats` | Save serialized AI chat session |
| `GET` | `/api/ai/chats` | List saved AI chat sessions |
| `GET` | `/api/ai/chats/:chatId` | Retrieve specific saved AI chat |

---

## Banners (`/api/banners`) & Email (`/api/email`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/banners/active` | Protected | Cached active banners targeting `all`, `new`/`old`, or specific user |
| `GET` | `/api/email/unsubscribe` | Public | Unsubscribe user from promotional emails |
| `POST` | `/api/email/contact` | Public | Submit contact form (HTML-escaped) |
| `POST` | `/api/email/campaign` | Admin | Send email campaign |
| `GET` | `/api/email/logs` | Admin | Paginated email logs |
| `GET` | `/api/email/stats` | Admin | Email delivery stats |
| `POST` | `/api/email/test` | Admin | Send diagnostic test email |

---

## Admin (`/api/admin`) — All Protected + Admin Role

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/admin/dashboard` | Aggregated platform stats, `pendingNotesCount`, `openReportsCount` |
| `POST` | `/api/admin/bulk-upload` | Batch upload up to 500 PDFs with `Set`-based duplicate detection & `insertMany` |
| `POST` | `/api/admin/check-duplicates` | Rate-limited batch SHA-256 duplicate check |
| `GET` | `/api/admin/users` | Paginated, escaped-regex user listing |
| `GET` | `/api/admin/users/:id/purchases` | User's purchase history |
| `PATCH` | `/api/admin/users/:id/block` | Block/unblock user (prevents blocking self or admin; invalidates `userCache`) |
| `PATCH` | `/api/admin/users/:id/role` | Change user role (invalidates `userCache` & `chat-meta`) |
| `DELETE` | `/api/admin/users/:id` | Delete non-admin user |
| `POST` | `/api/admin/users/:id/force-reset` | Trigger OTP-based password reset email |
| `GET` | `/api/admin/notes` | List notes by moderation status/search |
| `PATCH` | `/api/admin/notes/:id/moderate` | Approve or reject note (invalidates notes cache) |
| `DELETE` | `/api/admin/notes/:id` | Delete note with review/question cascade |
| `GET` | `/api/admin/chats` | List live chats |
| `GET` | `/api/admin/chats/:id/messages` | Inspect chat messages |
| `DELETE` | `/api/admin/chats/:id` | Delete chat |
| `GET` | `/api/admin/transactions` | List recent transactions |
| `GET` | `/api/admin/withdrawals` | List payout requests |
| `PATCH` | `/api/admin/withdrawals/:id` | Approve/reject withdrawal (atomic refund on reject) |
| `GET` | `/api/admin/reports` | List abuse reports |
| `PATCH` | `/api/admin/reports/:id` | Moderate report status |
| `GET` | `/api/admin/contacts` | List contact form submissions |
| `POST` | `/api/admin/contacts/:id/reply` | Email reply to contact submission |
| `GET` | `/api/admin/settings` | Read platform settings |
| `PUT` | `/api/admin/settings` | Update allow-listed bounded platform settings |
| `GET` | `/api/admin/email/stats` | Email metrics |
| `GET` | `/api/admin/email/logs` | Email logs |
| `POST` | `/api/admin/email/campaign` | Send marketing campaign |
| `POST` | `/api/admin/email/test` | Send test email |
| `POST` | `/api/admin/banners` | Create broadcast banner |
| `GET` | `/api/admin/banners` | List all banners |
| `DELETE` | `/api/admin/banners/:id` | Delete banner |
| `PATCH` | `/api/admin/banners/:id/toggle` | Toggle banner active state |
