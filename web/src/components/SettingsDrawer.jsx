import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';

function NumberField({ label, value, onChange, prefix, suffix, step = 1, min = 0, hint }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-input">
        {prefix && <span className="affix">{prefix}</span>}
        <input type="number" inputMode="decimal" min={min} step={step} value={value} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />
        {suffix && <span className="affix">{suffix}</span>}
      </span>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

function Toggle({ checked, onChange, children }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-ui" aria-hidden="true" />
      <span>{children}</span>
    </label>
  );
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

const SIGNAL_FIELDS = {
  surge: (s, set) => (
    <>
      <NumberField label="5 min pace vs hour" value={s.pace} step={0.1} suffix="×" onChange={(v) => set({ pace: v })} />
      <NumberField label="At least, in 5 min" value={s.minM5} prefix="$" step={500} onChange={(v) => set({ minM5: v })} />
    </>
  ),
  turnover: (s, set) => (
    <>
      <NumberField label="1h volume vs market cap" value={Math.round(s.ratio * 100)} suffix="%" step={5} onChange={(v) => set({ ratio: v / 100 })} />
      <NumberField label="Market cap at least" value={s.minMcap} prefix="$" step={1000} onChange={(v) => set({ minMcap: v })} />
    </>
  ),
  buyers: (s, set) => (
    <>
      <NumberField label="Buy share" value={Math.round(s.share * 100)} suffix="%" step={5} onChange={(v) => set({ share: v / 100 })} />
      <NumberField label="Trades in 1h at least" value={s.minTxns} step={5} onChange={(v) => set({ minTxns: v })} />
    </>
  ),
  holderRush: (s, set) => (
    <>
      <NumberField label="New holders" value={s.gain} step={5} prefix="+" onChange={(v) => set({ gain: v })} />
      <NumberField label="Within" value={s.windowMin} suffix="min" onChange={(v) => set({ windowMin: v })} />
    </>
  ),
  fastCurve: (s, set) => (
    <>
      <NumberField label="Curve filled" value={s.progress} suffix="%" step={5} onChange={(v) => set({ progress: v })} />
      <NumberField label="Within" value={s.withinMin} suffix="min of launch" onChange={(v) => set({ withinMin: v })} />
    </>
  ),
  earlyPaid: (s, set) => <NumberField label="Within" value={s.withinMin} suffix="min of launch" onChange={(v) => set({ withinMin: v })} />,
  fastGrad: (s, set) => <NumberField label="Within" value={s.withinMin} suffix="min of launch" onChange={(v) => set({ withinMin: v })} />,
};

const SIGNAL_HELP = {
  surge: 'Trading in the last 5 minutes is running faster than the hourly average.',
  turnover: 'A lot of volume relative to how big the token is.',
  buyers: 'Most recent trades are buys, with enough trades to mean something.',
  holderRush: 'New wallets are piling in fast.',
  fastCurve: 'The bonding curve is filling quickly after launch.',
  earlyPaid: 'The team paid for a DexScreener profile soon after launch.',
  fastGrad: 'Finished the bonding curve soon after launch.',
};

const DEMO = [
  ['launch', 'New launch'],
  ['hit', 'Filter hit'],
  ['hot', 'B tier hit (4×)'],
  ['s_tier', 'S tier hit (14×): siren + 3D'],
  ['smart', 'Zero2Hero pick'],
  ['graduated', 'Graduated'],
  ['migrated', 'Migrated'],
  ['dex_paid', 'DEX paid'],
];

export function SettingsDrawer({ open, onClose, settings, onSave, onReset, launchpads, demo, demoStream }) {
  const [draft, setDraft] = useState(settings);
  const [msg, setMsg] = useState('');
  const panel = useRef(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setMsg('');
      setTimeout(() => panel.current?.focus(), 30);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !draft) return null;
  const f = draft.filters;
  const setF = (key, patch) => setDraft((d) => ({ ...d, filters: { ...d.filters, [key]: typeof patch === 'object' && !Array.isArray(patch) ? { ...d.filters[key], ...patch } : patch } }));
  const setSmart = (patch) => setDraft((d) => ({ ...d, smart: { ...d.smart, ...patch } }));
  const setSignal = (key, patch) => setDraft((d) => ({ ...d, smart: { ...d.smart, signals: { ...d.smart.signals, [key]: { ...d.smart.signals[key], ...patch } } } }));
  const setAlerts = (patch) => setDraft((d) => ({ ...d, alerts: { ...d.alerts, ...patch } }));

  const save = () => {
    onSave(draft);
    setMsg('Saved in this browser. Every token has been re-checked against your filters.');
  };

  const togglePad = (id) => setF('launchpads', f.launchpads.includes(id) ? f.launchpads.filter((x) => x !== id) : [...f.launchpads, id]);

  return (
    <div className="drawer-scrim" onClick={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={panel} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <header className="drawer-head">
          <h2 id="settings-title">Filters and alerts</h2>
          <button type="button" className="toast-x" onClick={onClose} aria-label="Close settings">
            ×
          </button>
        </header>

        <div className="drawer-scroll">
          <section className="group">
            <h3>Your filters</h3>
            <p className="group-help">A token that clears these is pinned to the top and flashes until you mark it seen. Your filters are saved in this browser and only change your own radar.</p>
            <div className="match">
              <span>Pin a token when it clears</span>
              <Segmented label="Match" value={f.match} onChange={(v) => setF('match', v)} options={[['all', 'every filter'], ['any', 'any filter']]} />
            </div>

            <div className="filter-row">
              <Toggle checked={f.mcap.enabled} onChange={(v) => setF('mcap', { enabled: v })}>Market cap</Toggle>
              <NumberField label="At least" prefix="$" step={1000} value={f.mcap.min} onChange={(v) => setF('mcap', { min: v })} />
              <NumberField label="At most" prefix="$" step={10000} value={f.mcap.max} onChange={(v) => setF('mcap', { max: v })} hint="0 means no limit" />
            </div>
            <div className="filter-row">
              <Toggle checked={f.volume.enabled} onChange={(v) => setF('volume', { enabled: v })}>Volume</Toggle>
              <NumberField label="At least" prefix="$" step={1000} value={f.volume.min} onChange={(v) => setF('volume', { min: v })} />
              <div className="field">
                <span className="field-label">Over the last</span>
                <Segmented label="Volume window" value={f.volume.window} onChange={(v) => setF('volume', { window: v })} options={[['m5', '5m'], ['h1', '1h'], ['h24', '24h']]} />
              </div>
            </div>
            <div className="filter-row">
              <Toggle checked={f.holders.enabled} onChange={(v) => setF('holders', { enabled: v })}>Holders</Toggle>
              <NumberField label="At least" step={10} value={f.holders.min} onChange={(v) => setF('holders', { min: v })} />
            </div>
            <div className="filter-row">
              <Toggle checked={f.liquidity.enabled} onChange={(v) => setF('liquidity', { enabled: v })}>Liquidity</Toggle>
              <NumberField label="At least" prefix="$" step={1000} value={f.liquidity.min} onChange={(v) => setF('liquidity', { min: v })} />
            </div>
            <div className="filter-row">
              <Toggle checked={f.maxAgeMin.enabled} onChange={(v) => setF('maxAgeMin', { enabled: v })}>Only young tokens</Toggle>
              <NumberField label="Launched within" suffix="min" step={30} value={f.maxAgeMin.value} onChange={(v) => setF('maxAgeMin', { value: v })} />
            </div>
            <div className="pads">
              <span className="field-label">Skip thin markets, for filters and Zero2Hero picks alike</span>
              <div className="filter-row">
                <Toggle checked={f.curveRaised.enabled} onChange={(v) => setF('curveRaised', { enabled: v })}>On a bonding curve</Toggle>
                <NumberField label="Raised at least" prefix="$" step={100} value={f.curveRaised.min} onChange={(v) => setF('curveRaised', { min: v })} hint="Stops bots trading on an empty curve" />
              </div>
              <div className="filter-row">
                <Toggle checked={f.poolLiquidity.enabled} onChange={(v) => setF('poolLiquidity', { enabled: v })}>On a DEX</Toggle>
                <NumberField label="Pool liquidity at least" prefix="$" step={500} value={f.poolLiquidity.min} onChange={(v) => setF('poolLiquidity', { min: v })} hint="Stops dust pools faking a market cap" />
              </div>
            </div>
            {Object.keys(launchpads).length > 0 && (
              <div className="pads">
                <span className="field-label">Launchpads (none ticked means all)</span>
                <div className="pad-list">
                  {Object.entries(launchpads).map(([id, p]) => (
                    <label key={id} className="chip-check" style={{ '--h': p.hue }}>
                      <input type="checkbox" checked={f.launchpads.includes(id)} onChange={() => togglePad(id)} />
                      <span>{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="group">
            <h3>Score and flashing</h3>
            <p className="group-help">
              The bar under a pinned token shows how far past your filters it is. Just clearing them scores 0. The score reaches 100 when every filter is beaten by the multiple below. Tiers: D under 35, C from 35, B from 55, A from 75, S from the score below (siren, music and 3D celebration).
            </p>
            <div className="filter-row">
              <NumberField label="Score 100 at" suffix="× your filters" step={1} min={2} value={draft.score.fullAt} onChange={(v) => setDraft((d) => ({ ...d, score: { fullAt: v } }))} />
              <NumberField label="S tier from score" step={5} value={draft.alerts.sTierAt} onChange={(v) => setAlerts({ sTierAt: Math.min(100, v) })} />
            </div>
          </section>

          <section className="group">
            <div className="group-title">
              <h3>Zero2Hero logic</h3>
              <Toggle checked={draft.smart.enabled} onChange={(v) => setSmart({ enabled: v })}>On</Toggle>
            </div>
            <p className="group-help">Situations worth a look even when a token misses your filters. A token is pinned as a Zero2Hero pick when enough of these fire at once.</p>
            <div className="filter-row">
              <NumberField label="Signals needed" min={1} step={1} value={draft.smart.minSignals} onChange={(v) => setSmart({ minSignals: v })} />
            </div>
            <ul className="signal-list">
              {Object.entries(draft.smart.signals).map(([key, s]) => (
                <li key={key} className={s.enabled ? '' : 'off'}>
                  <Toggle checked={s.enabled} onChange={(v) => setSignal(key, { enabled: v })}>
                    <b>{s.label}</b>
                  </Toggle>
                  <p className="field-hint">{SIGNAL_HELP[key]}</p>
                  <div className="filter-row compact">{SIGNAL_FIELDS[key]?.(s, (p) => setSignal(key, p))}</div>
                </li>
              ))}
            </ul>
          </section>

          <section className="group">
            <h3>Popups and sound</h3>
            <Toggle checked={draft.alerts.sound} onChange={(v) => setAlerts({ sound: v })}>Play a sound on alerts</Toggle>
            <Toggle checked={draft.alerts.popups.graduated} onChange={(v) => setAlerts({ popups: { ...draft.alerts.popups, graduated: v } })}>Popup when a token graduates</Toggle>
            <Toggle checked={draft.alerts.popups.migrated} onChange={(v) => setAlerts({ popups: { ...draft.alerts.popups, migrated: v } })}>Popup when a token migrates to a DEX</Toggle>
            <Toggle checked={draft.alerts.popups.dex_paid} onChange={(v) => setAlerts({ popups: { ...draft.alerts.popups, dex_paid: v } })}>Popup when DexScreener is paid</Toggle>
            <Toggle checked={draft.alerts.popups.launch} onChange={(v) => setAlerts({ popups: { ...draft.alerts.popups, launch: v } })}>Popup for every new launch (noisy)</Toggle>
          </section>

          {demo && (
          <section className="group">
            <h3>Test alerts</h3>
            <p className="group-help">Inject demo tokens to see each alert. They are tagged Demo and never mixed up with real launches.</p>
            <div className="demo-grid">
              {DEMO.map(([a, l]) => (
                <button key={a} type="button" className="btn btn-ghost" onClick={() => api.simulate(a)}>
                  {l}
                </button>
              ))}
            </div>
            <Toggle checked={demoStream} onChange={(v) => api.simulate(v ? 'stream-on' : 'stream-off')}>Stream demo launches every few seconds</Toggle>
            <p className="field-hint">Only shown on the computer running Zero2Hero. Demo tokens appear for every visitor.</p>
          </section>
          )}
        </div>

        <footer className="drawer-foot">
          <p className="save-msg" role="status">{msg}</p>
          <button type="button" className="btn btn-ghost" onClick={() => { onReset(); onClose(); }}>
            Reset to defaults
          </button>
          <button type="button" className="btn btn-primary" disabled={!dirty} onClick={save}>
            Save filters
          </button>
        </footer>
      </aside>
    </div>
  );
}
