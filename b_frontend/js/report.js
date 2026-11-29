// report.js, builds the report for whatever submission is in the url

(async () => {
  const $ = (id) => document.getElementById(id);

  const user = await PantherAPI.getCurrentUser();
  if (!user) {
    window.location.href = 'index.html';
    return;
  }

  const id = new URLSearchParams(window.location.search).get('id');
  const report = id ? await PantherAPI.getReport(id) : null;

  if (!report) {
    $('report-title').textContent = "We couldn't find that report.";
    document.querySelector('.summary').hidden = true;
    document.querySelector('.report__body').hidden = true;
    $('download-btn').hidden = true;
    return;
  }

  // one color pair per source (line color + light background). add more if we ever show 4+ sources
  const COLORS = [
    { main: '#2b55c5', soft: '#eaf0ff' },
    { main: '#7c4dad', soft: '#f1ebf8' },
    { main: '#147d83', soft: '#e6f4f3' },
    { main: '#c77700', soft: '#fdf2e1' },
  ];

  // ---------- header ----------

  const date = new Date(report.submittedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  $('report-title').textContent = `${report.assignmentName} · ${report.className} · Submitted ${date}`;
  document.title = `PantherProof | ${report.assignmentName}`;
  $('download-btn').addEventListener('click', () => window.print());


  // ---------- the 4 summary cards ----------

  const pending = report.similarity == null;
  $('score').textContent = pending ? '–' : `${report.similarity}%`;
  $('threshold').textContent = `${report.threshold}%`;
  $('ai-verdict').textContent = report.aiVerdict || 'Analyzing…';

  const pill = $('status-pill');
  pill.textContent = { accepted: 'Accepted', flagged: 'Flagged', pending: 'Pending' }[report.status];
  pill.className = `pill pill--${report.status}`;

  // ring math, the arc is just the score's % of the full circle
  const circumference = 2 * Math.PI * 26;
  const filled = pending ? 0 : (report.similarity / 100) * circumference;
  $('score-arc').setAttribute('stroke-dasharray', `${filled} ${circumference}`);
  $('score-ring').setAttribute('aria-label', pending ? 'Not scored yet' : `${report.similarity} percent`);


  // ---------- code viewer ----------

  // figure out which source each line goes with (first match gets it)
  const lineSource = {};
  report.sources.forEach((src, i) => src.lines.forEach((n) => { if (!(n in lineSource)) lineSource[n] = i; }));

  $('file-name').textContent = report.fileName;
  const list = $('code-lines');
  const lines = report.code ? report.code.split('\n') : ['(This file type is processed on the server. Preview coming soon.)'];

  lines.forEach((text, idx) => {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = text || ' ';
    const srcIndex = lineSource[idx + 1];
    if (srcIndex != null) {
      const c = COLORS[srcIndex % COLORS.length];
      code.style.background = c.soft;
      code.style.borderLeftColor = c.main;
      li.dataset.source = srcIndex;
    }
    li.appendChild(code);
    list.appendChild(li);
  });


  // ---------- tooltip for the highlighted lines ----------

  const tooltip = $('tooltip');
  const box = $('code-box');

  function showTooltip(li) {
    const src = report.sources[li.dataset.source];
    $('tooltip-text').textContent = `Matches ${src.label} (${src.percent}%)`;
    tooltip.hidden = false;
    // puts it right above the line you're hovering
    tooltip.style.top = `${li.offsetTop - tooltip.offsetHeight - 4}px`;
  }

  list.querySelectorAll('li[data-source]').forEach((li) => {
    li.addEventListener('mouseenter', () => showTooltip(li));
  });
  box.addEventListener('mouseleave', () => { tooltip.hidden = true; });


  // ---------- matched sources list ----------

  $('source-count').textContent = report.sources.length;
  const srcList = $('source-list');

  if (!report.sources.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = pending ? 'Still checking for matches…' : 'No matching sources found. Nice work.';
    srcList.appendChild(li);
  }

  report.sources.forEach((src, i) => {
    const c = COLORS[i % COLORS.length];
    const li = document.createElement('li');
    li.className = 'source';
    li.style.setProperty('--c', c.main);
    li.style.setProperty('--track', c.soft);

    const top = document.createElement('div');
    top.className = 'source__top';
    const name = document.createElement('strong');
    name.textContent = src.label;
    const pct = document.createElement('span');
    pct.textContent = `${src.percent}%`;
    top.append(name, pct);

    const meta = document.createElement('p');
    meta.textContent = `${src.className} · ${src.term}`;

    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('span');
    fill.style.width = `${Math.min(src.percent, 100)}%`;
    bar.appendChild(fill);

    li.append(top, meta, bar);
    srcList.appendChild(li);
  });
})();
