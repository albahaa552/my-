# Supabase Auth setup

The homepage is public. `account.html` is a protected client route: it validates the current Supabase user and redirects signed-out visitors to the homepage. The browser uses only the project's publishable key.

## Configure the project

1. Create or select a Supabase project and enable **Authentication → Sign In / Providers → Email**.
2. In **Project Settings → API**, copy the Project URL and publishable key into `supabase-config.js`.
3. In **Authentication → URL Configuration**, add the app's deployed origin to **Site URL** and **Redirect URLs**. For local development, allow the origin used by your local static server (for example `http://localhost:5500/**`).
4. Serve this directory over HTTP(S); browser module imports and Supabase Auth redirects do not work reliably from `file://`.

Email/password signup and login are wired into the homepage modal. If email confirmation is enabled, new users see a confirmation message and can sign in after confirming their address.

The existing Express API in `backend/src/server.ts` still uses its own JWT and `users` table. This client route guard does not authenticate that API. To protect API data with Supabase sessions, the backend must also be migrated to verify Supabase JWTs and map Supabase user IDs to its application profiles; that migration needs the connected project's URL and a decision on how existing accounts map. Never treat a browser-only route guard as authorization for sensitive data.
