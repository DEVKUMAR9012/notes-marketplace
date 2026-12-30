# Installation Guide

Follow these steps to run **NotesHere** locally on Windows (PowerShell), macOS, or Linux.

---

## 1. Prerequisites

- **Node.js `22.x`** (Node 20+ minimum for `node:test`; verified locally on `v22.16.0`)
- **npm `10.x`** (verified on `10.9.2`)
- **Git**
- **MongoDB** (local MongoDB Community Server or a free MongoDB Atlas cluster)

Verify versions:

```bash
node -v
npm -v
git --version
```

---

## 2. Clone & Install

```bash
git clone https://github.com/DEVKUMAR9012/notes-marketplace.git
cd notes-marketplace

# Install backend dependencies
cd backend
npm ci

# Install frontend dependencies
cd ../frontend
npm ci
```

---

## 3. Configure Environment Variables

### macOS / Linux

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

### Windows PowerShell

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

### Minimum Variables to Boot Locally

In **`backend/.env`**:
- `MONGO_URI` — Your local or Atlas MongoDB connection string
- `JWT_SECRET` — Generate with:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- `PORT=5000`
- `FRONTEND_URL=http://localhost:3000`

In **`frontend/.env`**:
- `REACT_APP_API_URL=http://localhost:5000`

### Optional Feature Variables

| Feature | Required Env Vars |
|---|---|
| Google Sign-In | `GOOGLE_CLIENT_ID` (backend) + `REACT_APP_GOOGLE_CLIENT_ID` (frontend); add `http://localhost:3000` in Google Cloud Console Authorized JavaScript Origins |
| File Uploads (PDFs/Images) | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` |
| Paid Checkout (Test Mode) | `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_SECRET` |
| OTP & Notifications | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `FROM_NAME`, `FROM_EMAIL` |
| AI Study Hub | `GEMINI_API_KEY` or `GEMINI_KEY_01` … `GEMINI_KEY_10` |
| Multi-node Socket.IO Scaling | `REDIS_URI` (leave unset for single-process local dev) |
| Node Clustering | `ENABLE_CLUSTER=true` (leave `false` locally) |

---

## 4. Run Backend & Frontend

Open two terminals:

**Terminal 1 — Backend (`http://localhost:5000`)**

```bash
cd backend
npm run dev
```

Confirm health check:

```bash
curl http://localhost:5000/api/health
```

Expected response includes `"status":"OK"` and `"dbConnected":true`.

**Terminal 2 — Frontend (`http://localhost:3000`)**

```bash
cd frontend
npm start
```

---

## 5. Run Tests & Checks

```bash
# Backend syntax + unit/integration tests (isolated, no DB required)
cd backend
npm run check
npm test

# Frontend unit tests + strict build
cd ../frontend
CI=true npm test -- --watchAll=false
CI=true npm run build

# Documentation link verification (from repo root)
cd ..
node scripts/check-docs-links.js
```

---

## 6. Promoting a Local Admin Account (Optional)

Register a normal account first, then grant `admin` role explicitly via CLI:

```bash
cd backend
node makeAdmin.js your-local-email@example.com
```
