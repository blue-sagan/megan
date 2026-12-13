import { useCallback, useEffect, useState } from 'react';

/**
 * Execution mode picker.
 *
 * Work / Autonomous / Full-control is a real setting, persisted per account by the
 * Worker. The picker reads the saved value on mount and writes changes back, so the
 * choice survives sign-in on another device instead of living only in component state.
 *
 * Full-control is deliberately harder to turn on: the server refuses it without an
 * explicit confirmation, and this control asks for one too. That keeps a broad PC
 * automation setting from being enabled by a stray click.
 */

export type ExecutionMode = 'work' | 'autonomous' | 'full';

type ModeDefinition = { id: ExecutionMode; label: string; description: string };

const FALLBACK_MODES: ModeDefinition[] = [
  { id: 'work', label: 'Work', description: 'Ask me before every action.' },
  { id: 'autonomous', label: 'Autonomous', description: 'Do routine work on my own; ask before anything sensitive.' },
  { id: 'full', label: 'Full-control', description: 'Broader PC automation. Still confirms consequential actions.' }
];

type Props = {
  api: <T>(path: string, init?: RequestInit) => Promise<T>;
  onModeChange?: (mode: ExecutionMode) => void;
  compact?: boolean;
};

export function ExecutionModePicker({ api, onModeChange, compact = false }: Props) {
  const [modes, setModes] = useState<ModeDefinition[]>(FALLBACK_MODES);
  const [mode, setMode] = useState<ExecutionMode>('autonomous');
  const [saved, setSaved] = useState<ExecutionMode>('autonomous');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmFull, setConfirmFull] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api<{ mode: ExecutionMode; modes?: ModeDefinition[] }>('/api/execution/preferences');
        if (cancelled) return;
        const resolved = (data.mode || 'autonomous') as ExecutionMode;
        setMode(resolved);
        setSaved(resolved);
        if (Array.isArray(data.modes) && data.modes.length === 3) setModes(data.modes);
      } catch {
        // A missing preferences table must not break the composer; the default stands.
      }
    })();
    return () => { cancelled = true; };
  }, [api]);

  const apply = useCallback(async (next: ExecutionMode, confirm = false) => {
    setBusy(true);
    setError('');
    try {
      await api('/api/execution/preferences', {
        method: 'PUT',
        body: JSON.stringify({ mode: next, confirm_full_control: confirm })
      });
      setMode(next);
      setSaved(next);
      setConfirmFull(false);
      onModeChange?.(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That mode could not be saved.');
      setMode(saved);
    } finally {
      setBusy(false);
    }
  }, [api, onModeChange, saved]);

  const choose = (next: ExecutionMode) => {
    if (next === saved) return;
    if (next === 'full') { setConfirmFull(true); return; }
    setConfirmFull(false);
    void apply(next);
  };

  if (compact) {
    return (
      <label className="execution-mode-picker is-compact" title={error || modes.find(entry => entry.id === mode)?.description}>
        <span className="sr-only">Execution mode</span>
        <select
          value={mode}
          disabled={busy}
          onChange={(event) => choose(event.target.value as ExecutionMode)}
        >
          {modes.map((entry) => (
            <option key={entry.id} value={entry.id}>{entry.label}</option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <div className="execution-mode-picker" role="group" aria-label="Execution mode">
      <div className="execution-mode-options">
        {modes.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={entry.id === mode ? 'execution-mode is-active' : 'execution-mode'}
            aria-pressed={entry.id === mode}
            disabled={busy}
            title={entry.description}
            onClick={() => choose(entry.id)}
          >
            <strong>{entry.label}</strong>
            <span>{entry.description}</span>
          </button>
        ))}
      </div>
      {confirmFull && (
        <div className="execution-mode-confirm" role="alertdialog" aria-label="Confirm full-control">
          <p>Full-control lets Megan run broader PC automation on this account. It still confirms anything irreversible, financial or external.</p>
          <div className="execution-mode-confirm-actions">
            <button type="button" className="ghost" onClick={() => setConfirmFull(false)}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => void apply('full', true)}>Enable full-control</button>
          </div>
        </div>
      )}
      {error && <p className="execution-mode-error" role="status">{error}</p>}
    </div>
  );
}

export default ExecutionModePicker;
