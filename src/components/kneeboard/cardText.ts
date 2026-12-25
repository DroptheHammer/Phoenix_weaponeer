import type { Mission } from '../../types/mission.types';
import type { MapStatus } from '../../lib/renderKneeboardCanvas';
import { getProfileLabel } from '../../lib/buildKneeboardCard';
import type { CardLighting } from '../../lib/cardTheme';

/** What each card lighting is called in the Lighting picker, desktop and phone. */
export const LIGHTING_LABEL: Record<CardLighting, string> = { day: 'Day', night: 'Night', nvg: 'NVG' };

/** "Viper 1-1 → TGT1 (30° DIVE CCIP · CCIP)", the card's own words: which card is which, in the picker and under each card. */
export function attackCardLabel(mission: Mission, attackId: string): string {
  const attack = mission.attacks.find((a) => a.id === attackId);
  if (!attack) return attackId;
  const attacker = mission.flightMembers.find((m) => m.id === attack.attackerId);
  const target = mission.waypoints.find((w) => w.id === attack.targetWaypointId);
  const callsign = attacker?.callsign ?? '?';
  const targetName = target?.name ?? '?';
  return `${callsign} → ${targetName} (${getProfileLabel(attack)})`;
}

/** The preview's one-line map status, or nothing when there is nothing to say. */
export function previewMapNote(status: MapStatus): string | null {
  if (status === 'unavailable') return 'map unavailable (offline?)';
  if (status === 'partial') return 'map incomplete';
  return null;
}

/** Appended to an export message when a card went out without all of its map. */
export function exportMapNote(statuses: MapStatus[]): string {
  if (statuses.includes('unavailable')) return ' — map tiles unavailable, saved without map';
  if (statuses.includes('partial')) return ' — map incomplete on some cards';
  return '';
}
