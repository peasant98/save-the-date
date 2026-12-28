"""Collects every U.S. Costco's gas prices into one small JSON file.

Costco's store finder returns the 50 stores nearest a point, with prices and
gas hours. This asks around the country, slowly, until every ZIP code lies
inside an answered circle, so new stores show up by themselves.

  python3 tools/gas/update_prices.py OUT.json
"""

import datetime
import json
import math
import pathlib
import sys
import time
import urllib.parse
import urllib.request

GEO = pathlib.Path(__file__).resolve().parents[2] / 'gas' / 'geo'
URL = 'https://www.costco.com/AjaxWarehouseBrowseLookupView?'
HEADERS = {
    'User-Agent': 'gas-price-page/1.0',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.5',
}
PAUSE_S = 1.5
MIN_STORES = 500  # Fewer means the source changed; keep the old file.


def miles(a, b):
  """Great-circle distance between two (lat, lon) points."""
  lat1, lon1, lat2, lon2 = map(math.radians, (*a[:2], *b[:2]))
  h = (math.sin((lat2 - lat1) / 2)**2 +
       math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2)**2)
  return 7917.5 * math.asin(math.sqrt(h))


def fetch_nearest(point):
  query = urllib.parse.urlencode({
      'langId': -1, 'numOfWarehouses': 50, 'populateWarehouseDetails': 'true',
      'latitude': point[0], 'longitude': point[1], 'countryCode': 'US'})
  request = urllib.request.Request(URL + query, headers=HEADERS)
  with urllib.request.urlopen(request, timeout=30) as response:
    return json.load(response)[1:]  # The first item is only a flag.


def load_zips():
  zones = json.loads((GEO / 'zones.json').read_text())
  zips = []
  for path in sorted(GEO.glob('z[0-9].json')):
    for lat, lon, zone in json.loads(path.read_text()).values():
      zips.append((lat, lon, zones[zone]))
  return zips


def collect(zips):
  """Returns {store id: raw store}, covering every ZIP code."""
  stores = {}
  left = zips
  while left:
    center = left[0]
    found = fetch_nearest(center)
    stores.update((s['stlocID'], s) for s in found)
    radius = max(
        miles(center, (s['latitude'], s['longitude'])) for s in found)
    left = [z for z in left[1:] if miles(center, z) > radius]
    time.sleep(PAUSE_S)
  return stores


def compact(store, zips):
  """Keeps only what the page shows."""
  point = (store['latitude'], store['longitude'])
  prices = store.get('gasPrices') or {}
  return {
      'id': store['stlocID'],
      'name': store['locationName'].strip(),
      'address': store['address1'].strip(),
      'city': store['city'].strip(),
      'state': store['state'].strip(),
      'zip': store['zipCode'][:5],
      'at': point,
      'zone': min(zips, key=lambda z: miles(point, z))[2],
      'gas': store['hasGasDepartment'],
      'prices': {k: v for k, v in prices.items()
                 if k not in ('warehouseid', 'oid')},
      'hours': [[h['title'].strip(' .'), h['code'], h.get('time', '')]
                for h in store.get('gasStationHours') or []],
      'holidays': [
          [h['holidayDate'], h['holidayName'], h['holidayCode'],
           h['holidayHours']]
          for h in store.get('upcomingHolidaysForGas') or []],
  }


def main():
  zips = load_zips()
  stores = collect(zips)
  priced = sum(bool(s.get('gasPrices')) for s in stores.values())
  print(f'{len(stores)} stores, {priced} with gas prices')
  if priced < MIN_STORES:
    sys.exit('Too few prices, so nothing was written.')
  now = datetime.datetime.now(datetime.timezone.utc)
  data = {
      'checked': now.isoformat(timespec='seconds'),
      'stores': [compact(stores[i], zips) for i in sorted(stores)],
  }
  pathlib.Path(sys.argv[1]).write_text(
      json.dumps(data, ensure_ascii=False, separators=(',', ':')))


if __name__ == '__main__':
  main()
