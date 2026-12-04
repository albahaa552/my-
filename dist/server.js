import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import pg from 'pg';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { buildJobSearch } from './job-search.js';
const env = z.object({
    PORT: z.coerce.number().default(3000), DATABASE_URL: z.string().min(1), JWT_SECRET: z.string().min(32),
    WEB_ORIGIN: z.string().url(), S3_REGION: z.string().default('me-south-1'), S3_BUCKET: z.string().min(1),
    RAPIDAPI_KEY: z.string().optional(),
    S3_ENDPOINT: z.string().optional(), S3_ACCESS_KEY_ID: z.string().optional(), S3_SECRET_ACCESS_KEY: z.string().optional(),
    UPLOAD_MAX_BYTES: z.coerce.number().int().positive().max(5242880).default(5242880), NODE_ENV: z.string().default('development')
}).parse(process.env);
const pool = new pg.Pool({ connectionString: env.DATABASE_URL, ssl: env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : undefined });
const s3 = new S3Client({ region: env.S3_REGION, ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}), ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY ? { credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } } : {}) });
const jwtKey = new TextEncoder().encode(env.JWT_SECRET);
const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: env.WEB_ORIGIN, credentials: true, methods: ['GET', 'POST', 'PATCH'] }));
app.use(express.json({ limit: '100kb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const asyncRoute = (fn) => (req, res, next) => { void fn(req, res).catch(next); };
const audit = (actor, action, type, id) => pool.query('INSERT INTO audit_events(actor_user_id,action,resource_type,resource_id) VALUES($1,$2,$3,$4)', [actor, action, type, id ?? null]);
const requireAuth = async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) {
        res.status(401).json({ error: 'unauthorized' });
        return;
    }
    try {
        const { payload } = await jwtVerify(token, jwtKey, { issuer: 'masar-api', audience: 'masar-web' });
        const id = String(payload.sub ?? '');
        const { rows } = await pool.query('SELECT id,email,role FROM users WHERE id=$1 AND is_active=true', [id]);
        if (!rows[0]) {
            res.status(401).json({ error: 'unauthorized' });
            return;
        }
        req.user = rows[0];
        next();
    }
    catch (error) {
        if (error && typeof error === 'object' && 'code' in error) {
            next(error);
            return;
        }
        res.status(401).json({ error: 'unauthorized' });
    }
};
const role = (...roles) => (req, res, next) => req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'forbidden' });
async function tokenFor(user) { return new SignJWT({ role: user.role }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuer('masar-api').setAudience('masar-web').setIssuedAt().setExpirationTime('15m').sign(jwtKey); }
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/register', authLimit, asyncRoute(async (req, res) => {
    const body = z.object({ email: z.string().email().max(254), password: z.string().min(12).max(128).refine(p => Buffer.byteLength(p, 'utf8') <= 72, 'Password is too long'), fullName: z.string().trim().min(2).max(120) }).parse(req.body);
    const email = body.email.toLowerCase();
    const hash = await bcrypt.hash(body.password, 12);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query("INSERT INTO users(email,password_hash,role) VALUES($1,$2,'job_seeker') RETURNING id,email,role", [email, hash]);
        await client.query('INSERT INTO job_seeker_profiles(user_id,full_name) VALUES($1,$2)', [rows[0].id, body.fullName]);
        await client.query('COMMIT');
        const user = rows[0];
        await audit(user.id, 'auth.register', 'user', user.id);
        res.status(201).json({ user: { id: user.id, email: user.email, role: user.role }, accessToken: await tokenFor(user), expiresIn: 900 });
    }
    catch (e) {
        await client.query('ROLLBACK');
        throw e;
    }
    finally {
        client.release();
    }
}));
app.post('/api/auth/login', authLimit, asyncRoute(async (req, res) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1).max(128).refine(p => Buffer.byteLength(p, 'utf8') <= 72, 'Password is too long') }).parse(req.body);
    const { rows } = await pool.query('SELECT id,email,password_hash,role FROM users WHERE email=$1 AND is_active=true', [body.email.toLowerCase()]);
    const valid = rows[0] && await bcrypt.compare(body.password, rows[0].password_hash);
    if (!valid) {
        res.status(401).json({ error: 'invalid_credentials' });
        return;
    }
    const user = rows[0];
    await audit(user.id, 'auth.login', 'user', user.id);
    res.json({ user: { id: user.id, email: user.email, role: user.role }, accessToken: await tokenFor(user), expiresIn: 900 });
}));
app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));
app.get('/api/jobs', asyncRoute(async (req, res) => {
    const q = z.object({ q: z.string().max(120).optional(), city: z.string().max(80).optional(), category: z.string().max(80).optional(), minSalary: z.coerce.number().int().min(0).optional(), experience: z.enum(['entry', 'mid', 'senior']).optional(), gender: z.enum(['رجال', 'نساء']).optional(), type: z.enum(['دوام كامل', 'دوام جزئي', 'عن بعد', 'عقد مؤقت']).optional(), sort: z.enum(['recent', 'salary']).default('recent'), limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    const built = buildJobSearch(q);
    const { rows } = await pool.query(built.sql, built.values);
    res.json({ jobs: rows, count: rows.length, limit: q.limit, offset: q.offset });
}));
app.get('/api/jobs/search', asyncRoute(async (req, res) => {
    const query = z.object({ q: z.string().trim().max(120).optional(), city: z.string().trim().max(80).optional(), category: z.string().trim().max(80).optional(), datePosted: z.enum(['all', 'today', '3days', 'week', 'month']).default('week'), page: z.coerce.number().int().min(1).max(10).default(1) }).parse(req.query);
    if (!env.RAPIDAPI_KEY?.trim()) {
        res.status(503).json({ error: 'job_search_not_configured' });
        return;
    }
    const terms = [query.q, query.category, query.city].filter(Boolean);
    const upstream = new URL('https://jsearch.p.rapidapi.com/search');
    upstream.searchParams.set('query', terms.length ? `${terms.join(' ')} jobs in Saudi Arabia` : 'jobs in Saudi Arabia');
    upstream.searchParams.set('country', 'sa');
    upstream.searchParams.set('language', 'ar');
    upstream.searchParams.set('date_posted', query.datePosted);
    upstream.searchParams.set('page', String(query.page));
    upstream.searchParams.set('num_pages', '1');
    let response;
    try {
        response = await fetch(upstream, { headers: { 'X-RapidAPI-Key': env.RAPIDAPI_KEY, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' }, signal: AbortSignal.timeout(12_000) });
    }
    catch {
        res.status(502).json({ error: 'job_search_unavailable' });
        return;
    }
    if (!response.ok) {
        res.status(502).json({ error: response.status === 429 ? 'job_search_rate_limited' : 'job_search_unavailable' });
        return;
    }
    const payload = await response.json();
    const records = z.object({ data: z.array(z.record(z.string(), z.unknown())).default([]) }).safeParse(payload);
    if (!records.success) {
        res.status(502).json({ error: 'job_search_invalid_response' });
        return;
    }
    const jobs = records.data.data.map(job => ({
        id: String(job.job_id ?? ''), title: String(job.job_title ?? 'وظيفة شاغرة'),
        company: String(job.employer_name ?? 'شركة غير محددة'),
        city: [job.job_city, job.job_state].filter((part) => typeof part === 'string' && Boolean(part)).join('، ') || String(job.job_country ?? 'السعودية'),
        postedAt: String(job.job_posted_at_datetime_utc ?? job.job_posted_at ?? ''),
        applyUrl: typeof job.job_apply_link === 'string' ? job.job_apply_link : '',
        type: typeof job.job_employment_type === 'string' ? job.job_employment_type : '',
    })).filter(job => job.applyUrl && /^https:\/\//i.test(job.applyUrl));
    res.json({ jobs, count: jobs.length, page: query.page });
}));
app.post('/api/jobs', requireAuth, role('employer'), asyncRoute(async (req, res) => {
    const b = z.object({ title: z.string().trim().min(2).max(160), description: z.string().trim().min(20).max(12000), city: z.string().trim().min(2).max(80), category: z.string().trim().min(2).max(80), type: z.enum(['دوام كامل', 'دوام جزئي', 'عن بعد', 'عقد مؤقت']), salaryMin: z.number().int().min(0).optional(), salaryMax: z.number().int().min(0).optional(), experience: z.enum(['entry', 'mid', 'senior']), gender: z.enum(['الجميع', 'رجال', 'نساء']).default('الجميع'), status: z.enum(['draft', 'published']).default('draft') }).parse(req.body);
    if (b.salaryMin && b.salaryMax && b.salaryMax < b.salaryMin) {
        res.status(400).json({ error: 'invalid_salary_range' });
        return;
    }
    const { rows: owners } = await pool.query('SELECT id FROM employers WHERE owner_user_id=$1 LIMIT 1', [req.user.id]);
    if (!owners[0]) {
        res.status(403).json({ error: 'employer_profile_required' });
        return;
    }
    const { rows } = await pool.query('INSERT INTO jobs(employer_id,title,description,city,category,employment_type,salary_min,salary_max,experience_level,gender,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *', [owners[0]?.id, b.title, b.description, b.city, b.category, b.type, b.salaryMin ?? null, b.salaryMax ?? null, b.experience, b.gender, b.status]);
    await audit(req.user.id, 'job.create', 'job', rows[0].id);
    res.status(201).json({ job: rows[0] });
}));
app.post('/api/jobs/:jobId/applications', requireAuth, role('job_seeker'), asyncRoute(async (req, res) => {
    const b = z.object({ resumeId: z.string().uuid().optional(), coverLetter: z.string().max(4000).optional() }).parse(req.body);
    if (b.resumeId) {
        const own = await pool.query("SELECT id FROM resumes WHERE id=$1 AND owner_user_id=$2 AND scan_state='clean'", [b.resumeId, req.user.id]);
        if (!own.rowCount) {
            res.status(400).json({ error: 'resume_unavailable' });
            return;
        }
    }
    const { rows } = await pool.query("INSERT INTO applications(job_id,applicant_user_id,resume_id,cover_letter) SELECT id,$2,$3,$4 FROM jobs WHERE id=$1 AND status='published' RETURNING id,job_id,status,created_at", [req.params.jobId, req.user.id, b.resumeId ?? null, b.coverLetter ?? null]);
    if (!rows[0]) {
        res.status(404).json({ error: 'job_not_found' });
        return;
    }
    await audit(req.user.id, 'application.create', 'application', rows[0].id);
    res.status(201).json({ application: rows[0] });
}));
app.get('/api/applications', requireAuth, asyncRoute(async (req, res) => {
    const isEmployer = req.user.role === 'employer';
    const sql = isEmployer ? 'SELECT a.id,a.status,a.created_at,j.id AS job_id,j.title FROM applications a JOIN jobs j ON j.id=a.job_id JOIN employers e ON e.id=j.employer_id WHERE e.owner_user_id=$1 ORDER BY a.created_at DESC' : req.user.role === 'admin' ? 'SELECT id,status,created_at,job_id,applicant_user_id FROM applications ORDER BY created_at DESC LIMIT 500' : 'SELECT a.id,a.status,a.created_at,j.id AS job_id,j.title FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.applicant_user_id=$1 ORDER BY a.created_at DESC';
    const { rows } = await pool.query(sql, [req.user.id]);
    res.json({ applications: rows });
}));
app.get('/api/employer/candidates/:applicationId/resume', requireAuth, role('employer', 'admin'), asyncRoute(async (req, res) => {
    const { rows } = await pool.query("SELECT r.object_key,r.original_name FROM applications a JOIN jobs j ON j.id=a.job_id JOIN employers e ON e.id=j.employer_id JOIN resumes r ON r.id=a.resume_id WHERE a.id=$1 AND r.scan_state='clean' AND (e.owner_user_id=$2 OR $3='admin')", [req.params.applicationId, req.user.id, req.user.role]);
    if (!rows[0]) {
        res.status(404).json({ error: 'resume_unavailable' });
        return;
    }
    const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: rows[0].object_key, ResponseContentDisposition: `attachment; filename="${rows[0].original_name.replace(/["\\\r\n]/g, '_')}"` }), { expiresIn: 60 });
    res.json({ url, expiresIn: 60, filename: rows[0].original_name });
}));
app.post('/api/resumes/upload-url', requireAuth, role('job_seeker'), asyncRoute(async (req, res) => {
    const b = z.object({ filename: z.string().trim().min(1).max(180), mimeType: z.enum(['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']), sizeBytes: z.number().int().min(1).max(env.UPLOAD_MAX_BYTES) }).parse(req.body);
    const ext = { 'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' }[b.mimeType];
    const id = randomUUID(), key = `quarantine/${req.user.id}/${id}.${ext}`;
    await pool.query('INSERT INTO resumes(id,owner_user_id,object_key,original_name,mime_type,size_bytes) VALUES($1,$2,$3,$4,$5,$6)', [id, req.user.id, key, b.filename, b.mimeType, b.sizeBytes]);
    const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, ContentType: b.mimeType, ContentLength: b.sizeBytes, Metadata: { 'resume-id': id } }), { expiresIn: 300 });
    await audit(req.user.id, 'resume.upload_initiated', 'resume', id);
    res.status(201).json({ resumeId: id, uploadUrl: url, expiresIn: 300, scanState: 'pending' });
}));
app.use((err, _req, res, _next) => {
    if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'invalid_request', details: err.issues.map(i => ({ path: i.path, message: i.message })) });
        return;
    }
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
        res.status(409).json({ error: 'already_exists' });
        return;
    }
    console.error('request_failed', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'internal_error' });
});
app.listen(env.PORT, () => console.log(`Masar API listening on ${env.PORT}`));
