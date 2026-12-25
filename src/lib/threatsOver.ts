import type { Coordinates } from '../types/waypoint.types';
import type { ThreatInstance } from '../types/threat.types';
import { calculateDistance } from './coordinates';

/**
 * The active threats whose ring covers a point, one entry a system with its
 * count, longest reach first. The attack editor's map frames the attack
 * closely, so a big ring's edge is off the screen and only its tint is left:
 * this puts the name back. Hand it threats already filtered for what the
 * planner may see (`useVisibleMission`).
 */
export function threatsOver(
  point: Coordinates,
  threats: ReadonlyArray<Pick<ThreatInstance, 'systemId' | 'position' | 'status'>>,
  systems: ReadonlyArray<{ id: string; max_range_nm: number; name?: string; nato_designation?: string | null }>,
): { systemId: string; name: string; count: number }[] {
  const byId = new Map(systems.map((s) => [s.id, s]));
  const found = new Map<string, { systemId: string; name: string; count: number; range: number }>();
  for (const t of threats) {
    const system = byId.get(t.systemId);
    if (!system?.max_range_nm || t.status !== 'active' || calculateDistance(point, t.position) > system.max_range_nm) continue;
    const entry = found.get(t.systemId) ?? { systemId: t.systemId, name: system.nato_designation || system.name || t.systemId, count: 0, range: system.max_range_nm };
    entry.count += 1;
    found.set(t.systemId, entry);
  }
  return [...found.values()].sort((a, b) => b.range - a.range).map(({ systemId, name, count }) => ({ systemId, name, count }));
}
