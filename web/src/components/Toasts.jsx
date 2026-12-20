import { useEffect } from 'react';
import { Avatar, PadBadge, links } from './bits.jsx';
import { usd } from '../lib/format.js';

const TITLE = {
  graduated: 'Graduated from the bonding curve',
  migrated: 'Migrated to a DEX',
  dex_paid: 'DexScreener paid',
  hit: 'Cleared your filters',
  hit_upgrade: 'Climbed a tier',
  smart: 'Zero2Hero pick',
  s_tier: 'S tier hit!',
};

// `onClose(id)` must be stable (useCallback): the close timer restarts whenever it changes.
function Toast({ toast, launchpads, onClose, onView }) {
  const { id, ttl } = toast;
  useEffect(() => {
    const timer = setTimeout(() => onClose(id), ttl);
    return () => clearTimeout(timer);
  }, [id, ttl, onClose]);
  const t = toast.token;
  const l = t ? links(t, launchpads) : null;
  return (
    <li className={`toast toast-${toast.variant}`} role="status">
      <span className="toast-glow" aria-hidden="true" />
      {t && <Avatar token={t} size={36} />}
      <div className="toast-body">
        <p className="toast-title">{TITLE[toast.variant] ?? toast.variant}</p>
        <p className="toast-token">
          <strong>{t?.name ?? toast.name ?? 'Token'}</strong> <span className="sym">${t?.symbol ?? toast.symbol}</span>
        </p>
        <p className="toast-meta">
          <PadBadge id={t?.launchpad ?? toast.launchpad} launchpads={launchpads} />
          {toast.detail && <span>{toast.detail}</span>}
          {t?.mcapUsd != null && <span>MC {usd(t.mcapUsd)}</span>}
          {t?.sim && <span className="tag tag-demo">Demo</span>}
        </p>
        <p className="toast-actions">
          {toast.pinned && (
            <button type="button" className="link" onClick={() => onView(toast.address)}>
              Show row
            </button>
          )}
          {l && (
            <a href={l.dex} target="_blank" rel="noreferrer">
              DexScreener
            </a>
          )}
          {l?.pad && (
            <a href={l.pad} target="_blank" rel="noreferrer">
              Launchpad
            </a>
          )}
        </p>
      </div>
      <button type="button" className="toast-x" onClick={() => onClose(id)} aria-label="Close notification">
        ×
      </button>
    </li>
  );
}

const showRow = (addr) => document.getElementById(`hit-${addr}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

export function Toasts({ toasts, launchpads, onClose }) {
  return (
    <ol className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} launchpads={launchpads} onClose={onClose} onView={showRow} />
      ))}
    </ol>
  );
}
