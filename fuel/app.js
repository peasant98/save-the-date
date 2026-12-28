/**
 * Finds the best gas station near a point: the lowest total for one fill,
 * counting the fuel burned driving there and back.
 *
 * Google gives the 20 closest stations with prices, hours and drive times.
 * Costco stations are added from the price file behind /gas/.
 */

import {
  $, buildBoard, clock, el, findPlaces, loadCostco, locate, looksWrong,
  miles, notice, openStatus, perLiter, priceNode, sellsGas, setUpSearch,
  setting, titleCase,
} from '../gas/signs.js?v=1';
import {KEY} from './key.js?v=1';

const SEARCH_URL = 'https://places.googleapis.com/v1/places:searchNearby';
const FIELDS = [
  'places.id', 'places.displayName', 'places.shortFormattedAddress',
  'places.location', 'places.fuelOptions', 'places.currentOpeningHours',
  'places.businessStatus', 'places.timeZone', 'routingSummaries',
];
const RADIUS_M = 16000;
const COSTCO_MILES = 10;
const SAME_PLACE_MILES = .3;

const GRADES = {
  regular: 'Regular', midgrade: 'Mid', premium: 'Premium', diesel: 'Diesel',
};
const GOOGLE_GRADES = {
  REGULAR_UNLEADED: 'regular', MIDGRADE: 'midgrade', PREMIUM: 'premium',
  DIESEL: 'diesel',
};

// What "best" means. The page states the 12 gallons next to every saving.
const GALLONS = 12;
const MILES_PER_GALLON = 25;
const ROAD_FACTOR = 1.3;  // Road miles per straight mile, for added Costcos.
const TOWN_MPH = 25;
const FRESH_DAYS = 3;
const ROWS = 7;

const MEMBERS_ONLY = /\b(costco|sam.?s club|bj.?s wholesale)\b/i;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const setBoard = buildBoard($('.board dl'), GRADES);
let place = null;  // Where the last search was: {label, at}.
let stations = [];
let showAll = false;

// ------------------------------------------------------------------- stations

/** Turns one Google result into a station. */
function fromGoogle(result, route) {
  const leg = route?.legs?.[0];
  const prices = {};
  const listed = result.fuelOptions?.fuelPrices || [];
  for (const {type, price, updateTime} of listed) {
    const grade = GOOGLE_GRADES[type];
    if (!grade || price?.currencyCode !== 'USD') continue;
    prices[grade] = {
      cost: Number(price.units || 0) + (price.nanos || 0) / 1e9,
      seen: Date.parse(updateTime),
    };
  }
  const hours = result.currentOpeningHours;
  const closes = hours?.nextCloseTime && new Date(hours.nextCloseTime)
      .toLocaleTimeString('en-US', {
        hour: 'numeric', minute: '2-digit', timeZone: result.timeZone?.id,
      }).toLowerCase();
  return {
    id: result.id,
    name: result.displayName.text,
    street: (result.shortFormattedAddress || '').split(',')[0],
    at: [result.location.latitude, result.location.longitude],
    prices,
    closed: hours?.openNow === false,
    status: !hours ? '' : !hours.openNow ? 'Closed now' :
        closes ? `Open until ${clock(closes)}` : 'Open 24 hours',
    minutes: leg && Math.max(1, Math.round(parseFloat(leg.duration) / 60)),
    road: leg && leg.distanceMeters / 1609.34,
  };
}

/** Turns one store of the Costco price file into a station. */
function fromCostco(store, distance, checked) {
  const status = openStatus(store);
  const road = distance * ROAD_FACTOR;
  const prices = {};
  for (const [grade, cost] of Object.entries(store.prices)) {
    prices[grade] = {cost: Number(cost), seen: checked};
  }
  return {
    id: `costco-${store.id}`, name: 'Costco', street: titleCase(store.address),
    at: store.at, prices, status, closed: status.startsWith('Closed'),
    road, minutes: Math.max(1, Math.round(road / TOWN_MPH * 60)),
    estimated: true,
  };
}

async function searchGoogle([latitude, longitude]) {
  const response = await fetch(SEARCH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY,
      'X-Goog-FieldMask': FIELDS.join(','),
    },
    body: JSON.stringify({
      includedTypes: ['gas_station'], maxResultCount: 20,
      rankPreference: 'DISTANCE', languageCode: 'en',
      locationRestriction: {
        circle: {center: {latitude, longitude}, radius: RADIUS_M},
      },
      routingParameters: {origin: {latitude, longitude}},
    }),
  });
  if (!response.ok) throw new Error(response.status);
  const {places = [], routingSummaries = []} = await response.json();
  return places.map((result, i) => [result, routingSummaries[i]])
      .filter(([result]) => !/CLOSED/.test(result.businessStatus))
      .map(([result, route]) => fromGoogle(result, route));
}

/** Costco stations within a short drive. Never blocks the page. */
async function searchCostco(at) {
  try {
    const data = await loadCostco();
    const checked = Date.parse(data.checked);
    return data.stores
        .filter((s) => sellsGas(s) && !perLiter(s) && !looksWrong(s))
        .map((store) => [store, miles(at, store.at)])
        .filter(([, distance]) => distance < COSTCO_MILES)
        .map(([store, distance]) => fromCostco(store, distance, checked));
  } catch {
    return [];
  }
}

/** Joins both lists. Costco's own price wins; Google's drive time wins. */
function merge(google, costco) {
  const all = [...google];
  for (const own of costco) {
    const twin = google.find((s) => /costco/i.test(s.name) &&
        miles(s.at, own.at) < SAME_PLACE_MILES);
    if (twin) Object.assign(twin, {prices: own.prices, name: 'Costco'});
    else all.push(own);
  }
  return all;
}

// ------------------------------------------------------------------- choosing

const grade = () => $('.grades :checked').value;
const priceOf = (station) => station.prices[grade()];
const isFresh = (station) =>
    Date.now() - priceOf(station).seen < FRESH_DAYS * DAY_MS;

/** Dollars for one fill, plus the fuel used driving there and back. */
const fillCost = (station) => priceOf(station).cost *
    (GALLONS + 2 * (station.road || 0) / MILES_PER_GALLON);

const smallest = (list, score) =>
    list.reduce((a, b) => (score(b) < score(a) ? b : a), list[0]);

/** Stations with a price for this fuel that this driver can use. */
function usable() {
  const member = $('#member').checked;
  return stations.filter((s) => priceOf(s) &&
      (member || !MEMBERS_ONLY.test(s.name)));
}

/** Can you fill up there now, at a price that is still likely true? */
const isReady = (station) => !station.closed && isFresh(station);

/** The best station and the closest one, among those that are ready. */
function decide(list) {
  const ready = list.filter(isReady);
  return {
    best: smallest(ready, fillCost),
    closest: smallest(ready, (s) => s.minutes ?? Infinity),
  };
}

// ------------------------------------------------------------------ rendering

const drive = ({minutes, estimated}) =>
  minutes ? `${estimated ? 'about ' : ''}${minutes} min` : '';

function ago(time) {
  const hours = (Date.now() - time) / HOUR_MS;
  if (hours < 1) return 'in the last hour';
  const [n, unit] = hours < 24 ? [Math.floor(hours), 'hour'] :
      [Math.floor(hours / 24), 'day'];
  return `${n} ${unit}${n > 1 ? 's' : ''} ago`;
}

/** One plain sentence on why to pick this station, or not. */
function reason(station, best, closest) {
  const money = (dollars) => `$${dollars.toFixed(2)}`;
  if (station === best) {
    if (best === closest) return 'It is also the closest station.';
    const saved = fillCost(closest) - fillCost(best);
    return `Saves ${money(saved)} on ${GALLONS} gallons over ` +
        `${closest.name}, the closest at ${drive(closest)}. ` +
        'The extra drive is counted.';
  }
  if (!isFresh(station)) return 'This price is old, so check before you go.';
  if (!best) return '';
  const extra = fillCost(station) - fillCost(best);
  return `Costs ${money(Math.max(0, extra))} more on ${GALLONS} gallons than ` +
      `${best.name}, counting the drive.`;
}

function showStation(station, {best, closest}) {
  const price = priceOf(station);
  $('.verdict').hidden = station !== best;
  $('.verdict').textContent = 'Go here';
  $('#store').textContent = station.name;
  $('.where').textContent = station.street;
  setBoard({[grade()]: price.cost});
  const facts = [drive(station) && `${drive(station)} drive`,
    station.status.toLowerCase()].filter(Boolean).join(', ');
  const goal = new URLSearchParams({
    api: 1, destination: `${station.name}, ${station.street}`,
  });
  if (station.estimated) goal.set('destination', station.at.join(','));
  else goal.set('destination_place_id', station.id);
  $('.details').replaceChildren(
      el('p', {
        className: 'open',
        textContent: facts.charAt(0).toUpperCase() + facts.slice(1),
      }),
      el('p', {textContent: reason(station, best, closest)}),
      el('p', {
        className: 'soft', textContent: `Price seen ${ago(price.seen)}.` +
            (MEMBERS_ONLY.test(station.name) ? ' Members only.' : ''),
      }),
      el('a', {
        className: 'go', target: '_blank', rel: 'noopener',
        href: `https://www.google.com/maps/dir/?${goal}`,
        textContent: 'Directions',
      }));
}

function row(station, current, best) {
  const name = el('span', {className: 'name', textContent: station.name});
  const note = station === best ? 'Best' : station.closed ? 'Closed' :
      !isFresh(station) ? ago(priceOf(station).seen).replace('ago', 'old') : '';
  if (note) name.append(el('span', {className: 'low', textContent: note}));
  name.append(el('span', {className: 'street', textContent: station.street}));
  const cost = priceNode(priceOf(station).cost);
  cost.className = 'cost';
  const button = el('button', {
    type: 'button', onclick: () => {
      render(station);
      $('.totem').scrollIntoView({block: 'nearest', behavior: 'smooth'});
    },
  }, name, el('span', {
    className: 'miles', textContent: drive(station).replace('about ', '~'),
  }), cost);
  button.classList.toggle('off', !isReady(station));
  if (station === current) button.setAttribute('aria-current', 'true');
  return el('li', {}, button);
}

/** Draws both signs. Without a chosen station, the best one is shown. */
function render(chosen) {
  if (!place) return;
  // Cheapest first, with closed stations and old prices at the end.
  const list = usable().sort((a, b) => isReady(b) - isReady(a) ||
      priceOf(a).cost - priceOf(b).cost);
  const choice = decide(list);
  const current = chosen || choice.best || list[0];
  const fuel = GRADES[grade()].toLowerCase();
  $('.guide').hidden = !list.length;
  if (!current) {
    showMessage(`No ${fuel} prices near ${place.label}`,
        'Try another fuel or a nearby city.');
    return;
  }
  showStation(current, choice);
  $('#guide-title').textContent = `${GRADES[grade()]} near ${place.label}`;
  const shown = showAll ? list : list.slice(0, ROWS);
  $('.list').replaceChildren(
      ...shown.map((s) => row(s, current, choice.best)));
  $('.more').hidden = shown.length === list.length;
  $('.more').textContent = `Show ${list.length - shown.length} more`;
  const missing = stations.filter((s) => !priceOf(s)).length;
  $('.unpriced').hidden = !missing;
  $('.unpriced').textContent = `${missing} more ` +
      `${missing === 1 ? 'station has' : 'stations have'} no ${fuel} price.`;
}

/** The page before any search. */
function showWelcome() {
  showMessage('Find gas near you',
      'One answer: the best price once the drive is counted.');
  $('.details').replaceChildren(el('button', {
    className: 'go', type: 'button', textContent: 'Use my location',
    onclick: searchHere,
  }));
}

/** Shows words on the price sign, over dark digits. */
function showMessage(title, text) {
  $('.verdict').hidden = true;
  $('#store').textContent = title;
  $('.where').textContent = text;
  setBoard({[grade()]: null});
  $('.details').replaceChildren();
}

// --------------------------------------------------------------------- search

async function searchNear(where) {
  place = where;
  stations = [];
  showAll = false;
  $('.guide').hidden = true;
  showMessage('Checking prices', `Stations near ${where.label}`);
  try {
    const [google, costco] = await Promise.all(
        [searchGoogle(where.at), searchCostco(where.at)]);
    if (place !== where) return;  // A newer search has started.
    stations = merge(google, costco);
    render();
  } catch (error) {
    if (place !== where) return;
    place = null;
    showMessage('Prices did not load', 'No station to show yet.');
    notice(error.message === '429' ?
        'Today’s free searches are used up. They start again at midnight ' +
        'Pacific time.' :
        'Google did not answer. Wait a minute, then search again.');
  }
}

setUpSearch({
  find: findPlaces,
  draw: ({label}) => [
    el('span', {className: 'match'}, 'Gas near ',
        el('b', {textContent: label})),
  ],
  pick: searchNear,
});

const searchHere = () => locate((at) => searchNear({label: 'you', at}));
$('.near').addEventListener('click', searchHere);
$('.more').addEventListener('click', () => {
  showAll = true;
  render();
});

const savedGrade = setting('fuel-grade');
if (GRADES[savedGrade]) $(`.grades [value="${savedGrade}"]`).checked = true;
$('#member').checked = setting('fuel-member') !== 'no';
$('.grades').addEventListener('change', () => {
  setting('fuel-grade', grade());
  if (place) render();
  else showWelcome();
});
$('#member').addEventListener('change', (event) => {
  setting('fuel-member', event.target.checked ? 'yes' : 'no');
  render();
});

showWelcome();
// Drivers who already allowed their location get the answer without a tap.
navigator.permissions?.query({name: 'geolocation'}).then(({state}) => {
  if (state === 'granted') searchHere();
}).catch(() => {});
