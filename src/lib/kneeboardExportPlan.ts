import type { Attack } from '../types/attack.types';
import type { FlightMember } from '../types/flight.types';

/** The slice of an aircraft database row that kneeboard export needs. */
export interface AircraftFolderInfo {
  id: string;
  name: string;
  /** The database's guess at the DCS kneeboard folder name — only ever aims the picker. */
  kneeboard_path: string;
}

/** One DCS version of an aircraft the planner treats as a single type. */
export interface JetVariant {
  /** DCS's own type name, which is also its kneeboard folder's name. */
  dcsType: string;
  name: string;
}

/**
 * The aircraft that DCS splits into several types, each with a kneeboard
 * folder of its own; the first is what a pilot with no known type gets. Type
 * names: pydcs planes.py (generated from the game), the flyable ones. The
 * F-14 folders were also seen in a real DCS install (issue 7), except the
 * early 135-GR's.
 */
export const JET_VARIANTS: Record<string, JetVariant[]> = {
  f14: [
    { dcsType: 'F-14B', name: 'F-14B Tomcat' },
    { dcsType: 'F-14BU', name: 'F-14B(U) Tomcat' },
    { dcsType: 'F-14A-135-GR', name: 'F-14A-135-GR Tomcat' },
    { dcsType: 'F-14A-135-GR-Early', name: 'F-14A-135-GR Early Tomcat' },
    { dcsType: 'F-14A-95-GR', name: 'F-14A-95-GR Tomcat' },
  ],
  a10c: [
    { dcsType: 'A-10C_2', name: 'A-10C II Warthog' },
    { dcsType: 'A-10C', name: 'A-10C Warthog' },
  ],
  f1: [
    { dcsType: 'Mirage-F1CE', name: 'Mirage F1CE' },
    { dcsType: 'Mirage-F1EE', name: 'Mirage F1EE' },
    { dcsType: 'Mirage-F1BE', name: 'Mirage F1BE' },
  ],
};

/** One kneeboard folder's worth of jets: an aircraft type, or one variant of it. */
export interface FolderKind {
  /** What the remembered folder is filed under in Settings. */
  key: string;
  aircraftId: string;
  name: string;
  /** What DCS calls the folder. */
  folderHint: string;
}

/** Which kneeboard folder a pilot's cards belong in. */
export function folderKind(aircraftId: string, dcsType: string | undefined, aircraft: AircraftFolderInfo[]): FolderKind {
  const variants = JET_VARIANTS[aircraftId];
  if (variants) {
    const variant = variants.find((v) => v.dcsType === dcsType) ?? variants[0];
    return { key: variant.dcsType, aircraftId, name: variant.name, folderHint: variant.dcsType };
  }
  const row = aircraft.find((a) => a.id === aircraftId);
  // An aircraft the database does not know: the import's own type name is the best guess there is.
  return { key: aircraftId, aircraftId, name: row?.name || dcsType || aircraftId, folderHint: row?.kneeboard_path || dcsType || aircraftId };
}

/** Every folder the Settings list offers, variants on their own rows. */
export function allFolderKinds(aircraft: AircraftFolderInfo[]): FolderKind[] {
  return aircraft.flatMap((a) =>
    JET_VARIANTS[a.id] ? JET_VARIANTS[a.id].map((v) => folderKind(a.id, v.dcsType, aircraft)) : [folderKind(a.id, undefined, aircraft)],
  );
}

const lastSegment = (path: string) => path.split(/[/\\]/).filter(Boolean).pop()?.toLowerCase() ?? '';

/**
 * Up to 0.4.1 one folder served every variant of an aircraft, filed under the
 * aircraft's id. That choice now belongs to the variant whose folder it is; one
 * that is named after no variant stays with the usual one.
 */
function olderChoice(folders: Record<string, string>, kind: FolderKind): string | undefined {
  const older = kind.key === kind.aircraftId ? undefined : folders[kind.aircraftId];
  if (!older) return undefined;
  const variants = JET_VARIANTS[kind.aircraftId];
  const owner = variants.find((v) => v.dcsType.toLowerCase() === lastSegment(older)) ?? variants[0];
  return owner.dcsType === kind.key ? older : undefined;
}

/** The folder remembered for these jets, if any. */
export function rememberedFolder(folders: Record<string, string>, kind: FolderKind): string | undefined {
  return folders[kind.key] ?? olderChoice(folders, kind);
}

/** The Settings entries to forget so that these jets ask again. */
export function entriesToForget(folders: Record<string, string>, kind: FolderKind): string[] {
  return [...(folders[kind.key] ? [kind.key] : []), ...(olderChoice(folders, kind) ? [kind.aircraftId] : [])];
}

/** A folder DCS does not name after these jets: their cards may never show. Said, not blocked. */
export function folderNameNote(folder: string | undefined, kind: FolderKind): string | null {
  if (!folder || lastSegment(folder) === kind.folderHint.toLowerCase()) return null;
  return `DCS looks for this jet's cards in a folder named ${kind.folderHint}`;
}

export interface AircraftExportGroup {
  kind: FolderKind;
  attacks: Attack[];
}

/**
 * Cards grouped by the attacker's kneeboard folder, in the order each first
 * appears. Each aircraft, and each variant DCS keeps apart, goes to its own:
 * an A-10's cards in an F-16 folder are cards DCS never shows the A-10 pilot.
 * Attacks whose pilot has left the flight come back separately rather than
 * going anywhere.
 */
export function groupAttacksByFolder(
  mission: { attacks: Attack[]; flightMembers: FlightMember[] },
  aircraft: AircraftFolderInfo[],
): { groups: AircraftExportGroup[]; orphans: Attack[] } {
  const groups: AircraftExportGroup[] = [];
  const orphans: Attack[] = [];
  for (const attack of mission.attacks) {
    const pilot = mission.flightMembers.find((m) => m.id === attack.attackerId);
    if (!pilot?.aircraftId) {
      orphans.push(attack);
      continue;
    }
    const kind = folderKind(pilot.aircraftId, pilot.dcsType, aircraft);
    const group = groups.find((g) => g.kind.key === kind.key);
    if (group) group.attacks.push(attack);
    else groups.push({ kind, attacks: [attack] });
  }
  return { groups, orphans };
}

/**
 * `name`, or `name_2.png`, `name_3.png`… — the first one not yet taken in this
 * export, which it then marks taken. Two attacks by the same pilot on the same
 * target used to share a filename, so the second card silently replaced the
 * first. Compared case-insensitively, because Windows and macOS folders are.
 */
export function claimFilename(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem}_${n}${extension}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}
