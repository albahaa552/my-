import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJobSearch } from '../dist/job-search.js';

test('builds a safe parameterized search with every filter and salary sorting', () => {
  const built = buildJobSearch({ q: "' OR TRUE --", city: 'الرياض', category: 'تقنية المعلومات', minSalary: 0, experience: 'mid', gender: 'نساء', type: 'دوام كامل', sort: 'salary', limit: 10, offset: 20 });
  assert.match(built.sql, /ORDER BY COALESCE\(j\.salary_max,j\.salary_min,0\) DESC/);
  assert.match(built.sql, /j\.title ILIKE \$1/);
  assert.match(built.sql, /j\.city=\$4/);
  assert.match(built.sql, /LIMIT \$10 OFFSET \$11/);
  assert.equal(built.values[0], "%' OR TRUE --%");
  assert.deepEqual(built.values.slice(3, 9), ['الرياض', 'تقنية المعلومات', 0, 'mid', 'نساء', 'دوام كامل']);
  assert.equal(built.values.length, 11);
});

test('defaults to published jobs and recent sorting without interpolating user input', () => {
  const built = buildJobSearch({ sort: 'recent', limit: 20, offset: 0 });
  assert.match(built.sql, /j\.status='published'/);
  assert.match(built.sql, /ORDER BY j\.created_at DESC LIMIT \$1 OFFSET \$2$/);
  assert.deepEqual(built.values, [20, 0]);
});
