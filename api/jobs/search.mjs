import searchJobs from '../../netlify/functions/jobs-search.mjs';

export default async function handler(req, res) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) headers.set(name, value.join(', '));
    else if (value) headers.set(name, value);
  }

  const request = new Request(new URL(req.url || '/api/jobs/search', `https://${req.headers.host || 'localhost'}`), {
    method: req.method || 'GET',
    headers,
  });
  const response = await searchJobs(request);
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.status(response.status).send(await response.text());
}
