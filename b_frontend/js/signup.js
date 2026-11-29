// signup.js, this makes the create account form work

(async () => {
  const form = document.getElementById('signup-form');
  const errorBox = document.getElementById('signup-error');
  const okBox = document.getElementById('signup-ok');
  const submitBtn = document.getElementById('signup-btn');
  const roleInput = form.querySelector('input[name="role"]');
  const roleButtons = form.querySelectorAll('.role-toggle button');

  // already logged in? no need to make an account, just go to the dashboard
  if (await PantherAPI.getCurrentUser()) {
    window.location.href = 'dashboard.html';
    return;
  }

  if (PantherAPI.DEMO_MODE) document.getElementById('demo-note').hidden = false;

  // student / instructor toggle
  roleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      roleButtons.forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      roleInput.value = btn.dataset.role;
    });
  });

  function show(box, msg) {
    box.textContent = msg;
    box.hidden = !msg;
  }

  // checks everything before we bother the server. backend still double checks tho
  function validate(d) {
    if (!d.firstName || !d.lastName) return 'Put in your first and last name.';
    if (!/^[a-zA-Z0-9_.]{3,30}$/.test(d.username)) return 'Username has to be 3 to 30 characters (letters, numbers, _ or . only).';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return "That email doesn't look right.";
    if (d.phone && !/^[0-9+()\-\s]{7,20}$/.test(d.phone)) return "That phone number doesn't look right.";
    if (d.password.length < 8) return 'Password needs at least 8 characters.';
    if (d.password !== d.confirm) return "Passwords don't match.";
    return '';
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    show(errorBox, '');
    show(okBox, '');

    const data = {
      firstName: form.firstName.value.trim(),
      lastName: form.lastName.value.trim(),
      username: form.username.value.trim(),
      email: form.email.value.trim(),
      phone: form.phone.value.trim(),
      password: form.password.value,
      confirm: form.confirm.value,
      role: roleInput.value,
    };

    const problem = validate(data);
    if (problem) {
      show(errorBox, problem);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating account…';

    try {
      const result = await PantherAPI.signUp(data);
      if (result.needsConfirm) {
        // supabase wants them to confirm their email first
        show(okBox, `Almost done! We sent a link to ${data.email}. Confirm it, then sign in.`);
        form.reset();
      } else {
        window.location.href = 'dashboard.html';
        return;
      }
    } catch (err) {
      show(errorBox, err.message || "Couldn't create your account. Try again.");
    }

    submitBtn.disabled = false;
    submitBtn.textContent = 'Create account';
  });
})();
