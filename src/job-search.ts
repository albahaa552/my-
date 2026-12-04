export type JobSearch = {
  q?: string;
  city?: string;
  category?: string;
  minSalary?: number;
  experience?: 'entry' | 'mid' | 'senior';
  gender?: 'رجال' | 'نساء';
  type?: 'دوام كامل' | 'دوام جزئي' | 'عن بعد' | 'عقد مؤقت';
  sort: 'recent' | 'salary';
  limit: number;
  offset: number;
};

export function buildJobSearch(query: JobSearch) {
  const values: unknown[] = [];
  const filters = ["j.status='published'"];
  const add = (condition: string, value: unknown) => {
    values.push(value);
    filters.push(condition.replace('?', `$${values.length}`));
  };
  if (query.q) {
    const pattern = `%${query.q}%`;
    values.push(pattern, pattern, pattern);
    filters.push(`(j.title ILIKE $${values.length - 2} OR j.category ILIKE $${values.length - 1} OR e.name ILIKE $${values.length})`);
  }
  if (query.city) add('j.city=?', query.city);
  if (query.category) add('j.category=?', query.category);
  if (query.minSalary !== undefined) add('COALESCE(j.salary_max,j.salary_min,0)>=?', query.minSalary);
  if (query.experience) add('j.experience_level=?', query.experience);
  if (query.gender) add("(j.gender=? OR j.gender='الجميع')", query.gender);
  if (query.type) add('j.employment_type=?', query.type);
  const orderBy = query.sort === 'salary' ? 'COALESCE(j.salary_max,j.salary_min,0) DESC' : 'j.created_at DESC';
  values.push(query.limit, query.offset);
  const sql = `SELECT j.id,j.title,j.description,j.city,j.category,j.employment_type AS type,j.salary_min,j.salary_max,j.experience_level AS experience,j.gender,j.created_at,e.name AS company FROM jobs j JOIN employers e ON e.id=j.employer_id WHERE ${filters.join(' AND ')} ORDER BY ${orderBy} LIMIT $${values.length - 1} OFFSET $${values.length}`;
  return { sql, values };
}
