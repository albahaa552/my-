import { supabase, isSupabaseConfigured } from './supabase-client.js';

const content = document.querySelector('#accountContent');
const status = document.querySelector('#accountStatus');

if (!isSupabaseConfigured) {
  status.textContent = 'أضف رابط مشروع Supabase والمفتاح العام في supabase-config.js أولًا.';
} else {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    if (!session) window.location.replace('index.html?auth=required');
  });

  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    window.location.replace('index.html?auth=required');
  } else {
    document.querySelector('#accountEmail').textContent = user.email ?? '';
    status.hidden = true;
    content.hidden = false;
  }

  document.querySelector('#signOutBtn').addEventListener('click', async () => {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) status.textContent = 'تعذر تسجيل الخروج. حاول مرة أخرى.';
    else window.location.replace('index.html');
  });

  window.addEventListener('pagehide', () => subscription.unsubscribe(), { once: true });
}
