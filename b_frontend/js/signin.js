// signin.js, this makes the sign in card actually work

(async () => {
  const form = document.getElementById('signin-form');
  const errorBox = document.getElementById('signin-error');
  const submitBtn = document.getElementById('signin-btn');
  const roleInput = form.querySelector('input[name="role"]');
  const roleButtons = form.querySelectorAll('.role-toggle button');

  // already logged in? just send them to the dashboard
  if (await PantherAPI.getCurrentUser()) {
    window.location.href = 'dashboard.html';
    return;
  }

  // demo mode
  if (PantherAPI.DEMO_MODE) document.getElementById('demo-note').hidden = false;

  // this is for the student / instructor toggle
  roleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      roleButtons.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      roleInput.value = btn.dataset.role;
      showError('');
    });
  });

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = !msg;
  }

  // a msg for every way login can fail so ppl actually know what went wrong
  const messages = {
    not_found: () => "We couldn't find an account with that username or email.",
    wrong_password: (r) => `That password isn't right. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before we lock things for safety.`,
    locked: () => 'Too many failed attempts. Use "Forgot password?" to recover your account by email or phone.',
    wrong_role: (r) => `This account is registered as ${r.role === 'student' ? 'a student' : 'an instructor'}. Switch the toggle above and try again.`,
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let username = form.username.value.trim();
    const password = form.password.value;

    // in demo mode you can leave it blank and it just logs you in as "Student" or "Instructor"
    if (PantherAPI.DEMO_MODE && !username) username = roleInput.value;

    if (!PantherAPI.DEMO_MODE && (!username || !password)) {
      showError('Fill in both your username and password.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
    showError('');

    try {
      const result = await PantherAPI.signIn(username, password, roleInput.value);
      if (result.ok) {
        window.location.href = 'dashboard.html';
        return;
      }
      showError((messages[result.reason] || (() => 'Something went wrong. Try again.'))(result));
    } catch {
      showError("Couldn't reach the server. Check your connection and try again.");
    }

    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign in';
  });
})();
