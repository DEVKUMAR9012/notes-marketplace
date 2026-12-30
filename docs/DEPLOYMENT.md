# Deployment Guide

NotesHere uses a split deployment: the React SPA is hosted on **Vercel** (`https://www.noteshere.site/`) and the Express + Socket.IO API is hosted on **Render** (`https://notes-marketplace-hcwy.onrender.com`).

> Do not enable automated production deployments from untrusted forks or unreviewed PRs.

---

## 1. Backend Deployment (Render)

| Setting | Value |
|---|---|
| Root Directory | `backend` |
| Build Command | `npm ci` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Node Version | `22` |

### Required Backend Environment Variables

- `NODE_ENV=production`
- `PORT` (provided by Render automatically)
- `MONGO_URI` (MongoDB Atlas URI with least-privilege DB user and strong password)
- `JWT_SECRET` (64+ random hex characters)
- `FRONTEND_URL=https://www.noteshere.site`
- `BACKEND_URL=https://notes-marketplace-hcwy.onrender.com` *(keep synchronized with actual Render service URL)*
- `GOOGLE_CLIENT_ID`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `RAZORPAY_KEY_ID`, `RAZORPAY_SECRET`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `FROM_NAME`, `FROM_EMAIL`
- `GEMINI_KEY_01` (and optional `GEMINI_KEY_02..10`)

### Scaling Notes

- Leave `ENABLE_CLUSTER=false` on small/free-tier instances to avoid exceeding memory limits.
- Leave `REDIS_URI` unset on a single instance; configure managed Redis when scaling to multiple Render instances so Socket.IO broadcasts stay synchronized.
- `backend/keep-alive.js` is available if you want an external 10-minute ping against `BACKEND_URL/api/health` to reduce free-tier cold starts.

---

## 2. Frontend Deployment (Vercel)

| Setting | Value |
|---|---|
| Framework Preset | Create React App |
| Root Directory | `frontend` |
| Build Command | `npm run build` *(Vercel sets `CI=true` by default—warnings fail builds)* |
| Output Directory | `build` |

### Frontend Environment Variables

- `REACT_APP_API_URL=https://notes-marketplace-hcwy.onrender.com`
- `REACT_APP_GOOGLE_CLIENT_ID=<same OAuth Web Client ID as backend>`

Ensure SPA fallback rewrites route all paths (e.g. `/explorer`, `/register`, `/note/:id/preview`) to `/index.html`.

---

## 3. Third-Party Checklist

- **Google Cloud Console (OAuth 2.0):** Add `https://www.noteshere.site`, `https://noteshere.site`, and `http://localhost:3000` under **Authorized JavaScript origins**.
- **MongoDB Atlas:** Restrict Network Access appropriately and rotate DB credentials periodically.
- **CORS (`backend/server.js`):** Allows `localhost:3000`, `localhost:3001`, `https://noteshere.site`, `https://www.noteshere.site`, and `process.env.FRONTEND_URL`.
- **Razorpay:** Use Test Mode keys (`rzp_test_...`) in staging/dev; only switch to Live keys after verifying webhook/signature flows and tax/compliance requirements.

---

## 4. Post-Deploy Verification

```bash
curl https://notes-marketplace-hcwy.onrender.com/api/health
```

Confirm:
- HTTP `200`
- `"dbConnected": true`
- `Content-Encoding: br` (or `gzip`) on compressed responses like `/api/notes?page=1&limit=12`
- `X-Cache: MISS` → `X-Cache: HIT` on consecutive public GET calls
- Frontend loads without CORS or 401 redirect loops on `https://www.noteshere.site/`
