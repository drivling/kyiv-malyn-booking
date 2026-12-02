#!/usr/bin/env python3
"""Знімок OpenStreetMap для вулиць і орієнтирів Львова («Доведе», Docs/lviv-transport-2026-12.md, фаза 2, пункт 5).

Львів у ~40 разів більший за Коростень: плитками з офіційного API це сотні важких запитів, а Overpass і Nominatim з
робочого середовища не відповідають. Тому джерело — вивантаження України з Geofabrik (`.osm.pbf`, ≈ 0,9 ГБ), з якого
pyosmium вирізає місто локально. Межа — звʼязок OSM міста Львова (`boundary=administrative`, `name=Львів`, без сіл
громади: там ті самі назви вулиць). Виходять файли того самого вигляду, що в знімка Коростеня:

  osm/streets.json    — дороги з назвою: теги `name`, `old_name`, `highway` і геометрія
  osm/addresses.json  — обʼєкти з `addr:housenumber`: вузол — координати, лінія чи звʼязок — центр
  ../dovede-landmarks/osm/places.json — названі місця (магазини, установи, школи…) для орієнтирів

Запуск з кореня репозиторію (вивантаження й pyosmium — у тимчасовій теці, у git лише знімок):
  curl -L -o /tmp/ukraine.osm.pbf https://download.geofabrik.de/europe/ukraine/ukraine-latest.osm.pbf
  python3 -m venv /tmp/osm-venv && /tmp/osm-venv/bin/pip install osmium
  /tmp/osm-venv/bin/python data/lviv-transport/dovede-streets/fetch_osm.py /tmp/ukraine.osm.pbf
Дані © учасники OpenStreetMap, ліцензія ODbL 1.0.
"""
import datetime
import json
import os
import sys

import osmium

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'osm')
PLACES_OUT = os.path.join(HERE, '..', 'dovede-landmarks', 'osm')
PLACE_KEYS = ('amenity', 'shop', 'office', 'tourism', 'leisure', 'historic', 'healthcare', 'landuse', 'building')
# з запасом навколо міста; точно ріже межа міста
BBOX = (23.85, 49.74, 24.20, 49.92)  # захід, південь, схід, північ
CITY_NAME = 'Львів'
LICENSE = '© учасники OpenStreetMap, ODbL 1.0 — https://www.openstreetmap.org/copyright'


def in_bbox(lat, lon):
    w, s, e, n = BBOX
    return s <= lat <= n and w <= lon <= e


def tags_of(obj):
    return {t.k: t.v for t in obj.tags}


def wanted(tags):
    """Обʼєкт потрібен знімку: дорога з назвою, будинок з номером або назване місце з тегом закладу"""
    if tags.get('highway') and tags.get('name'):
        return True
    if tags.get('addr:housenumber'):
        return True
    return bool(tags.get('name')) and any(k in tags for k in PLACE_KEYS)


def read_relations(pbf):
    """Прохід 1: межа міста й звʼязки-мультиполігони з адресою чи назвою (їх центр — з ліній-членів)"""
    boundary = None
    rels = {}
    for r in osmium.FileProcessor(pbf, osmium.osm.RELATION):
        tags = tags_of(r)
        outer = [m.ref for m in r.members if m.type == 'w' and m.role in ('outer', '')]
        if os.environ.get('LVIV_BOUNDARY_ID') and str(r.id) != os.environ['LVIV_BOUNDARY_ID']:
            pass
        elif tags.get('boundary') == 'administrative' and tags.get('name') == CITY_NAME:
            lvl = tags.get('admin_level')
            print(f'  межа: звʼязок {r.id}, admin_level {lvl}, {len(outer)} ліній', file=sys.stderr)
            # міська межа, а не громада чи район (у громаді — ще села з тими самими назвами вулиць)
            if boundary is None or (lvl or '99') > (boundary[1] or '99'):
                boundary = (r.id, lvl, outer)
        if tags.get('type') == 'multipolygon' and wanted(tags):
            rels[r.id] = (tags, outer)
    if boundary is None:
        raise SystemExit(f'межу «{CITY_NAME}» не знайдено')
    return boundary, rels


def read_elements(pbf, member_ways):
    """Прохід 2: вузли й лінії в рамці, а також усі лінії-члени звʼязків (з координатами вузлів)"""
    nodes, ways, members = [], [], {}
    # вузли без тегів (точки ліній) у Python не потрібні: їхні координати бере індекс `with_locations`
    fp = (
        osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY)
        .with_locations()
        .with_filter(osmium.filter.EmptyTagFilter().enable_for(osmium.osm.NODE))
    )
    for obj in fp:
        if obj.is_node():
            if not obj.location.valid():
                continue
            lat, lon = obj.location.lat, obj.location.lon
            if not in_bbox(lat, lon):
                continue
            tags = tags_of(obj)
            if wanted(tags):
                nodes.append((obj.id, tags, lat, lon))
            continue
        is_member = obj.id in member_ways
        tagged = len(obj.tags) > 0
        if not tagged and not is_member:
            continue
        pts = [(n.location.lat, n.location.lon) for n in obj.nodes if n.location.valid()]
        if not pts or not any(in_bbox(*p) for p in pts):
            continue
        if is_member:
            members[obj.id] = pts
        if tagged:
            tags = tags_of(obj)
            if wanted(tags):
                ways.append((obj.id, tags, pts))
    return nodes, ways, members


def rings_of(way_ids, members):
    """Лінії межі → замкнені кільця (лінії зшиваються кінцями; напрям не важливий)"""
    segs = [list(members[w]) for w in way_ids if w in members]
    rings = []
    while segs:
        ring = segs.pop()
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if ring[0] == ring[-1] and len(ring) > 3:
            rings.append(ring)
    return rings


def inside(pt, rings):
    lat, lon = pt
    hit = False
    for ring in rings:
        j = len(ring) - 1
        for i in range(len(ring)):
            (la1, lo1), (la2, lo2) = ring[i], ring[j]
            if (la1 > lat) != (la2 > lat) and lon < (lo2 - lo1) * (lat - la1) / (la2 - la1) + lo1:
                hit = not hit
            j = i
    return hit


def centre(points):
    return {'lat': round(sum(p[0] for p in points) / len(points), 7), 'lon': round(sum(p[1] for p in points) / len(points), 7)}


def main():
    if len(sys.argv) != 2:
        raise SystemExit('використання: fetch_osm.py <ukraine-latest.osm.pbf>')
    pbf = sys.argv[1]
    print('прохід 1: звʼязки', file=sys.stderr)
    (bid, blvl, bways), rels = read_relations(pbf)
    member_ways = set(bways)
    for _, outer in rels.values():
        member_ways.update(outer)
    print(f'прохід 2: вузли й лінії ({len(rels)} мультиполігонів, {len(member_ways)} ліній-членів)', file=sys.stderr)
    nodes, ways, members = read_elements(pbf, member_ways)
    rings = rings_of(bways, members)
    if not rings:
        raise SystemExit('межу міста не вдалося зшити в кільця')
    print(f'межа: звʼязок {bid} (admin_level {blvl}), {len(rings)} кілець', file=sys.stderr)

    streets, addresses, places = [], [], []

    def keep(kind, oid, tags, pt):
        """Одна точка обʼєкта → адреса й/або місце; дорога — окремо (потрібна геометрія)"""
        if not inside((pt['lat'], pt['lon']), rings):
            return
        pos = {'lat': pt['lat'], 'lon': pt['lon']} if kind == 'node' else {'center': pt}
        if tags.get('addr:housenumber'):
            addresses.append({'type': kind, 'id': oid, 'tags': {k: tags[k] for k in ('addr:housenumber', 'addr:street') if tags.get(k)}, **pos})
        if tags.get('name') and any(k in tags for k in PLACE_KEYS):
            places.append({'type': kind, 'id': oid, 'tags': {k: tags[k] for k in ('name', 'brand', 'addr:street', 'addr:housenumber', *PLACE_KEYS) if tags.get(k)}, **pos})

    for oid, tags, lat, lon in sorted(nodes, key=lambda n: n[0]):
        keep('node', oid, tags, {'lat': round(lat, 7), 'lon': round(lon, 7)})
    for oid, tags, pts in sorted(ways, key=lambda w: w[0]):
        if tags.get('highway') and tags.get('name') and len(pts) >= 2:
            # дорога міста — хоча б третина вершин у межі (траса, що лише торкається міста, не вулиця)
            if sum(1 for p in pts if inside(p, rings)) * 3 >= len(pts):
                streets.append({'type': 'way', 'id': oid, 'geometry': [{'lat': round(la, 7), 'lon': round(lo, 7)} for la, lo in pts], 'tags': {k: tags[k] for k in ('highway', 'name', 'old_name') if tags.get(k)}})
            continue
        keep('way', oid, tags, centre(pts))
    for rid in sorted(rels):
        tags, outer = rels[rid]
        pts = [p for w in outer if w in members for p in members[w]]
        if pts and any(in_bbox(*p) for p in pts):
            keep('relation', rid, tags, centre(pts))

    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PLACES_OUT, exist_ok=True)
    stamp = datetime.date.today().isoformat()
    source = f'download.geofabrik.de ukraine-latest.osm.pbf, межа міста — звʼязок OSM {bid}'
    for folder, name, elements in ((OUT, 'streets', streets), (OUT, 'addresses', addresses), (PLACES_OUT, 'places', places)):
        doc = {'_license': LICENSE, '_source': source, 'fetchedAt': stamp, 'elements': elements}
        with open(os.path.join(folder, f'{name}.json'), 'w', encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
            f.write('\n')
        print(f'{name}: {len(elements)}', file=sys.stderr)


if __name__ == '__main__':
    main()
