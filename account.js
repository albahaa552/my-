import { supabase, isSupabaseConfigured } from './supabase-client.js';

const content = document.querySelector('#accountContent');
const status = document.querySelector('#accountStatus');

function showSignedInUser(user) {
  document.querySelector('#accountEmail').textContent = user.email ?? '';
  status.hidden = true;
  content.hidden = false;
}

if (!isSupabaseConfigured) {
  status.textContent = 'إعداد تسجيل الدخول غير مكتمل. حدّث الصفحة أو تواصل مع الدعم.';
} else {
  try {
    // getSession reads the session persisted by signInWithPassword. Calling
    // getUser here adds another network round trip and can leave this page
    // showing its spinner even after Supabase has accepted the login.
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!session?.user) {
      window.location.replace('index.html?auth=required');
    } else {
      showSignedInUser(session.user);
    }
  } catch {
    status.textContent = 'تعذر التحقق من تسجيل الدخول الآن. حدّث الصفحة وحاول مرة أخرى.';
  }

  document.querySelector('#signOutBtn').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    status.hidden = false;
    status.textContent = 'جارٍ تسجيل الخروج…';
    const { error } = await supabase.auth.signOut();
    if (error) {
      status.textContent = 'تعذر تسجيل الخروج. حاول مرة أخرى.';
      button.disabled = false;
      return;
    }
    window.location.replace('index.html');
  });
}
