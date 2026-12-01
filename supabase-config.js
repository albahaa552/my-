// Copy the URL and publishable key from Supabase Dashboard → Project Settings → API.
// Publishable keys are intended for browser use. Never put a service_role/secret key here.
export const SUPABASE_URL = 'https://YOUR_PROJECT_REF.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_YOUR_KEY';

export const isSupabaseConfigured =
  !SUPABASE_URL.includes('YOUR_PROJECT_REF') &&
  !SUPABASE_PUBLISHABLE_KEY.includes('YOUR_KEY');
