import { useRef, useEffect, useState, useCallback } from 'react';
import { platform } from '@platform';
import { useVisibleMission } from '../../hooks/useVisibleMission';
import { useUiStore } from '../../stores/uiStore';
import { useMissionStore } from '../../stores/missionStore';
import { CARD_LIGHTINGS, themeForLighting, type CardLighting } from '../../lib/cardTheme';
import { buildKneeboardCard, kneeboardFilename, type ThreatSystemInfo } from '../../lib/buildKneeboardCard';
import { useSettingsStore } from '../../stores/settingsStore';
import { chooseKneeboardFolder, folderStillThere } from '../../lib/dcsExport';
import {
  claimFilename, entriesToForget, folderNameNote, groupAttacksByFolder, rememberedFolder, type AircraftFolderInfo, type FolderKind,
} from '../../lib/kneeboardExportPlan';
import {
  renderKneeboardCard,
  renderKneeboardCardWithMap,
  mapStatusOf,
  canvasToBase64Png,
  releaseCanvas,
  KNEEBOARD_PIXEL_WIDTH,
  KNEEBOARD_PIXEL_HEIGHT,
  type MapStatus,
} from '../../lib/renderKneeboardCanvas';
import { briefPackFilename, briefPackZip, type PackCard } from '../../lib/briefPack';
import { cachedBasemapTiles, loadBasemapTiles } from '../../lib/kneeboardBasemap';
import { useIsPhone } from '../../hooks/useIsPhone';
import { isRealWorld, REAL_WORLD_SHARE_WARNING } from '../../lib/strikeNearMe';
import { attackCardLabel, exportMapNote, LIGHTING_LABEL, previewMapNote } from './cardText';
import { PhoneCards } from './PhoneCards';
import type { KneeboardCard } from '../../types/kneeboard.types';
import type { DbWeapon, FuzeOption } from '../../types';

interface KneeboardPreviewProps {
  weapons: DbWeapon[];
  fuzeOptions: Map<string, FuzeOption[]>;
  threatSystems: ThreatSystemInfo[];
  aircraft: AircraftFolderInfo[];
  onOpenSettings: () => void;
}

// Preview is shown at half scale to fit the sidebar
const PREVIEW_WIDTH = 384;
const PREVIEW_HEIGHT = 512;

/** The Cards panel: a swipeable carousel on a phone, the picker and export buttons otherwise. */
export function KneeboardPreview(props: KneeboardPreviewProps) {
  const isPhone = useIsPhone();
  return isPhone ? <PhoneCards {...props} /> : <DesktopKneeboardPreview {...props} />;
}

function DesktopKneeboardPreview({ weapons, fuzeOptions, threatSystems, aircraft, onOpenSettings }: KneeboardPreviewProps) {
  // Cards are built from what this planner may see: no author-hidden threat
  // reaches a card unless it was revealed in ⚙ Settings → Admin.
  const mission = useVisibleMission();
  const kneeboardMap = useUiStore((state) => state.kneeboardMap);
  const setKneeboardMap = useSettingsStore((state) => state.setKneeboardMap);
  // The lighting belongs to the mission, so the preview, every export and the brief pack draw the same look.
  const setCardLighting = useMissionStore((state) => state.setCardLighting);
  const theme = themeForLighting(mission?.cardLighting);
  const kneeboardFolders = useSettingsStore((state) => state.settings.kneeboardFolders);
  const setKneeboardFolder = useSettingsStore((state) => state.setKneeboardFolder);

  const [selectedAttackId, setSelectedAttackId] = useState<string>('');
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [mapNote, setMapNote] = useState<string | null>(null);

  // Full-res hidden canvas the preview is scaled down from
  const fullCanvasRef = useRef<HTMLCanvasElement>(null);
  // Scaled preview canvas
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  // Auto-select first attack when mission changes
  useEffect(() => {
    if (mission?.attacks.length) {
      setSelectedAttackId((prev) =>
        mission.attacks.find((a) => a.id === prev) ? prev : mission.attacks[0].id,
      );
    } else {
      setSelectedAttackId('');
    }
  }, [mission]);

  // Re-render whenever selected attack changes. The card is drawn at once with
  // whatever map is cached, then again when the missing tiles arrive.
  useEffect(() => {
    setMapNote(null);
    if (!mission || !selectedAttackId || !fullCanvasRef.current || !previewCanvasRef.current) {
      // Clear preview
      const pCtx = previewCanvasRef.current?.getContext('2d');
      if (pCtx) {
        pCtx.clearRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
        pCtx.fillStyle = '#1E2A3A';
        pCtx.fillRect(0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
        pCtx.fillStyle = '#667788';
        pCtx.font = '14px Arial';
        pCtx.textAlign = 'center';
        pCtx.fillText('Select an attack to preview', PREVIEW_WIDTH / 2, PREVIEW_HEIGHT / 2);
      }
      return;
    }

    const card = buildKneeboardCard(mission, selectedAttackId, weapons, fuzeOptions, threatSystems);
    if (!card) return;

    const fullCanvas = fullCanvasRef.current;
    const previewCanvas = previewCanvasRef.current;
    const pCtx = previewCanvas.getContext('2d');
    if (!pCtx) return;

    const paint = () => {
      const report = renderKneeboardCard(fullCanvas, card, kneeboardMap ? cachedBasemapTiles : undefined, theme);
      previewCanvas.width = PREVIEW_WIDTH;
      previewCanvas.height = PREVIEW_HEIGHT;
      // The card is several times the preview's size, so the smoothing has to be a good
      // one (it is reset by sizing the canvas, hence set here) or the small text shimmers.
      pCtx.imageSmoothingEnabled = true;
      pCtx.imageSmoothingQuality = 'high';
      // The whole card, at whatever size it was drawn: not the card's layout size, which
      // is only the top-left corner of a canvas drawn at a higher scale.
      pCtx.drawImage(fullCanvas, 0, 0, fullCanvas.width, fullCanvas.height, 0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
      // The card is only drawn to be shrunk into the preview; don't hold its 28 MB while idle.
      releaseCanvas(fullCanvas);
      return report;
    };

    const report = paint();
    if (!kneeboardMap || !report?.pending) {
      setMapNote(previewMapNote(mapStatusOf(report, kneeboardMap)));
      return;
    }

    // A slow tile load must not paint over a newer selection.
    let cancelled = false;
    setMapNote('loading map…');
    loadBasemapTiles(report.tiles).then(() => {
      if (cancelled) return;
      setMapNote(previewMapNote(mapStatusOf(paint(), true)));
    });
    return () => {
      cancelled = true;
    };
  }, [mission, selectedAttackId, weapons, fuzeOptions, threatSystems, kneeboardMap, theme]);

  /** Render one card on its own canvas, so a preview redraw can never land between draw and encode. */
  const renderForExport = useCallback(
    async (card: KneeboardCard) => {
      const canvas = document.createElement('canvas');
      try {
        const status = await renderKneeboardCardWithMap(canvas, card, { map: kneeboardMap, theme });
        return { base64: canvasToBase64Png(canvas), status };
      } finally {
        // Export All draws many cards; each canvas is about 28 MB until it is released.
        releaseCanvas(canvas);
      }
    },
    [kneeboardMap, theme],
  );

  /** A "Strike near me" card shows a real location: ask before it is saved out. */
  const realWorldCleared = () =>
    !isRealWorld(mission) || window.confirm(`${REAL_WORLD_SHARE_WARNING}\n\nSave the cards anyway?`);

  const handleExport = useCallback(async () => {
    if (!mission || !selectedAttackId) return;
    const card = buildKneeboardCard(mission, selectedAttackId, weapons, fuzeOptions, threatSystems);
    if (!card || !realWorldCleared()) return;

    const defaultName = kneeboardFilename(card.header.callsign, card.header.targetName, card.header.targetSteerpoint);
    const path = await platform.chooseCardSavePath(defaultName);
    if (!path) return; // user cancelled

    setExporting(true);
    setExportMsg(null);
    try {
      const { base64, status } = await renderForExport(card);
      await platform.writeCard(path, base64);
      setExportMsg(`Saved: ${path.split(/[/\\]/).pop()}${exportMapNote([status])}`);
    } catch (e) {
      setExportMsg(`Error: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  }, [mission, selectedAttackId, weapons, fuzeOptions, threatSystems, renderForExport]);

  const handleExportAll = useCallback(async () => {
    if (!mission || !mission.attacks.length || !realWorldCleared()) return;

    // A folder picker on the desktop; the browser just downloads them all.
    const folder = await platform.chooseFolder(`Select folder for ${mission.attacks.length} kneeboard cards`);
    if (!folder) return; // user cancelled

    setExporting(true);
    setExportMsg(null);
    let saved = 0;
    const errors: string[] = [];
    const statuses: MapStatus[] = [];
    const taken = new Set<string>();

    try {
      for (const attack of mission.attacks) {
        const card = buildKneeboardCard(mission, attack.id, weapons, fuzeOptions, threatSystems);
        if (!card) continue;
        const { base64, status } = await renderForExport(card);
        statuses.push(status);
        const filename = claimFilename(kneeboardFilename(card.header.callsign, card.header.targetName, card.header.targetSteerpoint), taken);
        try {
          await platform.writeCard(await platform.pathInFolder(folder, filename), base64);
          saved++;
        } catch (e) {
          errors.push(`${filename}: ${String(e)}`);
        }
      }
      setExportMsg(
        (errors.length
          ? `Saved ${saved} card(s) with ${errors.length} error(s)`
          : `Saved ${saved} card(s) to ${platform.isWeb ? 'Downloads' : 'folder'}`) + exportMapNote(statuses),
      );
    } catch (e) {
      setExportMsg(`Error: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  }, [mission, weapons, fuzeOptions, threatSystems, renderForExport]);

  /**
   * Each aircraft type's cards go to that type's remembered kneeboard folder.
   * A type with no folder yet (or whose folder has gone) asks once, starting
   * at our best guess, and the answer is remembered in Settings.
   */
  const handleExportToDCS = useCallback(async () => {
    if (!mission || !mission.attacks.length) return;

    setExporting(true);
    setExportMsg(null);
    const lines: string[] = [];
    // Filenames already used in each folder this export — two aircraft types can share one.
    const takenByFolder = new Map<string, Set<string>>();
    const statuses: MapStatus[] = [];
    let anyErrors = false;

    try {
      const { groups, orphans } = groupAttacksByFolder(mission, aircraft);
      for (const group of groups) {
        const info = group.kind;
        let folder = rememberedFolder(kneeboardFolders, info);
        if (!folder || !(await folderStillThere(folder))) {
          setExportMsg(`Choose the DCS kneeboard folder for ${info.name}…`);
          const picked = await chooseKneeboardFolder(info.name, info.folderHint, folder);
          if (!picked) {
            lines.push(`${info.name}: skipped — no folder chosen`);
            continue;
          }
          await setKneeboardFolder(info.key, picked);
          folder = picked;
        }

        let saved = 0;
        const errors: string[] = [];
        const taken = takenByFolder.get(folder) ?? new Set<string>();
        takenByFolder.set(folder, taken);
        for (const attack of group.attacks) {
          const card = buildKneeboardCard(mission, attack.id, weapons, fuzeOptions, threatSystems);
          if (!card) continue;
          const { base64, status } = await renderForExport(card);
          statuses.push(status);
          const filename = claimFilename(kneeboardFilename(card.header.callsign, card.header.targetName, card.header.targetSteerpoint), taken);
          try {
            await platform.writeCard(await platform.pathInFolder(folder, filename), base64);
            saved++;
          } catch (e) {
            errors.push(`${filename}: ${String(e)}`);
          }
        }
        anyErrors ||= errors.length > 0;
        lines.push(`${info.name}: ${saved} card(s) → ${folder}${errors.length ? ` — ${errors.length} error(s): ${errors[0]}` : ''}`);
      }
      if (orphans.length) {
        lines.push(`${orphans.length} attack(s) skipped — their pilot is no longer in the flight`);
      }
      setExportMsg(`${anyErrors ? 'Error: ' : '✓ '}${lines.join('\n')}${exportMapNote(statuses)}`);
    } catch (e) {
      setExportMsg(`Error: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  }, [mission, weapons, fuzeOptions, threatSystems, renderForExport, aircraft, kneeboardFolders, setKneeboardFolder]);

  /**
   * One zip for the whole flight: every pilot's cards in a `Kneeboard/<aircraft>/`
   * layout ready to merge into Saved Games, plus the mission file. Built from
   * what this planner may see, like the cards, so a hidden threat is in neither.
   */
  const handleExportPack = useCallback(async () => {
    if (!mission || !mission.attacks.length || !realWorldCleared()) return;

    setExporting(true);
    setExportMsg(null);
    try {
      const { groups, orphans } = groupAttacksByFolder(mission, aircraft);
      const cards: PackCard[] = [];
      const statuses: MapStatus[] = [];
      for (const group of groups) {
        for (const attack of group.attacks) {
          const card = buildKneeboardCard(mission, attack.id, weapons, fuzeOptions, threatSystems);
          if (!card) continue;
          const { base64, status } = await renderForExport(card);
          statuses.push(status);
          cards.push({
            folder: group.kind.folderHint,
            filename: kneeboardFilename(card.header.callsign, card.header.targetName, card.header.targetSteerpoint),
            png: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
          });
        }
      }
      const zip = briefPackZip({ missionName: mission.name, missionJson: JSON.stringify(mission, null, 2), cards });
      const saved = await platform.saveBriefPack(zip, briefPackFilename(mission.name));
      if (!saved) return; // user cancelled
      setExportMsg(
        `Saved: ${saved.split(/[/\\]/).pop()} — ${cards.length} card(s) + the mission file` +
          (orphans.length ? `\n${orphans.length} attack(s) skipped — their pilot is no longer in the flight` : '') +
          exportMapNote(statuses),
      );
    } catch (e) {
      setExportMsg(`Error: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  }, [mission, weapons, fuzeOptions, threatSystems, renderForExport, aircraft]);

  const resetFolder = useCallback(
    async (kind: FolderKind) => {
      try {
        for (const entry of entriesToForget(kneeboardFolders, kind)) await setKneeboardFolder(entry, null);
      } catch (e) {
        setExportMsg(`Error: ${String(e)}`);
      }
    },
    [kneeboardFolders, setKneeboardFolder],
  );

  if (!mission) {
    return (
      <div className="text-gray-400 text-center py-8 text-sm">
        No mission loaded.
      </div>
    );
  }

  if (!mission.attacks.length) {
    return (
      <div className="text-gray-400 text-center py-8 text-sm">
        No attacks planned yet. Add attacks to generate kneeboard cards.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Hidden full-res canvas for rendering. The card sizes it when it draws. */}
      <canvas ref={fullCanvasRef} className="hidden" />

      {/* Attack selector */}
      <div>
        <label className="block text-xs text-gray-400 mb-1">Select attack</label>
        <select
          value={selectedAttackId}
          onChange={(e) => setSelectedAttackId(e.target.value)}
          className="w-full bg-dcs-dark text-white text-sm rounded px-2 py-1 border border-gray-600"
        >
          {mission.attacks.map((attack) => (
            <option key={attack.id} value={attack.id}>
              {attackCardLabel(mission, attack.id)}
            </option>
          ))}
        </select>
      </div>

      {/* Preview canvas */}
      <div className="flex justify-center">
        <canvas
          ref={previewCanvasRef}
          width={PREVIEW_WIDTH}
          height={PREVIEW_HEIGHT}
          className="border border-gray-600 rounded"
          style={{ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }}
        />
      </div>

      {/* Map under the north-up picture, and the lighting the cards are drawn in. They wrap onto two lines when the map note is long. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
          <input type="checkbox" checked={kneeboardMap} onChange={(e) => void setKneeboardMap(e.target.checked)} />
          Map background
          {mapNote && <span className="text-gray-500">· {mapNote}</span>}
        </label>
        <div className="ml-auto flex items-center gap-2">
          <label htmlFor="card-lighting" className="text-xs text-gray-400">Lighting</label>
          <select
            id="card-lighting"
            value={mission.cardLighting ?? 'day'}
            onChange={(e) => setCardLighting(e.target.value as CardLighting)}
            className="bg-dcs-dark text-white text-sm rounded px-2 py-1 border border-gray-600"
          >
            {CARD_LIGHTINGS.map((lighting) => (
              <option key={lighting} value={lighting}>
                {LIGHTING_LABEL[lighting]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Export controls */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <button
            onClick={handleExport}
            disabled={exporting || !selectedAttackId}
            className="flex-1 bg-dcs-accent hover:bg-red-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium py-1.5 rounded transition-colors"
          >
            {exporting ? 'Saving…' : platform.isWeb ? 'Download Selected' : 'Export Selected'}
          </button>
          <button
            onClick={handleExportAll}
            disabled={exporting}
            className="flex-1 bg-dcs-blue hover:bg-blue-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium py-1.5 rounded transition-colors"
          >
            {exporting ? 'Saving…' : `${platform.isWeb ? 'Download' : 'Export'} All (${mission.attacks.length})`}
          </button>
        </div>

        <button
          onClick={handleExportPack}
          disabled={exporting}
          className="w-full bg-gray-700 hover:bg-gray-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium py-1.5 rounded transition-colors"
        >
          {exporting ? 'Saving…' : '📦 Brief Pack (.zip)'}
        </button>

        {/* The browser has no DCS install to write into. */}
        {!platform.isWeb && (
        <button
          onClick={handleExportToDCS}
          disabled={exporting}
          className="w-full bg-amber-600 hover:bg-amber-700 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium py-1.5 rounded transition-colors"
        >
          {exporting ? 'Saving…' : `🎯 Export All to DCS Folder`}
        </button>
        )}

        {/* Where each aircraft in this mission will export to */}
        {!platform.isWeb && (
        <div className="text-xs text-gray-400 space-y-1">
          {groupAttacksByFolder(mission, aircraft).groups.map(({ kind: info }) => {
            const folder = rememberedFolder(kneeboardFolders, info);
            const nameNote = folderNameNote(folder, info);
            return (
              <div key={info.key}>
              <div className="flex items-center gap-2">
                <span className="text-gray-300 shrink-0">{info.name}:</span>
                <span className={`truncate ${folder ? 'font-mono' : 'text-gray-500'}`} title={folder}>
                  {folder ?? 'asks for its folder on first export'}
                </span>
                {folder && (
                  <button
                    onClick={() => resetFolder(info)}
                    disabled={exporting}
                    className="ml-auto shrink-0 text-dcs-accent hover:underline disabled:opacity-40"
                  >
                    Reset
                  </button>
                )}
              </div>
              {nameNote && <div className="text-amber-400">{nameNote}</div>}
              </div>
            );
          })}
          <button onClick={onOpenSettings} className="text-blue-400 hover:underline">
            All aircraft folders in Settings…
          </button>
        </div>
        )}

        {exportMsg && (
          <div
            className={`text-xs rounded p-2 font-mono whitespace-pre-line break-words ${
              exportMsg.startsWith('Error') ? 'bg-red-900 text-red-200' : 'bg-green-900 text-green-200'
            }`}
          >
            {exportMsg}
          </div>
        )}
      </div>

      {platform.isWeb ? (
        <p className="text-xs text-gray-500">
          Cards download as {KNEEBOARD_PIXEL_WIDTH}×{KNEEBOARD_PIXEL_HEIGHT} PNG: the DCS kneeboard shape at three
          times the size, so the text stays sharp when DCS scales it up. Copy them into{' '}
          <code className="font-mono">Saved Games/DCS/Kneeboard/&lt;aircraft&gt;</code> on the PC you fly on.
        </p>
      ) : (
        <p className="text-xs text-gray-500">
          Cards saved as {KNEEBOARD_PIXEL_WIDTH}×{KNEEBOARD_PIXEL_HEIGHT} PNG: the DCS kneeboard shape at three
          times the size, so the text stays sharp when DCS scales it up. Export to DCS asks once per aircraft
          for its kneeboard folder (usually <code className="font-mono">Saved Games/DCS/Kneeboard/&lt;aircraft&gt;</code>),
          then remembers it.
        </p>
      )}
    </div>
  );
}
