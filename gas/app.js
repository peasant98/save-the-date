/**
 * Costco gas price lookup. All searching happens in the browser: the page
 * loads one price file, plus small ZIP and city files only when needed.
 */

import {
  $, STATES, buildBoard, el, findPlaces, fold, formatMiles, isOpenAtAll,
  loadCostco, locate, looksWrong, miles, notice, openStatus, perLiter,
  priceNode, sellsGas, setUpSearch, setting, span, titleCase,
} from './signs.js?v=1';

const SAVED_KEY = 'gas-store';
const LIST_SIZE = 7;
const NEARBY_MILES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const GRADES = {
  regular: 'Regular', premium: 'Premium', diesel: 'Diesel',
  clear: 'No ethanol',
};
const setBoard = buildBoard($('.board dl'), GRADES);
let stores = [];
let listOrigin = null;

const cityState = (store) => `${titleCase(store.city)}, ${store.state}`;

/** The closest stores selling gas, all priced in the same unit. */
function nearest(point) {
  const all = stores.filter(sellsGas)
      .map((store) => ({store, distance: miles(point, store.at)}))
      .sort((a, b) => a.distance - b.distance);
  return all.filter(({store}) => perLiter(store) === perLiter(all[0].store))
      .slice(0, LIST_SIZE)
      .filter(({distance}, i) => i < 3 || distance < NEARBY_MILES);
}

// --------------------------------------------------------------- rendering

/** Shows a message on the sign in place of prices. */
function say(text) {
  $('.empty').textContent = text;
  $('.empty').hidden = !text;
}

function showStore(store, origin) {
  $('#store').textContent = store.name;
  $('.where').textContent =
      `${titleCase(store.address)}, ${cityState(store)} ${store.zip}`;
  document.title = `${store.name} Costco gas prices`;
  const details = $('.details');

  if (!sellsGas(store)) {
    setBoard({});
    say(!store.gas ? 'This Costco has no gas station.' :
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

  setBoard(store.prices, perLiter(store) ? 'liter' : 'gallon');
  say('');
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
  setting(SAVED_KEY, store.id);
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
  say('');
  const [low, high] = [priced[0], priced[priced.length - 1]];
  $('.details').replaceChildren(el('p', {}, 'Regular runs from ',
      priceNode(low.prices.regular), ` in ${cityState(low)} to `,
      priceNode(high.prices.regular), ` in ${cityState(high)}.`));
  showList('Lowest regular in the U.S.',
      priced.slice(0, LIST_SIZE).map((store) => ({store, distance: 0})));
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

async function find(folded) {
  const query = folded.replace(/\bcostco\b/g, '').trim();
  if (!query || !stores.length) return null;
  let found = stores.map((store) => ({store, rank: rank(store, query)}))
      .filter((m) => m.rank < Infinity)
      .sort((a, b) => a.rank - b.rank ||
          a.store.name.localeCompare(b.store.name));
  // Loose matches only help when no store name or city matches.
  if (found[0]?.rank < 2) found = found.filter((m) => m.rank < 2);
  const places = await findPlaces(query);
  return [
    ...found.slice(0, 8 - places.length),
    ...places.map((origin) => ({origin})),
  ];
}

/** Draws one line of the search list: a store, or a place to search near. */
function draw({store, origin}) {
  if (origin) {
    return [
      el('span', {className: 'match'}, 'Closest to ',
          el('b', {textContent: origin.label})),
      el('span', {textContent: formatMiles(nearest(origin.at)[0].distance)}),
    ];
  }
  return [
    el('span', {className: 'match'}, el('b', {textContent: store.name}),
        fold(store.name) === fold(store.city) ?
            `, ${store.state}` : ` in ${cityState(store)}`),
    sellsGas(store) ?
        Object.assign(priceNode(store.prices.regular), {className: 'cost'}) :
        el('span', {textContent: store.gas ? 'Closed' : 'No gas'}),
  ];
}

const search = setUpSearch({
  find, draw,
  pick: ({store, origin}) => store ? choose(store) : chooseNearest(origin),
});

$('.near').addEventListener(
    'click', () => locate((at) => chooseNearest({label: 'you', at})));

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
    data = await loadCostco();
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
  const saved = setting(SAVED_KEY);
  if (!location.hash && saved) {
    history.replaceState(null, '', `#${saved}`);
  }
  showFromAddress();
  if (document.activeElement === $('#q')) search();
}

window.addEventListener('hashchange', showFromAddress);
start();
