/**
 * Costco gas price lookup. All searching happens in the browser: the page
 * loads one price file, plus small ZIP and city files only when needed.
 */
(() => {
  'use strict';

  const DATA_URL = 'https://raw.githubusercontent.com/peasant98/' +
      'save-the-date/gas-data/prices.json';
  const SAVED_KEY = 'gas-store';
  const LIST_SIZE = 7;
  const NEARBY_MILES = 100;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const GRADES = {
    regular: 'Regular', premium: 'Premium', diesel: 'Diesel',
    clear: 'No ethanol',
  };
  const STATES = Object.fromEntries((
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

  const $ = (selector) => document.querySelector(selector);
  const input = $('#q');
  const options = $('#options');

  let stores = [];
  let matches = [];
  let active = 0;

  // ---------------------------------------------------------------- helpers

  /** Creates an element with properties and children. */
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  /** Lowercases, strips accents and punctuation, and unifies "Saint". */
  function fold(text) {
    return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ')
        .replace(/\bsaint\b/g, 'st').trim();
  }

  /** Turns "150 LAWRENCE STATION RD" into "150 Lawrence Station Rd". */
  function titleCase(text) {
    return text.toLowerCase()
        .replace(/(^|[\s\-/(.])([a-z])/g, (_, gap, c) => gap + c.toUpperCase())
        .replace(/\b(Ne|Nw|Se|Sw|Us|Sr|Fm|Ih)\b/g, (s) => s.toUpperCase());
  }

  /** Great-circle distance in miles between two [lat, lon] points. */
  function miles(a, b) {
    const rad = Math.PI / 180;
    const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
        Math.cos(a[0] * rad) * Math.cos(b[0] * rad) *
        Math.sin((b[1] - a[1]) * rad / 2) ** 2;
    return 7917.5 * Math.asin(Math.sqrt(h));
  }

  const formatMiles = (d) => `${d < 10 ? d.toFixed(1) : Math.round(d)} mi`;
  const perLiter = (store) => store.state === 'PR';
  const isOpenAtAll = (store) => store.hours.some(
      ([, code]) => code === 'open');
  const sellsGas = (store) => Boolean(store.prices.regular) &&
      isOpenAtAll(store);
  /** Costco sometimes posts a placeholder, with regular above premium. */
  const looksWrong = ({prices}) =>
      Number(prices.regular) > Number(prices.premium);
  const cityState = (store) => `${titleCase(store.city)}, ${store.state}`;

  /** Writes a price the way gas signs do: $4.55 with a small raised 9. */
  function priceNode(price) {
    const text = Number(price).toFixed(3);
    return el('span', {}, `$${text.slice(0, -1)}`,
        el('sup', {textContent: text.slice(-1)}));
  }

  /** The closest stores selling gas, all priced in the same unit. */
  function nearest(point) {
    const all = stores.filter(sellsGas)
        .map((store) => ({store, distance: miles(point, store.at)}))
        .sort((a, b) => a.distance - b.distance);
    return all.filter(({store}) => perLiter(store) === perLiter(all[0].store))
        .slice(0, LIST_SIZE)
        .filter(({distance}, i) => i < 3 || distance < NEARBY_MILES);
  }

  const files = {};
  /** Loads one lookup file once. */
  function geo(name) {
    files[name] ??= fetch(`geo/${name}.json`).then((r) => r.json())
        .catch(() => {
          delete files[name];
          return null;
        });
    return files[name];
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

  const rows = {};
  for (const [grade, label] of Object.entries(GRADES)) {
    const row = el('div', {className: grade}, el('dt', {textContent: label}),
        el('dd', {innerHTML: `<span class="hidden"></span>${LED_SVG}`}));
    rows[grade] = row;
    $('.board dl').append(row);
  }

  /** Lights one row of the sign, or hides it when there is no price. */
  function light(grade, price, unit) {
    const row = rows[grade];
    row.hidden = !price;
    if (!price) return;
    const text = Number(price).toFixed(3);
    row.querySelector('.hidden').textContent = `$${text} per ${unit}`;
    row.querySelector('circle').classList.add('on');
    const digits = text.replace('.', '');
    row.querySelectorAll('.digit').forEach((node, i) => {
      for (const segment of node.children) {
        segment.classList.toggle(
            'on', LIT[digits[i]].includes(segment.dataset.s));
      }
    });
  }

  function setBoard(prices, message = '', unit = 'gallon') {
    for (const grade of Object.keys(GRADES)) light(grade, prices[grade], unit);
    $('.empty').textContent = message;
    $('.empty').hidden = !message;
  }

  // ------------------------------------------------------------------- hours

  /** "8:30pm" becomes "8:30 pm" and "10:00pm" becomes "10 pm". */
  const clock = (time) => time.replace(':00', '').replace(/\s*([ap]m)/i, ' $1');
  const span = (hours) => hours.split(/\s*-\s*/).map(clock).join(' to ');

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
  function openStatus(store) {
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

  // --------------------------------------------------------------- rendering

  function showStore(store, origin) {
    $('#store').textContent = store.name;
    $('.where').textContent =
        `${titleCase(store.address)}, ${cityState(store)} ${store.zip}`;
    document.title = `${store.name} Costco gas prices`;
    const details = $('.details');

    if (!sellsGas(store)) {
      setBoard({}, !store.gas ? 'This Costco has no gas station.' :
          !isOpenAtAll(store) ? 'This gas station is closed all week.' :
          'Costco has not posted a price for this store.');
      const [closest] = nearest(store.at);
      details.replaceChildren(el('button', {
        className: 'go', type: 'button',
        textContent: `Show ${closest.store.name}, ` +
            `${formatMiles(closest.distance)} away`,
        onclick: () => choose(closest.store, origin),
      }));
      return;
    }

    setBoard(store.prices, '', perLiter(store) ? 'liter' : 'gallon');
    const hours = el('dl');
    const addHours = (days, time) => hours.append(
        el('dt', {textContent: days}),
        el('dd', {textContent: /\d/.test(time) ? span(time) : 'closed'}));
    for (const [days, , time] of store.hours) {
      addHours(days.replace('-', ' to '), time);
    }
    for (const [date, name, code, time] of store.holidays) {
      if (code !== 'open') addHours(`${name}, ${date}`, time);
    }
    details.replaceChildren(
        el('p', {className: 'open', textContent: openStatus(store)}), hours);
    if (perLiter(store)) {
      details.append(el('p', {
        textContent: 'Prices in Puerto Rico are per liter.',
      }));
    }
    if (looksWrong(store)) {
      details.append(el('p', {
        textContent: 'Costco lists regular above premium here, which looks ' +
            'like a mistake. Check the pump.',
      }));
    }
    const goal = `Costco Gas Station, ${store.address}, ${store.city}, ` +
        `${store.state} ${store.zip}`;
    details.append(el('a', {
      className: 'go', target: '_blank', rel: 'noopener',
      href: 'https://www.google.com/maps/dir/?api=1&destination=' +
          encodeURIComponent(goal),
      textContent: 'Directions',
    }));
  }

  /** Fills the highway sign. Each entry is {store, distance}. */
  function showList(title, entries, current, home) {
    $('#guide-title').textContent = title;
    const costs = entries.map(({store}) => Number(store.prices.regular));
    const low = Math.min(...costs);
    const varies = Math.max(...costs) > low;
    $('.list').replaceChildren(...entries.map(({store, distance}, i) => {
      const name = el('span', {className: 'name', textContent: store.name});
      if (store.state !== home && !store.name.endsWith(` ${store.state}`)) {
        name.append(el('small', {textContent: store.state}));
      }
      if (home && varies && costs[i] === low) {
        name.append(el('span', {className: 'low', textContent: 'Lowest'}));
      }
      const cost = priceNode(store.prices.regular);
      cost.className = 'cost';
      const button = el('button', {type: 'button'}, name,
          el('span', {
            className: 'miles',
            textContent: distance > .05 ? formatMiles(distance) : '',
          }), cost);
      button.onclick = () => choose(store, home && listOrigin);
      if (store === current) button.setAttribute('aria-current', 'true');
      return el('li', {}, button);
    }));
  }

  let listOrigin = null;

  /**
   * Shows one store. The list stays centered on the origin, so stores can be
   * compared without the list moving.
   */
  function choose(store, origin) {
    listOrigin = origin ||
        {label: store.name, at: store.at, state: store.state};
    showStore(store, listOrigin);
    showList(`Regular near ${listOrigin.label}`,
        nearest(listOrigin.at), store, listOrigin.state || store.state);
    history.replaceState(null, '', `#${store.id}`);
    try {
      localStorage.setItem(SAVED_KEY, store.id);
    } catch { /* Private windows may refuse storage. */ }
  }

  function chooseNearest(origin) {
    choose(nearest(origin.at)[0].store, origin);
  }

  function showCountry() {
    const priced = stores.filter(
        (s) => sellsGas(s) && !perLiter(s) && !looksWrong(s))
        .sort((a, b) => a.prices.regular - b.prices.regular);
    const averages = {};
    for (const grade of ['regular', 'premium', 'diesel']) {
      const all = priced.map((s) => Number(s.prices[grade])).filter(Boolean);
      averages[grade] = all.reduce((a, b) => a + b, 0) / all.length;
    }
    $('#store').textContent = 'U.S. average';
    $('.where').textContent = `${priced.length} Costco gas stations`;
    document.title = 'Costco gas prices';
    setBoard(averages);
    const [low, high] = [priced[0], priced[priced.length - 1]];
    $('.details').replaceChildren(el('p', {}, 'Regular runs from ',
        priceNode(low.prices.regular), ` in ${cityState(low)} to `,
        priceNode(high.prices.regular), ` in ${cityState(high)}.`));
    showList('Lowest regular in the U.S.',
        priced.slice(0, LIST_SIZE).map((store) => ({store, distance: 0})));
  }

  function notice(text) {
    $('.notice').textContent = text;
    $('.notice').hidden = !text;
  }

  // ------------------------------------------------------------------ search

  /** Lower is better; Infinity means no match. */
  function rank(store, query) {
    if (store.keys.name.startsWith(query)) return 0;
    if (store.keys.city.startsWith(query)) return 1;
    const words = store.keys.all.split(' ');
    const found = query.split(' ').every(
        (token) => words.some((word) => word.startsWith(token)));
    return found ? 2 : Infinity;
  }

  async function findPlaces(query) {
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

  async function search() {
    const text = input.value;
    const query = fold(text).replace(/\bcostco\b/g, '').trim();
    if (!query || !stores.length) return close();
    let found = stores.map((store) => ({store, rank: rank(store, query)}))
        .filter((m) => m.rank < Infinity)
        .sort((a, b) => a.rank - b.rank ||
            a.store.name.localeCompare(b.store.name));
    // Loose matches only help when no store name or city matches.
    if (found[0]?.rank < 2) found = found.filter((m) => m.rank < 2);
    const places = await findPlaces(query);
    if (input.value !== text) return;  // A newer search has started.
    matches = [
      ...found.slice(0, 8 - places.length).map(({store}) => ({store})),
      ...places.map((origin) => ({origin})),
    ];
    active = 0;
    showOptions();
  }

  function showOptions() {
    options.replaceChildren(...matches.map((match, i) => {
      const {store, origin} = match;
      const item = el('li', {id: `option-${i}`});
      item.setAttribute('role', 'option');
      if (store) {
        item.append(
            el('span', {className: 'match'}, el('b', {textContent: store.name}),
                fold(store.name) === fold(store.city) ?
                    `, ${store.state}` : ` in ${cityState(store)}`),
            sellsGas(store) ?
                Object.assign(priceNode(store.prices.regular),
                    {className: 'cost'}) :
                el('span', {textContent: store.gas ? 'Closed' : 'No gas'}));
      } else {
        const [closest] = nearest(origin.at);
        item.append(
            el('span', {className: 'match'}, 'Closest to ',
                el('b', {textContent: origin.label})),
            el('span', {textContent: formatMiles(closest.distance)}));
      }
      item.onclick = () => pick(match);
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

  function close() {
    options.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function pick({store, origin}) {
    notice('');
    close();
    input.value = '';
    input.blur();
    if (store) choose(store);
    else chooseNearest(origin);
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
    if (!options.hidden && matches.length) pick(matches[active]);
  });

  $('.near').addEventListener('click', () => {
    const button = $('.near');
    button.setAttribute('aria-busy', 'true');
    const finish = (text) => {
      button.removeAttribute('aria-busy');
      notice(text);
    };
    navigator.geolocation.getCurrentPosition(({coords}) => {
      finish('');
      chooseNearest({label: 'you', at: [coords.latitude, coords.longitude]});
    }, () => finish('Your location is not available. Search by city or ZIP ' +
        'code instead.'), {timeout: 10000, maximumAge: 300000});
  });

  // ------------------------------------------------------------------- start

  function showFromAddress() {
    const id = Number(location.hash.slice(1));
    const store = stores.find((s) => s.id === id);
    if (store) choose(store);
    else showCountry();
  }

  async function start() {
    let data;
    try {
      const response = await fetch(DATA_URL);
      if (!response.ok) throw new Error(response.status);
      data = await response.json();
    } catch {
      notice('Prices could not be loaded. Check your connection and reload.');
      return;
    }
    stores = data.stores;
    for (const store of stores) {
      const name = fold(store.name);
      const city = fold(store.city);
      store.keys = {
        name, city: `${city} ${store.state.toLowerCase()}`,
        all: [name, city, fold(store.state), fold(STATES[store.state] || ''),
          fold(store.address), store.zip, store.id].join(' '),
      };
    }
    const checked = new Date(data.checked);
    const time = checked.toLocaleString([], {
      weekday: 'long', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit',
    });
    $('.checked').textContent = `Prices checked ${time}`;
    if (Date.now() - checked > 1.5 * DAY_MS) {
      notice(`These prices are from ${time}, so the pump may show ` +
          'something different.');
    }
    let saved = null;
    try {
      saved = localStorage.getItem(SAVED_KEY);
    } catch { /* Private windows may refuse storage. */ }
    if (!location.hash && saved) {
      history.replaceState(null, '', `#${saved}`);
    }
    showFromAddress();
    if (document.activeElement === input) search();
  }

  window.addEventListener('hashchange', showFromAddress);
  start();
})();
