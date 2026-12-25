// Each pull of the cord changes the sign to the next kind of day, and the view out of the windows.
// Every situation is also listed in index.html, which reads complete without this file.
(() => {
  const $ = (id) => document.getElementById(id);
  const stops = [...document.querySelectorAll('.stops li')],
    pull = $('pull'),
    windows = $('windows');
  const [title, body] = $('led').children;
  const first = { title: title.textContent, body: body.textContent };
  let at = -1;
  pull.hidden = false;
  pull.addEventListener('click', () => {
    $('led').setAttribute('role', 'status');
    at = at + 1 === stops.length ? -1 : at + 1;
    const now = at < 0 ? first : stops[at].dataset;
    title.textContent = now.title;
    body.textContent = now.body;
    stops.forEach((s, i) => s.classList.toggle('on', i === at));
    pull.classList.add('down');
    setTimeout(() => pull.classList.remove('down'), 170);
    windows.className = 'windows ' + (now.sky ?? '');
    void windows.offsetWidth;
    windows.classList.add('moving');
  });
})();
