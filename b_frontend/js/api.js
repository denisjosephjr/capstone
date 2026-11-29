/*
  api.js, this is the only file that talks to supabase.

  no data lives in the frontend fr. everything comes from the tables in
  our ERD (users, classes, submissions, analysis_reports) and gets cleaned
  up here into what the pages need. if a column gets renamed just fix it
  here, the pages don't care.

  stuff we need before this works:
    1. SUPABASE_URL and SUPABASE_ANON_KEY below (supabase dashboard > settings > api)
    2. users.user_id has to be the same id supabase auth gives (auth.users.id)
    3. row level security on so students only see their own stuff
    4. a storage bucket called "submissions" for the uploads
    5. the 2 login functions explained in the auth part below
*/
window.PantherAPI = (() => {

  // ---------- setup ----------

  const SUPABASE_URL = 'YOUR_SUPABASE_URL';
  const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY'; // the public anon key, NOT the service key

  const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // file types the upload box takes. keep this matching whatever the backend can read
  const ALLOWED_TYPES = ['pdf', 'docx', 'txt', 'java', 'py', 'js', 'ts', 'c', 'cpp', 'h', 'cs'];

  // ERD doesn't have a threshold column on classes yet so this is the cutoff for now
  const DEFAULT_THRESHOLD = 30;

  // throws supabase errors so the pages can show a msg
  const check = ({ data, error }) => { if (error) throw error; return data; };

  // accepted / flagged / pending, just score vs threshold
  function statusFor(score, threshold) {
    if (score == null) return 'pending';
    return score > threshold ? 'flagged' : 'accepted';
  }


  // ---------- login stuff ----------
  /*
    supabase auth handles the passwords. the 3 strikes lockout has to be on
    the database side tho (otherwise ppl could just skip it), so we need 2
    postgres functions made as SECURITY DEFINER:

      login_precheck(p_identifier text, p_role text)
        -> { email, reason, attempts_left }
           reason is null if they're good to try, otherwise
           'not_found' | 'wrong_role' | 'locked'

      record_login_result(p_identifier text, p_success boolean)
        -> { attempts_left }   (adds to failed_attempts, or resets it if they got in)
  */

  // gives back { ok: true, user } or { ok: false, reason, attemptsLeft, role }
  async function signIn(identifier, password, role) {
    const pre = check(await db.rpc('login_precheck', { p_identifier: identifier, p_role: role }));
    if (pre.reason) return { ok: false, reason: pre.reason, role: pre.role };

    const { error } = await db.auth.signInWithPassword({ email: pre.email, password });
    const result = check(await db.rpc('record_login_result', { p_identifier: identifier, p_success: !error }));

    if (error) {
      return result.attempts_left > 0
        ? { ok: false, reason: 'wrong_password', attemptsLeft: result.attempts_left }
        : { ok: false, reason: 'locked' };
    }
    return { ok: true, user: await getCurrentUser() };
  }

  async function signOut() {
    await db.auth.signOut();
  }

  // null = nobody's logged in, pages send you back to login
  async function getCurrentUser() {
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
  }


  // ---------- classes ----------

  async function getClasses() {
    const rows = check(await db.from('classes').select('class_id, class_name').order('class_name'));
    return rows.map((c) => ({ id: c.class_id, name: c.class_name }));
  }


  // ---------- submissions ----------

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
  async function getSubmissions() {
    const rows = check(await db
      .from('submissions')
      .select(SUBMISSION_FIELDS)
      .order('submitted_at', { ascending: false }));
    return rows.map(toSubmission);
  }

  /*
    distribution_json in analysis_reports should look like this:
      { "sources": [ { "label", "class_name", "term", "percent", "lines": [4,5,6] } ] }
    "lines" = the line numbers in the student's code that match that source
  */
  async function getReport(id) {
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
      aiVerdict: flag == null ? null : (flag ? 'Likely AI-assisted' : 'Likely human'),
      sources: (dist.sources || []).map((s) => ({
        label: s.label,
        className: s.class_name,
        term: s.term,
        percent: s.percent,
        lines: s.lines || [],
      })),
    };
  }

  // uploads the file to storage and adds a row to submissions.
  // backend takes it from there, does the embedding and writes the report
  async function submitAssignment(file, classId) {
    const user = await getCurrentUser();
    if (!user) throw new Error('Please sign in again.');
    if (!file) throw new Error('Pick a file first.');
    if (!classId) throw new Error('Choose a class for this assignment.');

    const ext = file.name.split('.').pop().toLowerCase();
    if (!ALLOWED_TYPES.includes(ext)) throw new Error(`.${ext} files aren't supported yet.`);

    // save the og file, sorted by user
    const path = `${user.id}/${Date.now()}_${file.name}`;
    check(await db.storage.from('submissions').upload(path, file));

    // text and code files we can read right here, pdf/docx get handled on the backend
    const sourceCode = ['pdf', 'docx'].includes(ext) ? null : await file.text();

    const row = check(await db
      .from('submissions')
      .insert({
        user_id: user.id,
        class_id: Number(classId),
        assignment_name: file.name.replace(/\.[^.]+$/, ''),
        file_type: ext,
        source_code: sourceCode,
      })
      .select(SUBMISSION_FIELDS)
      .single());

    return toSubmission(row);
  }

  return { signIn, signOut, getCurrentUser, getClasses, getSubmissions, getReport, submitAssignment, ALLOWED_TYPES };
})();
