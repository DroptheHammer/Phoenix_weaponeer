import { Fragment } from 'react';
import { CircleMarker, Pane, Polyline } from 'react-leaflet';
import type { RippleImpacts } from '../../lib/rippleSolve';

export type BombString = RippleImpacts & { selected: boolean; color: string };

/** Each ripple as a line and a dot per release. Over the markers: the first bomb is under the TGT disc otherwise. */
export function BombStrings({ strings }: { strings: BombString[] }) {
  return (
    <Pane name="bombs" style={{ zIndex: 620, pointerEvents: 'none' }}>
      {strings.map((s, i) => (
        <Fragment key={`string-${i}`}>
          <Polyline pane="bombs" positions={s.points.map((p) => [p.lat, p.lon])} interactive={false} pathOptions={{ color: s.color, weight: 2, opacity: s.selected ? 0.9 : 0.6 }} />
          {s.points.map((p, j) => (
            <CircleMarker pane="bombs" key={j} center={[p.lat, p.lon]} radius={s.selected ? 5 : 3} interactive={false}
              pathOptions={{ color: '#111827', weight: 1, fillColor: s.color, fillOpacity: 1 }} />
          ))}
        </Fragment>
      ))}
    </Pane>
  );
}
