# Masar API

TypeScript/Express backend for the existing Arabic job-search interface. It implements the visible job filters and the security diagram's API, role checks, private resume storage, audit events, and short-lived credentials.

## Run locally

1. Install Node.js 20+ and PostgreSQL 15+.
2. Copy `.env.example` to `.env`, set a random `JWT_SECRET` of at least 32 characters, the database connection, a private S3-compatible bucket, and `RAPIDAPI_KEY` from your RapidAPI JSearch subscription.
3. From this directory run `npm install`, then `npm run db:migrate`, then `npm run dev`.
4. Serve the frontend on the configured `WEB_ORIGIN`. Its JSearch client calls `http://localhost:3000/api`; set `window.MASAR_API_BASE_URL` before `app.js` when deploying the API elsewhere.

## Routes

- `GET /api/jobs`: public search and filters (`q`, `city`, `category`, `minSalary`, `experience`, `gender`, `type`, `sort`, `limit`, `offset`).
- `GET /api/jobs/search`: JSearch via RapidAPI (`q`, `city`, `category`, `datePosted` = `today`, `3days`, `week`, `month`, or `all`, `page`). The RapidAPI key stays on the server.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`.
- `POST /api/jobs`: provisioned employer creates a draft/published job.
- `POST /api/jobs/:jobId/applications`, `GET /api/applications`.
- `POST /api/resumes/upload-url`: issues a 5-minute upload URL into a private quarantine prefix.
- `GET /api/employer/candidates/:applicationId/resume`: employer scoped, short-lived access after clean scan.

All authenticated routes take a short-lived `Authorization: Bearer` token. Public employer registration is deliberately absent; an admin must provision employer accounts. The API never accepts a role from registration input.

## Security work before production

The bucket must stay private and uploads must be scanned by an AV worker. The worker should validate file signatures, set `resumes.scan_state` to `clean` only after success, and move blocked files out of reach. Configure TLS, a production secret manager, database backups, log retention/redaction, alerting, and MFA for admin accounts at deployment. The app limits MIME types, declared size, and signs the declared content length; object storage must also enforce upload size/content-type and CORS constraints. Keep frontend and API origins explicit.

## Verification

Run `npm test` to compile TypeScript and execute the SQL search-builder unit tests. Database-backed route tests require a configured PostgreSQL database and private S3-compatible storage.

The provided folder has no TypeScript logical-schema file; this implementation infers entities from the UI and `security-architecture.svg`. Align this migration with the missing schema before applying it to an existing production database.
