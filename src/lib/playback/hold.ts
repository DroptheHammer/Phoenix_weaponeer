/**
 * A ripple is flown out: the jet stays on the attack line, in its dive, until
 * the last bomb has left, and only then flies the drawn egress, moved along by
 * that much. The card and the map draw the egress from the first release.
 */

import type { Coordinates } from '../../types';
import { calculateDestination } from '../coordinates';
import type { AltitudeModel } from './altitude';
import type { Chain, ChainSeg } from './chain';

export function holdChain(chain: Chain, sRel: number, hold_nm: number, heading_deg: number, rel: Coordinates) {
  const end = calculateDestination(rel, heading_deg, hold_nm);
  const move = (p: Coordinates): Coordinates => ({ lat: p.lat + end.lat - rel.lat, lon: p.lon + end.lon - rel.lon });
  const segs: ChainSeg[] = [];
  let held = false;
  const hold = () => {
    if (held) return;
    held = true;
    segs.push({ a: rel, b: end, style: segs[segs.length - 1]?.style ?? 'attack', s0: sRel, len: hold_nm });
  };
  for (const g of chain.segs) {
    if (g.s0 + g.len <= sRel + 1e-9) segs.push(g);
    else {
      // A segment running across the release is cut there.
      if (g.s0 < sRel - 1e-9) segs.push({ ...g, b: rel, len: sRel - g.s0 });
      hold();
      const from = Math.max(g.s0, sRel);
      segs.push({ ...g, a: move(from > g.s0 ? rel : g.a), b: move(g.b), s0: from + hold_nm, len: g.s0 + g.len - from });
    }
  }
  hold();
  const vertices = chain.vertices.map((v) => (v.s > sRel + 1e-9 || (v.s >= sRel - 1e-9 && v.style.startsWith('egress'))
    ? { ...v, p: move(v.p), s: v.s + hold_nm }
    : v));
  return { chain: { segs, vertices, length_nm: chain.length_nm + hold_nm }, move };
}

/** The same altitudes around the hold: down the dive while bombs leave, then the egress from that lower height to the same top. */
export function holdAltitude(alt: AltitudeModel, sRel: number, hold_nm: number, drop_ft: number): AltitudeModel {
  const rel = alt.at(sRel), low = Math.max(rel - drop_ft, 0), top = alt.at(1e9);
  const at = (s: number) => {
    if (s <= sRel) return alt.at(s);
    if (s <= sRel + hold_nm) return rel + ((low - rel) * (s - sRel)) / hold_nm;
    const was = alt.at(s - hold_nm);
    return top === rel ? was - (rel - low) : low + ((was - rel) / (top - rel)) * (top - low);
  };
  const breakpoints = [...alt.breakpoints.map((s) => (s > sRel ? s + hold_nm : s)), sRel, sRel + hold_nm];
  return { ...alt, at, breakpoints, warnings: rel - drop_ft < 0 ? [...alt.warnings, 'The ripple runs on into the ground: the last bombs cannot be released from this dive.'] : alt.warnings };
}
