CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE account_role AS ENUM ('job_seeker', 'employer', 'admin');
CREATE TYPE job_status AS ENUM ('draft', 'published', 'closed');
CREATE TYPE application_status AS ENUM ('submitted', 'reviewing', 'shortlisted', 'rejected', 'accepted');
CREATE TYPE scan_status AS ENUM ('pending', 'clean', 'blocked');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role account_role NOT NULL DEFAULT 'job_seeker',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE job_seeker_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '', city text, phone text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL, description text, website text, verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employer_id uuid NOT NULL REFERENCES employers(id),
  title text NOT NULL, description text NOT NULL, city text NOT NULL,
  category text NOT NULL, employment_type text NOT NULL CHECK (employment_type IN ('دوام كامل','دوام جزئي','عن بعد','عقد مؤقت')),
  salary_min integer CHECK (salary_min IS NULL OR salary_min >= 0), salary_max integer CHECK (salary_max IS NULL OR salary_max >= salary_min),
  experience_level text NOT NULL CHECK (experience_level IN ('entry','mid','senior')),
  gender text NOT NULL DEFAULT 'الجميع' CHECK (gender IN ('الجميع','رجال','نساء')),
  status job_status NOT NULL DEFAULT 'draft', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_search_idx ON jobs(status, city, category, created_at DESC);
CREATE TABLE resumes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE, original_name text NOT NULL, mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880), scan_state scan_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_id uuid NOT NULL REFERENCES jobs(id),
  applicant_user_id uuid NOT NULL REFERENCES users(id), resume_id uuid REFERENCES resumes(id),
  cover_letter text, status application_status NOT NULL DEFAULT 'submitted', created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(job_id, applicant_user_id)
);
CREATE TABLE job_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query text, city text, category text, min_salary integer, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (
  id bigserial PRIMARY KEY, actor_user_id uuid REFERENCES users(id), action text NOT NULL,
  resource_type text NOT NULL, resource_id text, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);

-- The API uses a restricted database account. Never expose DATABASE_URL or storage credentials to the browser.
