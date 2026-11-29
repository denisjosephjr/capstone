// shared.js, stuff more than one page uses (the nav + the submission table rows)

window.PantherUI = (() => {
  const $ = (id) => document.getElementById(id);

  // this is for the navigation bar, fills in whoever's logged in + the log out menu.
  // if nobody's logged in (like on the about page) we just hide the user part
  function initNav(user) {
    if (!user) {
      $('nav-user').hidden = true;
      return;
    }

    $('user-name').textContent = user.firstName;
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
  }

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

  // one row that spans the whole table, for "loading…" / "nothing here" msgs
  function messageRow(text) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty';
    td.textContent = text;
    tr.appendChild(td);
    return tr;
  }

  return { initNav, buildRow, messageRow };
})();
