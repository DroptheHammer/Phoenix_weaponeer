import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMissionStore } from '../../stores/missionStore';
import { useUiStore } from '../../stores/uiStore';
import { strikeOf, strikeMembers } from '../../lib/strike';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useVisibleMission } from '../../hooks/useVisibleMission';
import { useProfileStore } from '../../stores/profileStore';
import { copyAttackTo } from '../../lib/copyAttack';
import { InfoButton } from '../common/InfoButton';
import { PlayStrikeButton } from '@playback';

// On demand: the editor is only needed once an attack is opened, and the start-up bundle has a ceiling.
const AttackEditor = lazy(() => import('./AttackEditor').then((m) => ({ default: m.AttackEditor })));
import type { PlaybackSystemRow } from '../playback/types';
import { PROFILE_LABELS } from '../../lib/profileLabels';
import type { DbWeapon, FuzeOption, Attack, Strike } from '../../types';

// What the desktop says in tooltips, written out on a phone (no hover there).
const STRIKE_HINT = 'Plan the flight together: shared IP, mirrored split, spacing over the target';
const UNGROUP_HINT = "Keep every jet's attack as it is, just not coordinated";
const ESTIMATED_HINT = 'Profile not yet flown in DCS';

interface Aircraft {
  id: string;
  name: string;
  dcs_module_name: string;
}

interface AttackListProps {
  weapons: DbWeapon[];
  fuzeOptions: Map<string, FuzeOption[]>;
  aircraft: Aircraft[];
  /** Threat ranges, so auto-build can pick an egress away from the nearest one */
  threatSystems?: PlaybackSystemRow[];
  onAttackSaved?: () => void;
}

export function AttackList({ weapons, fuzeOptions, aircraft, threatSystems, onAttackSaved }: AttackListProps) {
  const { mission, addAttack, removeAttack, removeStrike, setFocusAttackId } = useMissionStore();
  // Copying rebuilds through auto-build, which is threat-aware: it must see only
  // the threats this planner may see (like the attack editor).
  const visibleMission = useVisibleMission();
  const profiles = useProfileStore((s) => s.profiles);
  const [copyMsg, setCopyMsg] = useState<{ text: string; error: boolean } | null>(null);
  // The attack whose Copy menu is open. One value, so only one menu is ever open.
  const [copyMenuFor, setCopyMenuFor] = useState<string | null>(null);
  const hiddenAttackerIds = useUiStore((state) => state.hiddenAttackerIds);
  const selectedAttackId = useUiStore((state) => state.selectedAttackId);
  const selectAttack = useUiStore((state) => state.selectAttack);
  const [showEditor, setShowEditor] = useState(false);
  const [editingAttack, setEditingAttack] = useState<Attack | undefined>(undefined);
  const [startStrike, setStartStrike] = useState(false);
  // A phone has no hover: what the desktop keeps in tooltips is written out,
  // or behind an ⓘ.
  const isPhone = useIsPhone();
  const [showHint, setShowHint] = useState(false);

  const handleAddAttack = () => {
    setEditingAttack(undefined);
    setStartStrike(false);
    setShowEditor(true);
  };

  const handleAddStrike = () => {
    setEditingAttack(undefined);
    setStartStrike(true);
    setShowEditor(true);
  };

  const handleEditAttack = (attack: Attack) => {
    setEditingAttack(attack);
    setStartStrike(false);
    setShowEditor(true);
  };

  const handleCloseEditor = () => {
    setShowEditor(false);
    setEditingAttack(undefined);
  };

  /** Copy an attack to another pilot: a plain attack for them, rebuilt for their aircraft. */
  const handleCopy = (attack: Attack, recipientId: string) => {
    if (!visibleMission || !recipientId) return;
    const recipient = visibleMission.flightMembers.find((m) => m.id === recipientId);
    const copy = copyAttackTo(
      { mission: visibleMission, weapons, profiles, threatSystems: threatSystems ?? [] },
      attack,
      recipientId,
    );
    if (!copy.attack) {
      setCopyMsg({ text: `Could not copy to ${recipient?.callsign ?? 'that pilot'}: ${copy.problems.join('; ')}`, error: true });
      return;
    }
    const id = addAttack(copy.attack);
    setFocusAttackId(id);
    setCopyMsg({ text: [`Copied to ${recipient?.callsign ?? 'that pilot'} as #${copy.attack.sequenceNumber}.`, ...copy.notes].join(' '), error: false });
  };

  // Sort by sequence number
  const sortedAttacks = mission?.attacks
    ? [...mission.attacks].sort((a, b) => a.sequenceNumber - b.sequenceNumber)
    : [];
  // A strike lists once, where its first attack falls, with its jets lead first.
  const listItems: ({ kind: 'attack'; attack: Attack } | { kind: 'strike'; strike: Strike; members: Attack[] })[] = [];
  const listed = new Set<string>();
  for (const attack of sortedAttacks) {
    const strike = mission ? strikeOf(mission, attack.strikeId) : undefined;
    if (!strike) listItems.push({ kind: 'attack', attack });
    else if (!listed.has(strike.id)) {
      listed.add(strike.id);
      listItems.push({ kind: 'strike', strike, members: strikeMembers(mission!, strike.id) });
    }
  }

  const canStrike = (mission?.flightMembers.length ?? 0) > 1;
  const hasStrike = listItems.some((item) => item.kind === 'strike');

  return (
    <div className="h-full flex flex-col">
      {/* Header with add button */}
      <div className="flex justify-between items-center mb-4">
        <div>
          <h3 className="text-lg font-semibold">Attack Plan</h3>
          <p className="text-sm text-gray-400 flex items-center">
            {sortedAttacks.length} attack{sortedAttacks.length !== 1 ? 's' : ''} planned
            {isPhone && (canStrike || hasStrike) && (
              <InfoButton open={showHint} onToggle={() => setShowHint((s) => !s)} label="About strikes" />
            )}
          </p>
        </div>
        <div className="flex gap-2">
          {canStrike && (
            <button
              onClick={handleAddStrike}
              // Its words stay on one line and the button keeps its size: on a phone it is the text beside it that wraps.
              className="border border-cyan-700 text-cyan-200 hover:bg-cyan-950 px-3 py-2 rounded-lg transition-colors shrink-0 whitespace-nowrap"
              title={STRIKE_HINT}
            >
              + Add Strike
            </button>
          )}
          <button
            onClick={handleAddAttack}
            className="bg-dcs-accent hover:bg-red-600 text-white px-4 py-2 rounded-lg transition-colors flex items-center gap-2 shrink-0 whitespace-nowrap"
          >
            <span>+</span>
            <span>Add Attack</span>
          </button>
        </div>
      </div>

      {isPhone && showHint && (
        <div className="-mt-2 mb-3 rounded-lg bg-dcs-dark p-3 text-sm text-gray-300 space-y-1">
          {canStrike && <p><span className="text-cyan-200">+ Add Strike</span> — {STRIKE_HINT}.</p>}
          {hasStrike && <p><span className="text-amber-300">Ungroup</span> — {UNGROUP_HINT}.</p>}
        </div>
      )}

      {copyMsg && (
        <div
          onClick={() => setCopyMsg(null)}
          className={`mb-3 rounded-lg p-2 text-xs cursor-pointer ${copyMsg.error ? 'bg-red-900 text-red-200' : 'bg-green-900 text-green-200'}`}
          title="Click to dismiss"
        >
          {copyMsg.text}
        </div>
      )}

      {/* Attack list: plain attacks, and each strike once, its jets under it, lead first */}
      <div className="flex-1 overflow-y-auto space-y-2">
        {sortedAttacks.length === 0 ? (
          <div className="text-gray-400 text-center py-8">
            <p>No attacks planned.</p>
            <p className="text-sm mt-2">Add attacks to create your mission briefing.</p>
          </div>
        ) : (
          listItems.map((item) => {
            if (item.kind === 'strike') {
              const target = mission?.waypoints.find((w) => w.id === item.members[0]?.targetWaypointId);
              return (
                <div key={item.strike.id} className="rounded-lg border border-cyan-800 bg-cyan-950 bg-opacity-30 p-2 space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="text-sm">
                      <span className="font-semibold text-cyan-200">{item.strike.name}</span>
                      <span className="text-gray-400"> · {target?.name ?? 'no target'} · {item.members.length} jets · {item.strike.spacing_s} s spacing</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <PlayStrikeButton variant="text" title="Watch the strike fly in 3D" fromMission={{ subject: { strikeId: item.strike.id }, weapons, systems: threatSystems }} />
                      <button onClick={() => handleEditAttack(item.members[0])} className="text-gray-400 hover:text-blue-400 px-2 py-1" title="Edit the whole strike">
                        Edit
                      </button>
                      <button
                        onClick={() => removeStrike(item.strike.id)}
                        className="text-gray-400 hover:text-amber-300 px-2 py-1"
                        title="Ungroup: keep every jet's attack as it is, just not coordinated"
                      >
                        Ungroup
                      </button>
                    </div>
                  </div>
                  {item.members.map((attack) => renderRow(attack, `T+${attack.totOffset_s ?? 0}s`))}
                </div>
              );
            }
            return renderRow(item.attack);
          })
        )}
      </div>

      {/* Attack Editor Modal */}
      {showEditor && (
        <Suspense fallback={null}>
        <AttackEditor
          attack={editingAttack}
          startStrike={startStrike}
          onClose={handleCloseEditor}
          onSaved={onAttackSaved}
          weapons={weapons}
          fuzeOptions={fuzeOptions}
          aircraft={aircraft}
          threatSystems={threatSystems}
        />
        </Suspense>
      )}
    </div>
  );

  function renderRow(attack: Attack, strikeBadge?: string) {
            const attacker = mission?.flightMembers.find(
              (m) => m.id === attack.attackerId
            );
            const target = mission?.waypoints.find(
              (w) => w.id === attack.targetWaypointId
            );
            const weapon = weapons.find(w => w.id === attack.weaponId);

            return (
              <div
                key={attack.id}
                onClick={() => {
                  // Select for the highlight, focus for the fly-to. The focus
                  // action also un-hides the attacker, so a selected attack is
                  // never invisible behind the display filter.
                  selectAttack(attack.id);
                  setFocusAttackId(attack.id);
                }}
                className={`rounded-lg p-3 flex items-center justify-between transition-colors cursor-pointer ${
                  selectedAttackId === attack.id
                    ? 'bg-dcs-darker ring-2 ring-amber-400'
                    : 'bg-dcs-navy hover:bg-dcs-darker'
                }`}
              >
                <div className="flex items-center gap-4">
                  <div className="bg-dcs-accent px-2 py-1 rounded text-sm font-bold">
                    #{attack.sequenceNumber}
                  </div>
                  {strikeBadge && <div className="text-xs font-mono text-cyan-200">{strikeBadge}</div>}
                  <div className="bg-dcs-blue px-2 py-1 rounded text-xs">
                    {attack.sourceProfileName ?? PROFILE_LABELS[attack.profileType]}
                    {attack.estimated && <span className="ml-1 text-amber-300" title={ESTIMATED_HINT}>~</span>}
                  </div>
                  <div>
                    <div className="font-medium flex items-center gap-2">
                      <span>{attacker?.callsign ?? 'Unknown'} → {target?.name ?? 'Unknown'}</span>
                      {hiddenAttackerIds.includes(attack.attackerId) && (
                        <span className="text-gray-500 text-xs italic" title="Hidden by the map display filter">
                          {/* On a phone, name where the filter lives. */}
                          {isPhone ? 'hidden on map (Layers)' : 'hidden on map'}
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-gray-400">
                      {weapon?.name || attack.weaponId} × {attack.releaseQuantity} ({attack.releaseMode})
                    </div>
                    {isPhone && attack.estimated && <div className="text-xs text-amber-300">~ {ESTIMATED_HINT}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {/* A strike's jets are played from the strike's header. Strafe, LALD and standoff are not flown in 3D. */}
                  {!strikeBadge && !['high_angle_strafe', 'low_angle_low_drag', 'standoff'].includes(attack.profileType) && (
                    <PlayStrikeButton variant="text" title="Watch this attack fly in 3D" fromMission={{ subject: { attackId: attack.id }, weapons, systems: threatSystems }} />
                  )}
                  {(mission?.flightMembers.length ?? 0) > 1 && (
                    <CopyMenu
                      open={copyMenuFor === attack.id}
                      onToggle={() => setCopyMenuFor(copyMenuFor === attack.id ? null : attack.id)}
                      onClose={() => setCopyMenuFor(null)}
                      pilots={(mission?.flightMembers ?? [])
                        .filter((m) => m.id !== attack.attackerId)
                        .map((m) => ({ id: m.id, callsign: m.callsign, aircraft: aircraft.find((a) => a.id === m.aircraftId)?.name }))}
                      onPick={(pilotId) => handleCopy(attack, pilotId)}
                      isPhone={isPhone}
                    />
                  )}
                  <button
                    onClick={(e) => { e.stopPropagation(); handleEditAttack(attack); }}
                    className="text-gray-400 hover:text-blue-400 px-2 py-1"
                    title="Edit attack"
                  >
                    Edit
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); removeAttack(attack.id); }}
                    className="text-gray-400 hover:text-red-500 p-1"
                    title="Remove attack"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
  }
}

/** Gap between the Copy button and its menu, and the least margin the menu keeps to the screen's edge. */
const MENU_GAP = 4;
const MENU_EDGE = 8;

interface CopyMenuProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  /** The other pilots in the flight: who the attack can be copied to. */
  pilots: { id: string; callsign: string; aircraft?: string }[];
  onPick: (pilotId: string) => void;
  /** Thumb-sized items on a phone. */
  isPhone: boolean;
}

/**
 * "Copy": a plain text button, like Edit, and a small menu of the other pilots
 * that opens from it. The attack list scrolls (in the side panel on a desktop,
 * in the sheet on a phone), so a menu hung off the last rows would be clipped.
 * This one is fixed to the screen, in a portal: placed against the button when
 * it opens (below it if it fits, above if not), and closed by anything that
 * would move the button out from under it.
 */
function CopyMenu({ open, onToggle, onClose, pilots, onPick, isPhone }: CopyMenuProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);

  // Placed once it is measured and before it is painted, so it never shows in the wrong place.
  useLayoutEffect(() => {
    if (!open) {
      setSpot(null);
      return;
    }
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!button || !menu) return;
    const b = button.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = menu;
    const top = b.bottom + MENU_GAP + h <= window.innerHeight - MENU_EDGE ? b.bottom + MENU_GAP : b.top - MENU_GAP - h;
    setSpot({
      left: Math.max(MENU_EDGE, Math.min(b.right - w, window.innerWidth - w - MENU_EDGE)),
      top: Math.max(MENU_EDGE, Math.min(top, window.innerHeight - h - MENU_EDGE)),
    });
  }, [open]);

  // Any press outside it, Escape, or a scroll or resize (the menu is fixed to the
  // screen and would be left behind) closes it, as with the phone's ⋯ menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [open, onClose]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        className="text-gray-400 hover:text-blue-400 px-2 py-1"
        title="Copy this attack to another pilot"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        Copy
      </button>
      {open &&
        createPortal(
          // A click inside the menu must not reach the attack row behind it, which would select it.
          // (A portal's clicks bubble through the React tree, not the page.)
          <div
            ref={menuRef}
            role="menu"
            aria-label="Copy to"
            onClick={(e) => e.stopPropagation()}
            className="fixed w-56 rounded-xl bg-dcs-blue text-white shadow-2xl py-1 z-[1300]"
            style={{ left: spot?.left ?? 0, top: spot?.top ?? 0, visibility: spot ? 'visible' : 'hidden' }}
          >
            <div className="px-4 pt-1 pb-0.5 text-xs text-gray-400">Copy to…</div>
            {pilots.map((pilot) => (
              <button
                key={pilot.id}
                type="button"
                role="menuitem"
                onClick={(e) => { e.stopPropagation(); onPick(pilot.id); onClose(); }}
                className={`block w-full text-left px-4 hover:bg-blue-600 ${isPhone ? 'min-h-[44px] text-base' : 'py-1.5 text-sm'}`}
              >
                {pilot.callsign}
                {pilot.aircraft && <span className="ml-2 text-xs text-gray-300">{pilot.aircraft}</span>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
