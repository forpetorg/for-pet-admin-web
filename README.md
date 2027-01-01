# Forpet Admin Web Portal

Zero-build web console for reviewing and approving provider listings, inspecting private verification proofs, managing bookings, resolving support tickets, moderating community posts, viewing audit logs, and toggling global app controls.

## Quick Setup (2 minutes)

1. Open `Firebase Console` → `Project settings` → `Your apps` → add a **Web app** (if you don't have one yet).
2. Copy its `firebaseConfig` (`apiKey`, `appId`, etc.) into `admin-web/app.js`.
3. Add your admin web domain (e.g., `http://localhost:3000` or your hosted URL):
   - In **Firebase Console → Authentication → Settings → Authorized domains**
   - In **Render → `forpet-api` → Environment → `ALLOWED_ORIGINS`** (comma-separated)
4. Run locally:
   ```bash
   npx serve admin-web -l 3000
   ```
5. Sign in with a Firebase Auth account that has:
   - `email_verified: true`
   - `admin: true` or `staff: true` custom claim (grant via `node server/dist/grantAdmin.js <email> --role=admin`).

## Security Notes
- Never commit service account keys or admin passwords to `admin-web/`.
- The web config `apiKey` is safe for client apps when locked down by Authorized Domains and HTTP referrer restrictions in Google Cloud Console.
- All mutations go through `https://forpet-api-gnxb.onrender.com/api/*` and are re-verified server-side for `email_verified` + `admin`/`staff` custom claims.
