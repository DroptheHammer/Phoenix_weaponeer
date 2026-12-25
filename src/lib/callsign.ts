/**
 * Format a DCS callsign for display.
 *
 * DCS can produce several formats:
 *   "Viper12 1-1"  → Rust formats name="Viper12" + flight=1 + element=1 (redundant suffix)
 *   "Viper12"      → compact group name without suffix
 *   "Viper 1-2"    → already correct
 *
 * All of these should display as "Viper 1-2".
 */
export function formatCallsign(cs: string): string {
  // Case 1: "Viper12 1-1" — compact name followed by redundant flight-element suffix
  // Extract the compact part and format it
  const withSuffix = cs.match(/^([A-Za-z]+\d{1,2})\s+\d+-\d+$/);
  if (withSuffix) {
    return formatCompact(withSuffix[1]);
  }

  // Case 2: "Viper12" — compact name with trailing two digits
  return formatCompact(cs);
}

/** "Viper12" → "Viper 1-2", already-formatted strings returned unchanged */
function formatCompact(cs: string): string {
  return cs.replace(/^([A-Za-z]+)(\d)(\d)$/, '$1 $2-$3');
}

/**
 * Normalize a raw DCS callsign string for storage during import.
 * Applies the same logic as formatCallsign so stored data is clean.
 */
export function normalizeImportedCallsign(raw: string): string {
  return formatCallsign(raw);
}

/** Names the DCS mission editor fills in by itself ("Aerial-1", "New Airplane Group"): they say nothing about the flight. */
const STOCK_GROUP_NAME = /^(aerial|rotary|ground|naval|static|unknown|new (airplane|helicopter|vehicle|ship) group)\b/i;

/**
 * The flight as the mission author named its group, always with a flight
 * number: "LANCE" → "LANCE 1", "HAWG-1" → "HAWG 1", "Viper 1 (Hot)" →
 * "Viper 1". This is what FragOrders lists and the squadron says, where the
 * unit's DCS callsign is often one of the stock ones (Uzi, Dodge).
 *
 * Undefined when the callsign should speak instead: no name, a name the editor
 * made up, or the callsign's own word without a number (group "Colt", callsign
 * "Colt 2-1": the callsign knows more).
 */
export function authorFlightName(groupName: string | undefined, groupCallsign: string): string | undefined {
  const clean = (groupName ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/\p{L}/u.test(clean) || STOCK_GROUP_NAME.test(clean)) return undefined;
  const flight = flightGroupOf(formatCallsign(clean));
  const numbered = flight.match(/^(.*?\p{L}.*?)[\s_-]*(\d+)$/u);
  if (numbered) return `${numbered[1]} ${numbered[2]}`;
  const callsignWord = formatCallsign(groupCallsign ?? '').replace(/[\s\d-]+$/, '');
  return callsignWord.toLowerCase() === flight.toLowerCase() ? undefined : `${flight} 1`;
}

/** The imported mission's name: "LANCE 1 (Uzi 1)", keeping the DCS callsign in sight, or "Viper 1-1 - Viper" when the callsign is the name. */
export function importedMissionName(groupCallsign: string, groupName: string): string {
  const named = authorFlightName(groupName, groupCallsign);
  if (!named) return `${groupCallsign} - ${groupName}`;
  const dcs = flightGroupOf(formatCallsign(groupCallsign ?? ''));
  return !dcs || dcs === named || dcs === groupName ? named : `${named} (${dcs})`;
}

/**
 * A jet's callsign as an import stores it: from the author's flight name when
 * there is one ("LANCE 1-2", see `authorFlightName`), else the unit's own, normalized, or, when
 * the mission left it empty, "{name} {flight}-{n}" from the group's callsign
 * (group "Viper 1-1": the second jet is "Viper 1-2", not "Viper 1-1-2"). One
 * function, so the "Choose your flight" step and the imported mission can
 * never name the same jet two ways.
 */
export function importedMemberCallsign(groupCallsign: string, unitCallsign: string, index: number, groupName?: string): string {
  const named = authorFlightName(groupName, groupCallsign);
  if (named) return `${named}-${index + 1}`;
  const own = normalizeImportedCallsign(unitCallsign ?? '');
  if (own) return own;
  const group = groupCallsign ?? '';
  const match = group.match(/^([A-Za-z]+)\s*(\d)/);
  return `${match?.[1] ?? group} ${match?.[2] ?? '1'}-${index + 1}`;
}

/**
 * The flight group a member callsign belongs to.
 *
 * Stored callsigns are already normalized to "Viper 1-1" form by
 * `normalizeImportedCallsign` above, so the element suffix is always a
 * trailing "-N" after the flight number: "Viper 1-1" → "Viper 1". A callsign
 * with no element suffix (or any shape that doesn't match) is returned
 * unchanged — there is no flight entity in the data model, this is purely a
 * string grouping used by the map display filter.
 */
export function flightGroupOf(callsign: string): string {
  const match = callsign.match(/^(.*\s\d+)-\d+$/);
  return match ? match[1] : callsign;
}
