const allowedDates = new Set(['all', 'today', '3days', 'week', 'month']);
const allowedTypes = new Set(['دوام كامل', 'دوام جزئي', 'عن بعد', 'عقد مؤقت']);
const json = (statusCode, body, headers = {}) => new Response(JSON.stringify(body), {
  status: statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

function monthlySalary(job) {
  const currency = String(job.job_salary_currency ?? '').toUpperCase();
  if (currency && currency !== 'SAR') return null;
  const period = String(job.job_salary_period ?? '').toUpperCase();
  const amount = finite(job.job_max_salary) ?? finite(job.job_min_salary);
  if (amount === null) return null;
  if (period === 'YEARLY' || period === 'ANNUALLY') return Math.round(amount / 12);
  if (period === 'MONTHLY') return Math.round(amount);
  return null;
}

function salaryLabel(job) {
  const currency = String(job.job_salary_currency ?? '').toUpperCase();
  const period = String(job.job_salary_period ?? '').toUpperCase();
  const min = finite(job.job_min_salary), max = finite(job.job_max_salary);
  if ((currency && currency !== 'SAR') || !['MONTHLY', 'YEARLY', 'ANNUALLY'].includes(period) || (min === null && max === null)) return 'الراتب غير محدد';
  const divisor = period === 'MONTHLY' ? 1 : 12;
  const fmt = amount => new Intl.NumberFormat('ar-SA-u-nu-latn').format(Math.round(amount / divisor));
  const range = min !== null && max !== null ? `${fmt(min)} – ${fmt(max)}` : fmt(max ?? min);
  return `${range} ريال شهريًا`;
}

function jobType(job) {
  if (job.job_is_remote === true) return 'عن بعد';
  const type = String(job.job_employment_type ?? '').toUpperCase();
  if (type.includes('PART')) return 'دوام جزئي';
  if (type.includes('CONTRACT') || type.includes('TEMP')) return 'عقد مؤقت';
  if (type.includes('FULL')) return 'دوام كامل';
  return '';
}

function experienceLevel(job) {
  const required = job.job_required_experience;
  if (!required || typeof required !== 'object') return null;
  if (required.no_experience_required === true) return 'entry';
  const months = Number(required.required_experience_in_months);
  if (!Number.isFinite(months) || months < 0) return null;
  if (months <= 24) return 'entry';
  if (months <= 60) return 'mid';
  return 'senior';
}

function sourceName(job) {
  try {
    const host = new URL(job.job_apply_link).hostname.replace(/^(www|sa)\\./i, '').toLowerCase();
    const names = { 'sabbar.com': 'صبّار', 'linkedin.com': 'LinkedIn', 'indeed.com': 'Indeed', 'bayt.com': 'بيت.كوم' };
    return names[host] || text(job.job_publisher, 80) || host;
  } catch { return text(job.job_publisher, 80) || 'منصة التوظيف'; }
}

function canonicalJobCity(value) {
  const city = String(value ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (/makkah|mecca|مكة/.test(city)) return 'Makkah';
  if (/jeddah|جدة/.test(city)) return 'Jeddah';
  if (/ta.?if|الطائف|طائف/.test(city)) return 'Taif';
  return null;
}

function normalize(job) {
  const experience = experienceLevel(job);
  const experienceText = experience === 'entry' ? 'مبتدئ (0–2 سنة)' : experience === 'mid' ? 'متوسط (2–5 سنوات)' : experience === 'senior' ? 'خبرة 5+ سنوات' : 'الخبرة غير محددة';
  const city = [job.job_city, job.job_state].filter(part => typeof part === 'string' && part.trim()).join('، ') || 'السعودية';
  return {
    id: String(job.job_id ?? ''),
    title: text(job.job_title, 180) || 'وظيفة شاغرة',
    company: text(job.employer_name, 160) || 'شركة غير محددة',
    city,
    postedAt: String(job.job_posted_at_datetime_utc ?? job.job_posted_at ?? ''),
    applyUrl: typeof job.job_apply_link === 'string' ? job.job_apply_link : '',
    source: sourceName(job),
    type: jobType(job),
    salary: monthlySalary(job),
    salaryText: salaryLabel(job),
    experience,
    experienceText,
  };
}

export default async request => {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { allow: 'GET' });
  const key = process.env.RAPIDAPI_KEY?.trim();
  if (!key || key.startsWith('replace-with-')) return json(503, { error: 'job_search_not_configured' });

  const incoming = new URL(request.url);
  const q = text(incoming.searchParams.get('q'), 120);
  const city = text(incoming.searchParams.get('city'), 80);
  const category = text(incoming.searchParams.get('category'), 80);
  const datePosted = text(incoming.searchParams.get('datePosted') || 'week', 12);
  const page = Number(incoming.searchParams.get('page') || 1);
  const minSalary = Math.max(0, Number(incoming.searchParams.get('minSalary') || 0));
  const experience = text(incoming.searchParams.get('experience'), 12);
  const types = new Set(text(incoming.searchParams.get('type'), 160).split('|').filter(type => allowedTypes.has(type)));
  if (!allowedDates.has(datePosted) || !Number.isInteger(page) || page < 1 || page > 10 || !Number.isFinite(minSalary) || !['', 'entry', 'mid', 'senior'].includes(experience)) {
    return json(400, { error: 'invalid_search_parameters' });
  }

  const cityNames = { 'مكة المكرمة': 'Makkah', 'جدة': 'Jeddah', 'الطائف': 'Taif' };
  const cityTerms = city ? cityNames[city] || city : '';
  const targetCities = city ? [cityTerms] : Object.values(cityNames);
  const defaultAllCities = !city && !q && !category;
  const queries = defaultAllCities
    ? Object.values(cityNames).map(name => `jobs in ${name} Saudi Arabia`)
    : [`${[q, category, cityTerms].filter(Boolean).join(' ') || 'jobs'} in Saudi Arabia`];
  const fields = 'employer_name,job_publisher,job_title,job_country,job_city,job_apply_link,job_employment_type,job_posted_at,job_is_remote,job_salary_currency,job_min_salary,job_max_salary,job_salary_period,job_required_experience';

  let batches;
  try {
    batches = await Promise.all(queries.map(async query => {
      const upstream = new URL('https://jsearch.p.rapidapi.com/search-v2');
      upstream.searchParams.set('query', query);
      upstream.searchParams.set('country', 'sa');
      upstream.searchParams.set('language', 'ar');
      upstream.searchParams.set('date_posted', datePosted);
      upstream.searchParams.set('page', String(page));
      upstream.searchParams.set('num_pages', '1');
      upstream.searchParams.set('fields', fields);
      const response = await fetch(upstream, {
        headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error(response.status === 429 ? 'job_search_rate_limited' : [401, 403].includes(response.status) ? 'job_search_provider_auth' : 'job_search_unavailable');
      const payload = await response.json();
      const records = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.data?.jobs) ? payload.data.jobs : null;
      if (!records) throw new Error('job_search_invalid_response');
      return records;
    }));
  } catch (error) {
    return json(502, { error: error.message?.startsWith('job_search_') ? error.message : 'job_search_unavailable' });
  }

  const upstreamCount = batches.reduce((total, records) => total + records.length, 0);
  const unique = new Map();
  for (const record of batches.flat()) {
    const job = normalize(record);
    if (job.applyUrl && /^https:\/\//i.test(job.applyUrl) && targetCities.includes(canonicalJobCity(job.city.split('،')[0]) || '')) {
      unique.set(job.id || job.applyUrl, job);
    }
  }
  let jobs = [...unique.values()];
  if (minSalary > 0) jobs = jobs.filter(job => job.salary !== null && job.salary >= minSalary);
  if (experience) jobs = jobs.filter(job => job.experience === experience);
  if (types.size) jobs = jobs.filter(job => types.has(job.type));
  const headers = { 'cache-control': 'public, max-age=0, s-maxage=180, stale-while-revalidate=300' };
  return json(200, { jobs, count: jobs.length, page, hasMore: batches.some(records => records.length >= 10) && page < 10 }, headers);
};
