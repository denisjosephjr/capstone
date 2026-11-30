/*
  api.js, this is the only file that talks to supabase.

  no data lives in the frontend fr. everything comes from the tables in
  our ERD (users, classes, submissions, analysis_reports) and gets cleaned
  up here into what the pages need. if a column gets renamed just fix it
  here, the pages don't care.

  DEMO MODE: until the supabase url + key below are filled in, the site runs
  in demo mode. any username/password gets you in, and uploads just get
  saved in your browser. that way we can click thru everything before the
  database is ready. once the keys are in, demo mode shuts off by itself.

  stuff we need before the real thing works:
    1. SUPABASE_URL and SUPABASE_ANON_KEY below (supabase dashboard > settings > api)
    2. users.user_id has to be the same id supabase auth gives (auth.users.id)
    3. row level security on so students only see their own stuff
    4. a storage bucket called "submissions" for the uploads
    5. the 2 login functions explained in the login part below
*/
window.PantherAPI = (() => {

  // setup

  const SUPABASE_URL = 'YOUR_SUPABASE_URL';
  const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY'; // the public anon key, NOT the service key

  // demo mode kicks in automatically while the keys above are still placeholders
  const DEMO_MODE = SUPABASE_URL.startsWith('YOUR_') || !window.supabase;
  const db = DEMO_MODE ? null : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // file types the upload box takes. keep this matching whatever the backend can read
  const ALLOWED_TYPES = ['pdf', 'docx', 'txt', 'java', 'py', 'js', 'ts', 'c', 'cpp', 'h', 'cs'];

  // ERD doesn't have a threshold column on classes yet so this is the cutoff for now
  const DEFAULT_THRESHOLD = 30;

  // the Render backend that does the similarity analysis (no secrets in this url)
  const BACKEND_URL = 'https://YOUR-BACKEND.onrender.com';

  // throws supabase errors so the pages can show a msg
  const check = ({ data, error }) => { if (error) throw error; return data; };

  // accepted / flagged / pending, just score vs threshold
  function statusFor(score, threshold) {
    if (score == null) return 'pending';
    return score > threshold ? 'flagged' : 'accepted';
  }

  // same checks for every upload, demo or real
  function validateUpload(file, classId) {
    if (!file) throw new Error('Pick a file first.');
    if (!classId) throw new Error('Choose a class for this assignment.');
    const ext = file.name.split('.').pop().toLowerCase();
    if (!ALLOWED_TYPES.includes(ext)) throw new Error(`.${ext} files aren't supported yet.`);
    return ext;
  }


  // the real supabase version

  const real = {};

  /*
    login stuff. supabase auth handles the passwords. the 3 strikes lockout
    has to be on the database side tho (otherwise ppl could just skip it),
    so we need 2 postgres functions made as SECURITY DEFINER:

      login_precheck(p_identifier text, p_role text)
        gives back { email, reason, attempts_left }
           reason is null if they're good to try, otherwise
           'not_found' | 'wrong_role' | 'locked'

      record_login_result(p_identifier text, p_success boolean)
        gives back { attempts_left }   (adds to failed_attempts, or resets it if they got in)
  */
  real.signIn = async (identifier, password, role) => {
    const pre = check(await db.rpc('login_precheck', { p_identifier: identifier, p_role: role }));
    if (pre.reason) return { ok: false, reason: pre.reason, role: pre.role };

    const { error } = await db.auth.signInWithPassword({ email: pre.email, password });
    const result = check(await db.rpc('record_login_result', { p_identifier: identifier, p_success: !error }));

    if (error) {
      return result.attempts_left > 0
        ? { ok: false, reason: 'wrong_password', attemptsLeft: result.attempts_left }
        : { ok: false, reason: 'locked' };
    }
    return { ok: true, user: await real.getCurrentUser() };
  };

  // makes the auth account, then the matching row in our users table.
  // password lives in supabase auth so we don't fill password_hash ourselves
  real.signUp = async ({ firstName, lastName, username, email, phone, password, role }) => {
    const auth = check(await db.auth.signUp({ email, password }));

    const { error } = await db.from('users').insert({
      user_id: auth.user.id,
      username,
      email,
      phone_number: phone || null,
      first_name: firstName,
      last_name: lastName,
      role,
    });
    // 23505 = unique constraint, aka that username/email is already taken
    if (error && error.code === '23505') throw new Error('That username or email is already taken.');
    if (error) throw error;

    // if email confirmation is on in supabase there's no session yet
    return { ok: true, needsConfirm: !auth.session };
  };

  real.signOut = async () => { await db.auth.signOut(); };

  // null = nobody's logged in, pages send you back to login
  real.getCurrentUser = async () => {
    const { data: { user: authUser } } = await db.auth.getUser();
    if (!authUser) return null;

    const { data: row } = await db
      .from('users')
      .select('user_id, username, first_name, last_name, role')
      .eq('user_id', authUser.id)
      .single();
    if (!row) return null;

    return {
      id: row.user_id,
      username: row.username,
      role: row.role,
      firstName: row.first_name,
      lastName: row.last_name,
      avatarUrl: null, // no avatar column in the ERD yet so the nav just shows initials
    };
  };

  real.getClasses = async () => {
    const rows = check(await db.from('classes').select('class_id, class_name').order('class_name'));
    return rows.map((c) => ({ id: c.class_id, name: c.class_name }));
  };

  // one query that grabs the class name and report score with each submission
  const SUBMISSION_FIELDS = `
    submission_id, assignment_name, file_type, submitted_at, class_id,
    classes ( class_name ),
    analysis_reports ( similarity_score, ai_vs_human_flag, distribution_json )
  `;

  // turns a row into the format the dashboard and report pages use
  function toSubmission(row) {
    // analysis_reports is 1:1 but supabase sometimes sends it back as an array
    const report = Array.isArray(row.analysis_reports) ? row.analysis_reports[0] : row.analysis_reports;
    const score = report ? report.similarity_score : null;
    return {
      id: row.submission_id,
      assignmentName: row.assignment_name,
      fileName: `${row.assignment_name}.${row.file_type}`,
      className: row.classes ? row.classes.class_name : '',
      classId: row.class_id,
      submittedAt: row.submitted_at,
      similarity: score,
      threshold: DEFAULT_THRESHOLD,
      status: statusFor(score, DEFAULT_THRESHOLD),
      _report: report,
    };
  }

  // RLS handles who sees what, students only get their own rows
  real.getSubmissions = async () => {
    const rows = check(await db
      .from('submissions')
      .select(SUBMISSION_FIELDS)
      .order('submitted_at', { ascending: false }));
    return rows.map(toSubmission);
  };

  /*
    distribution_json in analysis_reports should look like this:
      { "sources": [ { "label", "class_name", "term", "percent", "lines": [4,5,6] } ] }
    "lines" = the line numbers in the student's code that match that source
  */
  real.getReport = async (id) => {
    const { data: row } = await db
      .from('submissions')
      .select(SUBMISSION_FIELDS + ', source_code')
      .eq('submission_id', id)
      .maybeSingle();
    if (!row) return null;

    const sub = toSubmission(row);
    const dist = (sub._report && sub._report.distribution_json) || {};
    const flag = sub._report ? sub._report.ai_vs_human_flag : null;

    return {
      ...sub,
      code: row.source_code || '',
      aiVerdict: flag == null ? null
        : flag === 'ai' ? 'Likely AI-assisted'
        : flag === 'human' ? 'Likely human'
        : 'Not assessed yet',
      sources: (dist.sources || []).map((s) => ({
        label: s.label,
        className: s.class_name,
        term: s.term,
        percent: s.percent,
        lines: s.lines || [],
      })),
    };
  };

  // uploads the file to storage and adds a row to submissions.
  // backend takes it from there, does the embedding and writes the report
  real.submitAssignment = async (file, classId) => {
    const user = await real.getCurrentUser();
    if (!user) throw new Error('Please sign in again.');
    const ext = validateUpload(file, classId);

    // save the og file, sorted by user
    const path = `${user.id}/${Date.now()}_${file.name}`;
    check(await db.storage.from('submissions').upload(path, file));

    // text and code files we can read right here, pdf/docx get handled on the backend
    const sourceCode = ['pdf', 'docx'].includes(ext) ? null : await file.text();

    const row = check(await db
      .from('submissions')
      .insert({
        user_id: user.id,
        class_id: classId,
        assignment_name: file.name.replace(/\.[^.]+$/, ''),
        file_type: ext,
        source_code: sourceCode,
      })
      .select(SUBMISSION_FIELDS)
      .single());

    // kick off the similarity analysis. not awaited on purpose: Render's free tier can
    // take ~30s to wake up, and the upload shouldn't hang. the report stays 'pending'
    // until it's done, refresh the dashboard to see it.
    db.auth.getSession().then(({ data }) => fetch(`${BACKEND_URL}/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify({ submission_id: row.submission_id }),
    })).catch(() => { /* report just stays pending */ });

    return toSubmission(row);
  };


  // demo version, only runs while the supabase keys aren't filled in
  // everything here just lives in localStorage in your browser

  const demo = {};

  // localStorage can throw (private mode etc) so wrap it
  const local = {
    get(key, fallback) {
      try { const v = localStorage.getItem('pp_demo_' + key); return v ? JSON.parse(v) : fallback; }
      catch { return fallback; }
    },
    set(key, value) { try { localStorage.setItem('pp_demo_' + key, JSON.stringify(value)); } catch { /* oh well */ } },
    remove(key) { try { localStorage.removeItem('pp_demo_' + key); } catch { /* fine */ } },
  };

  // lil fake delay so the loading states still show up
  const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));

  // turns "jordan.lee@gsu.edu" into "Jordan" so the greeting looks normal
  const nameFrom = (text) => {
    const first = text.split('@')[0].split(/[._\s-]/)[0] || 'there';
    return first.charAt(0).toUpperCase() + first.slice(1);
  };

  // any username + password works in demo mode
  demo.signIn = async (identifier, password, role) => {
    await wait();
    local.set('user', { id: 'demo', username: identifier, role, firstName: nameFrom(identifier), lastName: '', avatarUrl: null });
    return { ok: true };
  };

  demo.signUp = async ({ firstName, lastName, username, role }) => {
    await wait();
    local.set('user', { id: 'demo', username, role, firstName, lastName, avatarUrl: null });
    return { ok: true, needsConfirm: false };
  };

  demo.signOut = async () => { local.remove('user'); };

  demo.getCurrentUser = async () => local.get('user', null);

  // just one placeholder class so the upload flow can be clicked thru
  demo.getClasses = async () => [{ id: 1, name: 'Demo class' }];

  const demoToSubmission = (s) => ({
    ...s, className: 'Demo class', similarity: null, threshold: DEFAULT_THRESHOLD, status: 'pending',
  });

  demo.getSubmissions = async () => {
    await wait();
    return local.get('subs', []).map(demoToSubmission).reverse();
  };

  demo.getReport = async (id) => {
    await wait();
    const s = local.get('subs', []).find((x) => String(x.id) === String(id));
    return s ? { ...demoToSubmission(s), aiVerdict: null, sources: [] } : null;
  };

  // saves what you upload in the browser so it shows up in the table
  demo.submitAssignment = async (file, classId) => {
    const ext = validateUpload(file, classId);
    const code = ['pdf', 'docx'].includes(ext) ? '' : await file.text();
    await wait(500);
    const sub = {
      id: Date.now(),
      assignmentName: file.name.replace(/\.[^.]+$/, ''),
      fileName: file.name,
      classId: Number(classId),
      submittedAt: new Date().toISOString(),
      code: code.slice(0, 20000), // don't blow up localStorage with a huge file
    };
    local.set('subs', [...local.get('subs', []), sub]);
    return demoToSubmission(sub);
  };


  // pick demo or real based on whether supabase is set up
  const api = DEMO_MODE ? demo : real;
  return { ...api, DEMO_MODE, ALLOWED_TYPES };
})();
