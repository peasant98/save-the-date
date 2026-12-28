"""Builds the small ZIP and city lookup files that the /gas/ search uses.

Run once, or when the Census tables change:
  uv run --with timezonefinder tools/gas/build_geo.py ZCTA_TXT PLACE_TXT SUBEST_CSV

Sources (public domain): Census Gazetteer files and city population estimates.
"""

import collections
import csv
import json
import pathlib
import re
import sys
import unicodedata

from timezonefinder import TimezoneFinder

OUT = pathlib.Path(__file__).resolve().parents[2] / 'gas' / 'geo'
SUFFIX = re.compile(
    r'\s+(city and borough|metropolitan government|consolidated government|'
    r'metro government|unified government|urban county|municipality|'
    r'zona urbana|comunidad|city|town|village|borough|CDP)$')
RENAMED = {  # Census names that nobody types.
    ('Athens-Clarke County', 'GA'): 'Athens',
    ('Augusta-Richmond County', 'GA'): 'Augusta',
    ('Boise City', 'ID'): 'Boise',
    ('Lexington-Fayette', 'KY'): 'Lexington',
    ('Louisville/Jefferson County', 'KY'): 'Louisville',
    ('Macon-Bibb County', 'GA'): 'Macon',
    ('Nashville-Davidson', 'TN'): 'Nashville',
    ('Urban Honolulu', 'HI'): 'Honolulu',
}

# The Census point is offshore, by the Farallon Islands.
MOVED = {('San Francisco', 'CA'): (37.775, -122.419)}


def fold(text):
  """Lowercases and strips accents, so the first letter is a-z."""
  text = unicodedata.normalize('NFKD', text)
  return ''.join(c for c in text if not unicodedata.combining(c)).lower()


def read_gazetteer(path):
  with open(path, encoding='utf-8') as f:
    for row in csv.DictReader(f, delimiter='\t'):
      yield {k.strip(): v.strip() for k, v in row.items()}


def write(name, data):
  text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
  (OUT / name).write_text(text, encoding='utf-8')


def build_zips(path):
  """Writes z0.json to z9.json: {zip: [lat, lon, time zone index]}."""
  finder = TimezoneFinder()
  zones, shards = [], collections.defaultdict(dict)
  for row in read_gazetteer(path):
    lat, lon = float(row['INTPTLAT']), float(row['INTPTLONG'])
    zone = finder.timezone_at(lat=lat, lng=lon)
    if zone not in zones:
      zones.append(zone)
    code = row['GEOID']
    shards[code[0]][code] = [round(lat, 3), round(lon, 3), zones.index(zone)]
  for digit, shard in shards.items():
    write(f'z{digit}.json', shard)
  write('zones.json', zones)


def build_places(path, population_path):
  """Writes a.json to z.json: [[name, state, lat, lon], ...], largest first."""
  population = {}
  with open(population_path, encoding='latin-1') as f:
    for row in csv.DictReader(f):
      if row['SUMLEV'] in ('162', '170'):
        population[row['STATE'] + row['PLACE']] = int(row['POPESTIMATE2024'])
  shards = collections.defaultdict(list)
  for row in read_gazetteer(path):
    name = re.sub(r'\s*\(balance\)$', '', row['NAME'])
    name = SUFFIX.sub('', name)
    name = RENAMED.get((name, row['USPS']), name)
    point = (round(float(row['INTPTLAT']), 3),
             round(float(row['INTPTLONG']), 3))
    shards[fold(name)[0]].append((
        -population.get(row['GEOID'], 0), name, row['USPS'],
        *MOVED.get((name, row['USPS']), point)))
  for letter, shard in shards.items():
    write(f'{letter}.json', [row[1:] for row in sorted(shard)])


if __name__ == '__main__':
  OUT.mkdir(parents=True, exist_ok=True)
  build_zips(sys.argv[1])
  build_places(sys.argv[2], sys.argv[3])
