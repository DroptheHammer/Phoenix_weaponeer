import { useState } from 'react';
import type { AttackDraft } from '../../lib/attackDraft';
import type { DeliveryModeCode } from '../../types';
import { nearestSettable, rippleControlOf, ripplePulses, rippleSummary, type RippleRelease } from '../../lib/ripple';
import { intervalForLength_ms } from '../../lib/rippleSolve';

const box = 'w-full bg-gray-700 text-white p-2 rounded border border-gray-600';
const label = 'block text-sm font-medium mb-1';

/**
 * A ripple's spacing: the setting as the jet takes it, or the length to cover,
 * which picks the nearest setting. What is saved is the setting, so a change of
 * speed or dive moves the length, as it does in the jet.
 */
export function RippleFields({ draft, aircraftId, deliveryMode, release, onChange }: {
  draft: AttackDraft;
  deliveryMode: DeliveryModeCode | undefined;
  aircraftId: string | undefined;
  release: RippleRelease | undefined;
  onChange: (draft: AttackDraft) => void;
}) {
  // The length being typed; applied on leaving the box, or Enter.
  const [typed, setTyped] = useState<string>();
  const control = rippleControlOf(aircraftId, deliveryMode);
  if (!control) return <div className="text-xs text-gray-400">Ripple spacing isn't worked out for this jet yet.</div>;

  const key = control.unit === 'ft' ? 'rippleInterval_ft' : 'rippleInterval_ms';
  const summary = rippleSummary({ ...draft, deliveryMode }, aircraftId, release)!;
  const length = summary.length_ft == null ? '' : String(Math.round(summary.length_ft));
  const byLength = control.unit === 'ft' || !!release;
  // A knob with positions is picked, not typed.
  const fixed = control.unit === 'ms' && control.settable.every((r) => r.from === r.to) ? control.settable.map((r) => r.from) : undefined;

  const applyLength = () => {
    setTyped(undefined);
    const wanted = Number(typed);
    const pulses = ripplePulses(draft.releaseQuantity, !!draft.ripplePairs);
    if (typed == null || typed === length || !(wanted > 0) || pulses < 2) return;
    const value = control.unit === 'ft' ? wanted / (pulses - 1) : release && intervalForLength_ms(release, pulses, wanted);
    if (value != null) onChange({ ...draft, [key]: nearestSettable(control, value) });
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className={label} htmlFor="ripple-interval">Interval ({control.unit})</label>
          {fixed ? (
            <select id="ripple-interval" className={box} style={{ colorScheme: 'dark' }} value={draft[key] == null ? '' : nearestSettable(control, draft[key]!)}
              onChange={(e) => onChange({ ...draft, [key]: Number(e.target.value) || undefined })}>
              <option value="">Not set</option>
              {fixed.map((ms) => <option key={ms} value={ms}>{ms.toLocaleString('en-US')}</option>)}
            </select>
          ) : (
            <input id="ripple-interval" type="number" className={box}
              min={control.unit === 'ms' ? control.settable[0].from : control.step}
              step={control.unit === 'ms' ? control.settable[0].step : control.step}
              value={draft[key] ?? ''}
              onChange={(e) => onChange({ ...draft, [key]: Number(e.target.value) > 0 ? Number(e.target.value) : undefined })}
              onBlur={() => draft[key] != null && onChange({ ...draft, [key]: nearestSettable(control, draft[key]!) })} />
          )}
        </div>
        <div>
          <label className={label} htmlFor="ripple-length">Length to cover (ft)</label>
          <input id="ripple-length" type="number" min="1" className={box} disabled={!byLength} value={typed ?? length}
            onChange={(e) => setTyped(e.target.value)} onBlur={applyLength}
            onKeyDown={(e) => e.key === 'Enter' && applyLength()} />
        </div>
        <div className="space-y-1 pt-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!draft.ripplePairs} onChange={(e) => onChange({ ...draft, ripplePairs: e.target.checked || undefined })} />
            In pairs
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!draft.rippleCentred} onChange={(e) => onChange({ ...draft, rippleCentred: e.target.checked || undefined })} />
            Centre on target
          </label>
        </div>
      </div>
      <div className="text-xs text-gray-400">
        {summary.pulses < 2
          ? 'Set the quantity to see what the string covers.'
          : summary.setting == null
            ? 'Type an interval, or the length to cover.'
            : summary.length_ft == null
              ? `The jet takes ${summary.setting}. The length isn't worked out for this attack type.`
              : `${summary.pulses} releases at ${summary.setting} cover ${Math.round(summary.length_ft).toLocaleString('en-US')} ft, ${draft.rippleCentred ? 'centred on the target' : 'first bomb on the target'}. No wind.`}
      </div>
    </div>
  );
}
