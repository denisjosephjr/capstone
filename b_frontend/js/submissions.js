// submissions.js, the full list of submissions w/ search + status filter

(async () => {
  const $ = (id) => document.getElementById(id);

  // nobody logged in? back to the login page
  const user = await PantherAPI.getCurrentUser();
  if (!user) {
    window.location.href = 'index.html';
    return;
  }

  PantherUI.initNav(user);

  // grab everything once, then the search + filter just work off this list
  let subs = [];
  try {
    subs = await PantherAPI.getSubmissions();
  } catch {
    $('submission-rows').replaceChildren(PantherUI.messageRow("Couldn't load your submissions. Try refreshing."));
    return;
  }

  function render() {
    const query = $('search').value.trim().toLowerCase();
    const status = $('status-filter').value;
    const rows = $('submission-rows');

    // search only looks at the assignment name
    const shown = subs.filter((s) =>
      (!query || s.assignmentName.toLowerCase().includes(query)) &&
      (!status || s.status === status));

    rows.replaceChildren();
    if (!subs.length) {
      rows.appendChild(PantherUI.messageRow('No submissions yet. Upload one from the dashboard.'));
    } else if (!shown.length) {
      rows.appendChild(PantherUI.messageRow('Nothing matches that search.'));
    } else {
      shown.forEach((s) => rows.appendChild(PantherUI.buildRow(s)));
    }
  }

  // re-filter every time they type or change the dropdown
  $('search').addEventListener('input', render);
  $('status-filter').addEventListener('change', render);
  render();
})();
