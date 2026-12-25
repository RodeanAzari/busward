// The home page's trip: moves the bus along its route to the moment the reader picks. Every
// moment's facts are in index.html, which reads complete without this file.
(() => {
  const map = document.querySelector('.map');
  const bus = document.getElementById('bus');
  const busLabel = document.getElementById('bus-label');
  const approach = document.getElementById('approach');
  const ride = document.getElementById('ride');
  const alert = document.querySelector('.alert');
  const moments = [...document.querySelectorAll('.moments li')];
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const approachLength = approach.getTotalLength();

  let at = Number(moments[0].dataset.at);
  let frame = 0;

  /** Puts the bus `distance` map units along the route: first to the stop, then to campus. */
  function place(distance) {
    at = distance;
    const p =
      distance <= approachLength
        ? approach.getPointAtLength(distance)
        : ride.getPointAtLength(distance - approachLength);
    bus.setAttribute('transform', `translate(${p.x} ${p.y})`);
  }

  function drive(to) {
    cancelAnimationFrame(frame);
    if (still.matches) return place(to);
    const from = at;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1800));
      place(from + (to - from) * (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function show(moment) {
    for (const m of moments) {
      m.classList.toggle('now', m === moment);
      m.querySelector('button').setAttribute('aria-pressed', String(m === moment));
    }
    const { at: to, view, bus: label, title, body } = moment.dataset;
    map.dataset.view = view;
    busLabel.textContent = label;
    alert.querySelector('.title').textContent = title;
    alert.querySelector('.body').textContent = body;
    drive(Number(to));
  }

  // One move by itself, from the first alert to the second, unless the reader gets there first.
  const opening = setTimeout(() => {
    if (!still.matches) show(moments[1]);
  }, 1600);

  for (const moment of moments) {
    const time = moment.querySelector('h3');
    const button = document.createElement('button');
    button.type = 'button';
    button.append(...time.childNodes);
    time.append(button);
    button.addEventListener('click', () => {
      clearTimeout(opening);
      alert.setAttribute('aria-live', 'polite');
      show(moment);
    });
  }
  show(moments[0]);
})();
