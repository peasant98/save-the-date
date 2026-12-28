/**
 * Shared parts of the /gas/ and /fuel/ pages: the LED price sign, opening
 * hours, and the city, ZIP code and location search.
 */

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const STATES = Object.fromEntries((
    'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,' +
    'CT Connecticut,DC District of Columbia,DE Delaware,FL Florida,' +
    'GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,' +
    'KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,' +
    'MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,' +
    'NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,' +
    'NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,' +
    'OR Oregon,PA Pennsylvania,PR Puerto Rico,RI Rhode Island,' +
    'SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,' +
    'VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,' +
    'WY Wyoming').split(',').map((s) => [s.slice(0, 2), s.slice(3)]));

export const $ = (selector) => document.querySelector(selector);

// ------------------------------------------------------------------ helpers

/** Creates an element with properties and children. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Lowercases, strips accents and punctuation, and unifies "Saint". */
export function fold(text) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ')
      .replace(/\bsaint\b/g, 'st').trim();
}

/** Turns "150 LAWRENCE STATION RD" into "150 Lawrence Station Rd". */
export function titleCase(text) {
  return text.toLowerCase()
      .replace(/(^|[\s\-/(.])([a-z])/g, (_, gap, c) => gap + c.toUpperCase())
      .replace(/\b(Ne|Nw|Se|Sw|Us|Sr|Fm|Ih)\b/g, (s) => s.toUpperCase());
}

/** Great-circle distance in miles between two [lat, lon] points. */
export function miles(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
      Math.cos(a[0] * rad) * Math.cos(b[0] * rad) *
      Math.sin((b[1] - a[1]) * rad / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(h));
}

export const formatMiles = (d) =>
    `${d < 10 ? d.toFixed(1) : Math.round(d)} mi`;

/** Writes a price the way gas signs do: $4.55 with a small raised 9. */
export function priceNode(price) {
  const text = Number(price).toFixed(3);
  return el('span', {}, `$${text.slice(0, -1)}`,
      el('sup', {textContent: text.slice(-1)}));
}

export function notice(text) {
  $('.notice').textContent = text;
  $('.notice').hidden = !text;
}

/** Reads or writes a small setting. Private windows may refuse storage. */
export function setting(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch { /* The page works without it. */ }
  return null;
}

const files = {};
/** Loads one ZIP or city file once. */
function geo(name) {
  files[name] ??= fetch(new URL(`geo/${name}.json`, import.meta.url))
      .then((r) => r.json())
      .catch(() => {
        delete files[name];
        return null;
      });
  return files[name];
}

// ------------------------------------------------------------------- Costco

export const perLiter = (store) => store.state === 'PR';
export const isOpenAtAll = (store) => store.hours.some(
    ([, code]) => code === 'open');
export const sellsGas = (store) => Boolean(store.prices.regular) &&
    isOpenAtAll(store);
/** Costco sometimes posts a placeholder, with regular above premium. */
export const looksWrong = ({prices}) =>
    Number(prices.regular) > Number(prices.premium);

/** Loads the Costco price file. */
export async function loadCostco() {
  const response = await fetch('https://raw.githubusercontent.com/peasant98/' +
      'save-the-date/gas-data/prices.json');
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

// -------------------------------------------------------------- LED digits

const LIT = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc',
  'abc', 'abcdefg', 'abfgcd'];

/** Returns the seven segments of one digit as SVG polygons. */
function digitSvg(x, scale) {
  const across = (y) => [[9, y], [15, y - 6], [41, y - 6], [47, y],
    [41, y + 6], [15, y + 6]].join(' ');
  const down = (x0, y) => [[x0, y], [x0 + 6, y + 6], [x0 + 6, y + 32],
    [x0, y + 38], [x0 - 6, y + 32], [x0 - 6, y + 6]].join(' ');
  const shapes = {
    a: across(6), g: across(50), d: across(94),
    f: down(7, 9), b: down(49, 9), e: down(7, 53), c: down(49, 53),
  };
  const polygons = Object.entries(shapes).map(
      ([name, points]) => `<polygon data-s="${name}" points="${points}"/>`);
  return `<g class="digit" transform="translate(${x}) scale(${scale})">` +
      `${polygons.join('')}</g>`;
}

const LED_SVG = '<svg viewBox="-2 0 262 100" aria-hidden="true">' +
    `<g transform="skewX(-5) translate(8)">${digitSvg(0, 1)}` +
    `<circle cx="70" cy="93" r="7"/>${digitSvg(84, 1)}${digitSvg(152, 1)}` +
    `${digitSvg(220, .52)}</g></svg>`;

/**
 * Fills a <dl> with one LED row per grade and returns a function that lights
 * them: light({regular: '4.559'}, 'gallon'). Rows without a price are hidden,
 * and a price of null shows dark digits.
 */
export function buildBoard(list, grades) {
  const rows = Object.entries(grades).map(([grade, label]) => {
    const row = el('div', {className: grade}, el('dt', {textContent: label}),
        el('dd', {innerHTML: `<span class="hidden"></span>${LED_SVG}`}));
    list.append(row);
    return [grade, row];
  });
  return (prices, unit = 'gallon') => {
    for (const [grade, row] of rows) {
      const price = prices[grade];
      row.hidden = price === undefined;
      const text = price ? Number(price).toFixed(3) : '';
      row.querySelector('.hidden').textContent =
          text && `$${text} per ${unit}`;
      row.querySelector('circle').classList.toggle('on', Boolean(text));
      const digits = text.replace('.', '');
      row.querySelectorAll('.digit').forEach((node, i) => {
        for (const segment of node.children) {
          segment.classList.toggle(
              'on', Boolean(LIT[digits[i]]?.includes(segment.dataset.s)));
        }
      });
    }
  };
}

// ------------------------------------------------------------------- hours

/** "8:30pm" becomes "8:30 pm" and "10:00pm" becomes "10 pm". */
export const clock = (time) =>
    time.replace(':00', '').replace(/\s*([ap]m)/i, ' $1');
export const span = (hours) => hours.split(/\s*-\s*/).map(clock).join(' to ');

function minutes(time) {
  const [, h, m, half] = time.match(/(\d+):(\d+)\s*([ap])m/i);
  return (h % 12 + (/p/i.test(half) ? 12 : 0)) * 60 + Number(m);
}

/** Does "Mon-Fri" or "Sat" include this weekday? */
function includesDay(title, day) {
  const [first, last = first] = title.split('-').map(
      (s) => DAYS.indexOf(s.trim().slice(0, 3)));
  const i = DAYS.indexOf(day);
  return first <= i && i <= last;
}

/** Says whether the pumps are open right now, in the store's time zone. */
export function openStatus(store) {
  const now = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: store.zone, weekday: 'short', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const holiday = store.holidays.find(
      ([date]) => date === `${now.month}/${now.day}`);
  if (holiday?.[2] === 'closed') return `Closed today, ${holiday[1]}`;
  const regular = store.hours.find(
      ([days]) => includesDay(days, now.weekday));
  const hours = holiday?.[2] === 'hours-change' ? holiday[3] : regular?.[2];
  if (!/\d.*-.*\d/.test(hours || '')) return regular ? 'Closed today' : '';
  const [opens, closes] = hours.split(/\s*-\s*/);
  const at = now.hour * 60 + Number(now.minute);
  if (at < minutes(opens)) return `Closed, opens at ${clock(opens)}`;
  if (at >= minutes(closes)) return `Closed at ${clock(closes)}`;
  return `Open until ${clock(closes)}`;
}

// ------------------------------------------------------------------- search

/** Finds cities and ZIP codes as {label, at, state}. */
export async function findPlaces(query) {
  if (/^\d{5}$/.test(query)) {
    const at = (await geo(`z${query[0]}`))?.[query];
    return at ? [{label: query, at}] : [];
  }
  if (!/^[a-z]./.test(query)) return [];
  const places = await geo(query[0]) || [];
  return places.filter(([name, state]) => {
    const key = fold(name);
    return `${key} ${state.toLowerCase()}`.startsWith(query) ||
        `${key} ${fold(STATES[state] || '')}`.startsWith(query);
  }).slice(0, 3).map(([name, state, lat, lon]) => (
    {label: `${name}, ${state}`, at: [lat, lon], state}));
}

/**
 * Runs the search box: a list of matches that works by typing, tapping and
 * arrow keys.
 *   find(query): resolves to the matches for a folded query.
 *   draw(match): returns the nodes that show one match.
 *   pick(match): called with the chosen match.
 */
export function setUpSearch({find, draw, pick}) {
  const input = $('#q');
  const options = $('#options');
  let matches = [];
  let active = 0;

  function close() {
    options.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(match) {
    notice('');
    close();
    input.value = '';
    input.blur();
    pick(match);
  }

  function markActive() {
    [...options.children].forEach((item, i) => {
      const selected = i === active && matches.length > 0;
      item.setAttribute('aria-selected', selected);
      if (selected) {
        item.scrollIntoView({block: 'nearest'});
        input.setAttribute('aria-activedescendant', item.id);
      }
    });
  }

  function show() {
    options.replaceChildren(...matches.map((match, i) => {
      const item = el('li', {id: `option-${i}`}, ...draw(match));
      item.setAttribute('role', 'option');
      item.onclick = () => choose(match);
      return item;
    }));
    if (!matches.length) {
      options.append(el('li', {
        className: 'none',
        textContent: 'No match. Try a nearby city or a ZIP code.',
      }));
    }
    options.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    markActive();
  }

  async function search() {
    const text = input.value;
    const query = fold(text);
    if (!query) return close();
    const found = await find(query);
    if (!found || input.value !== text) return;  // A newer search started.
    matches = found;
    active = 0;
    show();
  }

  input.addEventListener('input', search);
  input.addEventListener('focus', search);
  input.addEventListener('blur', close);
  // Keeps the box focused while an option is being tapped.
  options.addEventListener('pointerdown', (event) => event.preventDefault());
  options.addEventListener('mousedown', (event) => event.preventDefault());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
    const step = {ArrowDown: 1, ArrowUp: -1}[event.key];
    if (!step || options.hidden || !matches.length) return;
    event.preventDefault();
    active = (active + step + matches.length) % matches.length;
    markActive();
  });
  $('.search').addEventListener('submit', async (event) => {
    event.preventDefault();
    await search();
    if (!options.hidden && matches.length) choose(matches[active]);
  });
  return search;
}

/** Asks the device for its location and calls found([lat, lon]). */
export function locate(found) {
  const button = $('.near');
  button.setAttribute('aria-busy', 'true');
  const finish = (text) => {
    button.removeAttribute('aria-busy');
    notice(text);
  };
  navigator.geolocation.getCurrentPosition(({coords}) => {
    finish('');
    found([coords.latitude, coords.longitude]);
  }, () => finish('Your location is not available. Search by city or ZIP ' +
      'code instead.'), {timeout: 10000, maximumAge: 300000});
}
