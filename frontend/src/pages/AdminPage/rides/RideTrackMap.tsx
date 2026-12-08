import { useEffect, useMemo } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import type { AdminRideDetail } from '@/types';
import { resolveMapTiles } from '../../LocalTransportPage/mapTiles';
import { kyivClock, type CountedStop } from './ridesText';

type LatLng = [number, number];

function FitBounds({ points }: { points: LatLng[] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 1) map.fitBounds(points, { padding: [24, 24] });
    else if (points.length === 1) map.setView(points[0], 15);
  }, [map, points]);
  return null;
}

/**
 * Карта однієї поїздки (адмінка «Поїздки»): сірим — лінії маршруту з плану поїздки, синім — трек телефона (від
 * посадки до місця, куди доїхали транспортом), кружками — зупинки: посадка, зараховані й проїхані без зарахування.
 * Окремий чанк: Leaflet вантажиться, лише коли відкрили поїздку.
 */
export default function RideTrackMap({ detail, passes, stopName }: { detail: AdminRideDetail; passes: CountedStop[]; stopName: (id: string) => string }) {
  const tiles = useMemo(() => resolveMapTiles({ url: import.meta.env.VITE_MAP_TILES_URL, attribution: import.meta.env.VITE_MAP_TILES_ATTRIBUTION }), []);
  const chains = useMemo(
    () => (detail.plan?.chains ?? []).map((c) => ({ key: c.key, line: c.lat.map((lat, i): LatLng => [lat, c.lng[i]]) })).filter((c) => c.line.length > 1),
    [detail.plan],
  );
  const track = useMemo(() => detail.track.map((p): LatLng => [p.lat, p.lng]), [detail.track]);
  /** координати зупинок — із плану: датасет міг змінитися після поїздки */
  const stopAt = useMemo(() => {
    const m = new Map<string, LatLng>();
    for (const c of detail.plan?.chains ?? []) c.ids.forEach((id, i) => { if (!c.technical[i] && !m.has(id)) m.set(id, [c.lat[i], c.lng[i]]); });
    return m;
  }, [detail.plan]);
  // один масив на всі рендери: новий щоразу змусив би FitBounds знову підганяти карту під лінії
  const bounds = useMemo(() => (track.length ? track : chains.flatMap((c) => c.line)), [track, chains]);
  if (!bounds.length) return <p className="admin-rides-dim">Немає ні треку, ні ліній маршруту, щоб показати карту.</p>;

  return (
    <MapContainer className="admin-rides-map" center={bounds[0]} zoom={14} scrollWheelZoom>
      <TileLayer url={tiles.url} attribution={tiles.attribution} />
      <FitBounds points={bounds} />
      {chains.map((c) => (
        <Polyline key={c.key} positions={c.line} pathOptions={{ color: '#8a9aa0', weight: 3, opacity: 0.7 }} />
      ))}
      {track.length > 1 ? <Polyline positions={track} pathOptions={{ color: '#0077c8', weight: 5, opacity: 0.9 }} /> : null}
      {track.length === 1 ? <CircleMarker center={track[0]} radius={5} pathOptions={{ color: '#0077c8' }} /> : null}
      {passes.map((p, i) => {
        const at = stopAt.get(p.stopId);
        if (!at) return null;
        const color = p.boarding ? '#0a7a55' : p.counted ? '#0077c8' : '#8a9aa0';
        return (
          <CircleMarker key={`${p.stopId}-${i}`} center={at} radius={7} pathOptions={{ color, fillColor: '#fff', fillOpacity: 1, weight: 3 }}>
            <Tooltip>
              {stopName(p.stopId)} · {p.boarding ? 'посадка' : p.counted ? 'зараховано' : 'не зараховано'} · {kyivClock(p.at)}
            </Tooltip>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}
