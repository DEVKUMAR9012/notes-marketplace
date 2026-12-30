# Troubleshooting

Common issues encountered when developing or deploying **NotesHere**, with exact fixes.

---

## Backend Issues

### `ERROR: JWT_SECRET missing in .env`
**Cause:** `backend/.env` is missing or does not define `JWT_SECRET`.  
**Fix:** Copy `backend/.env.example` to `backend/.env` and generate a strong secret:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Redis Connection Errors / Port `6379` Refused
**Cause:** `REDIS_URI` is configured in `.env`, but no Redis server is running locally.  
**Fix:** Leave `REDIS_URI` unset (or commented out) in local development. Socket.IO falls back to the in-memory adapter automatically.

### `Path collision at sellerProfile.upiId`
**Cause:** Older commits projected both `sellerProfile` and `+sellerProfile.upiId` in the same Mongoose `.select()` call.  
**Fix:** Pull the latest `main` (`sellerController.js` explicitly projects each nested field separately).

### `ETIMEDOUT` Connecting to MongoDB Atlas
**Cause:** Temporary network drop, VPN/firewall blocking port `27017`, or IP not allow-listed in MongoDB Atlas Network Access.  
**Fix:** Verify your current IP is permitted in Atlas Network Access and confirm `MONGO_URI` is valid.

### `GEMINI_KEY_01` Warning on Startup
**Cause:** No Gemini API keys are set in `backend/.env`.  
**Fix:** Only required if testing `/api/ai/*`. Add `GEMINI_API_KEY` or `GEMINI_KEY_01` in `backend/.env`. Tests do not require real keys.

### Render Backend Cold Start / Temporary `503`
**Cause:** Free-tier Render instances spin down after inactivity and take a short time to wake on the first request.  
**Fix:** Retry `/api/health` after 30–60s, or confirm Render environment variables match [`docs/DEPLOYMENT.md`](DEPLOYMENT.md). Note that the live backend URL is `https://notes-marketplace-hcwy.onrender.com`.

---

## Frontend Issues

### `CI=true npm run build` Fails on Warnings
**Cause:** Create React App treats ESLint warnings as errors when `CI=true` (same behavior as Vercel).  
**Fix:** Resolve the reported unused imports/variables or hook dependencies. If stale diagnostics persist after deleting imports, clear ESLint cache:
```bash
rm -rf frontend/node_modules/.cache/.eslintcache
```
*(PowerShell: `Remove-Item frontend\node_modules\.cache\.eslintcache -ErrorAction SilentlyContinue`)*

### PDF Previews Fail Offline or From CDN
**Cause:** Older code pointed `pdfjs-dist` worker at `unpkg.com`.  
**Fix:** Ensure `frontend/public/pdf.worker.min.mjs` is present (matches `pdfjs-dist@5.5.207`). Current code uses `/pdf.worker.min.mjs`.

### Google Sign-In Button Doesn't Render or Shows Origin Error
**Cause:** `REACT_APP_GOOGLE_CLIENT_ID` is missing, does not match backend `GOOGLE_CLIENT_ID`, or the current origin isn't allow-listed in Google Cloud Console.  
**Fix:** Set matching IDs in both `.env` files and add `http://localhost:3000` and `https://www.noteshere.site` under **Authorized JavaScript origins**.

### `/profile` Stuck Loading
**Cause:** Large upload libraries (300+ notes) previously bypassed caching and triggered an extra Atlas aggregation.  
**Fix:** Latest code caches `/api/profile/me` with SWR + single-flight (`15s` timeout) and displays a **Retry** button on failure.

### Refreshing `/explorer` Returns `404` in Static Hosting
**Cause:** Missing SPA rewrite fallback to `index.html`.  
**Fix:** Configure your host (Vercel/Netlify/Nginx) to rewrite unknown non-asset paths to `/index.html`.
