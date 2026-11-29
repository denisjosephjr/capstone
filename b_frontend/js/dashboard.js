// dashboard.js, fills the dashboard with whoever's logged in

(async () => {
  const $ = (id) => document.getElementById(id);

  // nobody logged in? back to the login page
  const user = await PantherAPI.getCurrentUser();
  if (!user) {
    window.location.href = 'index.html';
    return;
  }

  // ---------- this is for the navigation and greeting thing ----------

  $('user-name').textContent = user.firstName;
  $('greeting').textContent = `Welcome back, ${user.firstName}`;
  if (user.avatarUrl) {
    $('user-avatar').src = user.avatarUrl;
    $('user-avatar').hidden = false;
  } else {
    // no pfp so we just show their initials in a circle
    $('user-initials').textContent = (user.firstName[0] + (user.lastName[0] || '')).toUpperCase();
    $('user-initials').hidden = false;
  }

  // lil account menu with log out
  $('menu-btn').addEventListener('click', () => {
    const open = $('user-menu').hidden;
    $('user-menu').hidden = !open;
    $('menu-btn').setAttribute('aria-expanded', String(open));
  });
  $('logout-btn').addEventListener('click', async () => {
    await PantherAPI.signOut();
    window.location.href = 'index.html';
  });


  // ---------- class dropdown ----------

  const classes = await PantherAPI.getClasses();
  classes.forEach((c) => $('class').add(new Option(c.name, c.id)));


  // ---------- stats + the table ----------

  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const statusLabel = { accepted: 'Accepted', flagged: 'Flagged', pending: 'Pending' };

  // makes one table row. using textContent so nobody can sneak html in thru a file name
  function buildRow(sub) {
    const tr = document.createElement('tr');
    const cell = (text, cls) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (cls) td.className = cls;
      tr.appendChild(td);
      return td;
    };

    cell(sub.assignmentName);
    cell(sub.className);
    cell(fmtDate(sub.submittedAt));
    cell(sub.similarity == null ? '–' : `${sub.similarity}%`, sub.status === 'flagged' ? 'num num--high' : 'num');

    const pill = document.createElement('span');
    pill.className = `pill pill--${sub.status}`;
    pill.textContent = statusLabel[sub.status];
    cell('').appendChild(pill);

    // no point showing the report link til the analysis is done
    const action = cell('');
    if (sub.status === 'pending') {
      action.textContent = 'Analyzing…';
      action.className = 'muted';
    } else {
      const a = document.createElement('a');
      a.href = `report.html?id=${encodeURIComponent(sub.id)}`;
      a.textContent = 'View report';
      action.appendChild(a);
    }
    return tr;
  }

  async function loadSubmissions() {
    const subs = await PantherAPI.getSubmissions();
    const rows = $('submission-rows');
    rows.replaceChildren();

    if (!subs.length) {
      rows.innerHTML = '<tr><td colspan="6" class="empty">No submissions yet. Upload your first assignment above.</td></tr>';
    } else {
      subs.forEach((s) => rows.appendChild(buildRow(s)));
    }

    // pending ones don't count in the average, they don't have a score yet
    const scored = subs.filter((s) => s.similarity != null);
    const avg = scored.length ? Math.round(scored.reduce((sum, s) => sum + s.similarity, 0) / scored.length) : null;
    $('stat-count').textContent = subs.length;
    $('stat-avg').textContent = avg == null ? '–' : `${avg}%`;
    $('stat-classes').textContent = new Set(subs.map((s) => s.classId)).size;
  }

  await loadSubmissions();


  // ---------- upload stuff ----------

  let pickedFile = null;
  const status = $('upload-status');
  const setStatus = (msg, kind = '') => { status.textContent = msg; status.className = `note ${kind}`; };

  function pick(file) {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!PantherAPI.ALLOWED_TYPES.includes(ext)) {
      pickedFile = null;
      setStatus(`.${ext} files aren't supported. Try a .pdf, .docx, .txt, or code file.`, 'note--error');
      return;
    }
    pickedFile = file;
    setStatus(`Ready to submit: ${file.name}`, 'note--ok');
  }

  $('file').addEventListener('change', (e) => pick(e.target.files[0]));

  // drag and drop, it highlights so you know where to drop it
  const zone = $('dropzone');
  ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('is-dragging'); }));
  ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('is-dragging'); }));
  zone.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));

  $('submit-btn').addEventListener('click', async () => {
    const btn = $('submit-btn');
    btn.disabled = true;
    btn.textContent = 'Uploading…';
    try {
      await PantherAPI.submitAssignment(pickedFile, $('class').value);
      setStatus("Uploaded! We'll have your similarity report ready shortly.", 'note--ok');
      pickedFile = null;
      $('file').value = '';
      await loadSubmissions();
    } catch (err) {
      setStatus(err.message, 'note--error');
    }
    btn.disabled = false;
    btn.textContent = 'Submit';
  });
})();
