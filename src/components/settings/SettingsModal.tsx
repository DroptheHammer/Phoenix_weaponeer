import { useEffect, useState } from 'react';
import { useSettingsStore } from '../../stores/settingsStore';
import { useUiStore } from '../../stores/uiStore';
import { platform } from '@platform';
import { Modal } from '../common/Modal';
import { chooseKneeboardFolder, folderStillThere } from '../../lib/dcsExport';
import { allFolderKinds, entriesToForget, folderNameNote, rememberedFolder, type FolderKind } from '../../lib/kneeboardExportPlan';
import type { AircraftFolderInfo } from '../../lib/kneeboardExportPlan';
import { SPLASH_SECONDS_DEFAULT, SPLASH_SECONDS_MAX, cleanSplashSeconds } from '../../lib/splash';

interface SettingsModalProps {
  aircraft: AircraftFolderInfo[];
  onClose: () => void;
}

/**
 * Preferences that outlive a mission. First section: where each aircraft
 * type's kneeboard cards go in DCS. Add later sections below it.
 */
export function SettingsModal({ aircraft, onClose }: SettingsModalProps) {
  const kneeboardFolders = useSettingsStore((state) => state.settings.kneeboardFolders);
  const warning = useSettingsStore((state) => state.warning);
  const setKneeboardFolder = useSettingsStore((state) => state.setKneeboardFolder);

  // The splash time: typed freely, kept as the settings keep it (0 to 10 seconds, in tenths) when the box is left.
  const splashSeconds = useSettingsStore((state) => state.settings.splashSeconds);
  const setSplashSeconds = useSettingsStore((state) => state.setSplashSeconds);
  const [splashText, setSplashText] = useState(splashSeconds.toFixed(1));
  const commitSplash = (text: string) => {
    const seconds = cleanSplashSeconds(text);
    setSplashText(seconds.toFixed(1));
    if (seconds !== splashSeconds) void setSplashSeconds(seconds);
  };

  const reveal = useUiStore((state) => state.revealHidden);
  const setRevealHidden = useUiStore((state) => state.setRevealHidden);
  // Tucked away by default; open when a switch is already on, so it is never
  // on without being visible.
  const [showAdmin, setShowAdmin] = useState(reveal.onPlanner || reveal.onMap);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Remembered folders that are no longer on disk. */
  const [gone, setGone] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      Object.values(kneeboardFolders).map(async (folder) => [folder, await folderStillThere(folder)] as const),
    ).then((results) => {
      if (!cancelled) setGone(new Set(results.filter(([, exists]) => !exists).map(([folder]) => folder)));
    });
    return () => {
      cancelled = true;
    };
  }, [kneeboardFolders]);

  const run = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  };

  const choose = (kind: FolderKind) =>
    run(kind.key, async () => {
      const picked = await chooseKneeboardFolder(kind.name, kind.folderHint, rememberedFolder(kneeboardFolders, kind));
      if (picked) await setKneeboardFolder(kind.key, picked);
    });

  const reset = (kind: FolderKind) =>
    run(kind.key, async () => {
      for (const entry of entriesToForget(kneeboardFolders, kind)) await setKneeboardFolder(entry, null);
    });

  return (
    <Modal title="Settings" onClose={onClose} widthClass="w-full max-w-3xl mx-4">
        <div className="space-y-3">
          {/* The browser has no DCS install, so no folders to choose. */}
          {!platform.isWeb && (
          <>
          <div>
            <h3 className="font-medium text-dcs-accent">DCS kneeboard folders</h3>
            <p className="text-xs text-gray-400 mt-1">
              Where <span className="text-gray-300">Export All to DCS Folder</span> puts each aircraft's cards.
              DCS keeps one folder per variant. An aircraft with no folder asks the first time you export it, then remembers your choice.
              Reset makes it ask again.
            </p>
          </div>

          {(warning || error) && (
            <div className="text-xs rounded p-2 bg-red-900 text-red-200 font-mono">{error ?? warning}</div>
          )}

          <div className="space-y-1">
            {allFolderKinds(aircraft).map((ac) => {
              const folder = rememberedFolder(kneeboardFolders, ac);
              const nameNote = folderNameNote(folder, ac);
              const busy = busyId === ac.key;
              return (
                <div key={ac.key} className="bg-dcs-dark rounded p-2 text-sm flex items-center gap-3">
                  <div className="w-44 shrink-0 font-medium truncate" title={ac.name}>{ac.name}</div>
                  <div className="flex-1 min-w-0 text-xs">
                    {folder ? (
                      <>
                        <div className="font-mono truncate text-gray-300" title={folder}>{folder}</div>
                        {gone.has(folder) ? (
                          <div className="text-amber-400">Folder not found — the next export will ask again</div>
                        ) : (
                          nameNote && <div className="text-amber-400">{nameNote}</div>
                        )}
                      </>
                    ) : (
                      <span className="text-gray-500">Not set — asks on first export</span>
                    )}
                  </div>
                  <button
                    onClick={() => choose(ac)}
                    disabled={busyId !== null}
                    className="shrink-0 bg-dcs-blue hover:bg-blue-600 disabled:bg-gray-600 text-white text-xs font-medium px-2 py-1 rounded"
                  >
                    {busy ? '…' : 'Choose…'}
                  </button>
                  <button
                    onClick={() => reset(ac)}
                    disabled={!folder || busyId !== null}
                    className="shrink-0 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-white text-xs font-medium px-2 py-1 rounded"
                  >
                    Reset
                  </button>
                </div>
              );
            })}
          </div>
          <div className="pt-3 mt-3 border-t border-gray-700">
            <h3 className="font-medium text-dcs-accent">Squadron profiles</h3>
            <p className="text-xs text-gray-400 mt-1">
              Drop a profile <span className="font-mono">.json</span> here with the same id as a built-in one and it
              replaces that profile. Restart the app to pick up changes.
            </p>
            <button
              onClick={() => run('profiles', async () => void (await platform.revealProfilesDir()))}
              disabled={busyId !== null}
              className="mt-2 bg-dcs-blue hover:bg-blue-600 disabled:bg-gray-600 text-white text-xs font-medium px-2 py-1 rounded"
            >
              {busyId === 'profiles' ? '…' : 'Open profiles folder'}
            </button>
          </div>
          </>
          )}

          {platform.isWeb && (warning || error) && (
            <div className="text-xs rounded p-2 bg-red-900 text-red-200 font-mono">{error ?? warning}</div>
          )}

          <div className={platform.isWeb ? '' : 'pt-3 mt-3 border-t border-gray-700'}>
            <h3 className="font-medium text-dcs-accent">Loading splash</h3>
            <p className="text-xs text-gray-400 mt-1">
              How long the Phoenix Weaponeer patch stays up when the app starts, from 0 to {SPLASH_SECONDS_MAX} seconds.
              At 0 it shows only for as long as loading takes.
            </p>
            <div className="mt-2 flex items-center gap-2 text-sm">
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={SPLASH_SECONDS_MAX}
                step={0.1}
                aria-label="Loading splash, in seconds"
                className="w-24 bg-gray-700 text-white p-2 rounded border border-gray-600"
                value={splashText}
                onChange={(e) => setSplashText(e.target.value)}
                onBlur={() => commitSplash(splashText)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitSplash(splashText);
                }}
              />
              <span className="text-gray-400">seconds</span>
              {splashSeconds !== SPLASH_SECONDS_DEFAULT && (
                <button
                  onClick={() => commitSplash(String(SPLASH_SECONDS_DEFAULT))}
                  className="bg-gray-700 hover:bg-gray-600 text-white text-xs font-medium px-2 py-1 rounded"
                >
                  Reset to {SPLASH_SECONDS_DEFAULT.toFixed(1)}
                </button>
              )}
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-gray-700">
            <button
              onClick={() => setShowAdmin((open) => !open)}
              className="text-sm text-gray-400 hover:text-white"
            >
              {showAdmin ? '▾' : '▸'} Admin
            </button>
            {showAdmin && (
              <div className="mt-2 space-y-2 text-sm">
                {/* What the switches do, never what the open mission holds: a count
                    here would tell a planner that threats are hidden. */}
                <p className="text-xs text-gray-400">
                  Show enemy threats the mission author hid. Once shown, they count like any other threat: map, attack
                  geometry and cards. A threat hidden both ways needs both switches. Both switches turn off every time
                  the app starts. This only hides them in the planner; anyone who opens the mission file itself can
                  still read the positions.
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={reveal.onPlanner}
                    onChange={(e) => setRevealHidden({ onPlanner: e.target.checked })}
                  />
                  Show threats hidden on the planner
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={reveal.onMap}
                    onChange={(e) => setRevealHidden({ onMap: e.target.checked })}
                  />
                  Show threats hidden on the F10 map
                </label>
              </div>
            )}
          </div>
        </div>
    </Modal>
  );
}
