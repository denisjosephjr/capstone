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

  PantherUI.initNav(user);
  $('greeting').textContent = `Welcome back, ${user.firstName}`;


  // ---------- class dropdown ----------

  const classes = await PantherAPI.getClasses();
  classes.forEach((c) => $('class').add(new Option(c.name, c.id)));


  // ---------- stats + the table ----------

  async function loadSubmissions() {
    const subs = await PantherAPI.getSubmissions();
    const rows = $('submission-rows');
    rows.replaceChildren();

    // dashboard only shows the 5 newest, the full list is on the submissions page
    if (!subs.length) {
      rows.appendChild(PantherUI.messageRow('No submissions yet. Upload your first assignment above.'));
    } else {
      subs.slice(0, 5).forEach((s) => rows.appendChild(PantherUI.buildRow(s)));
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
