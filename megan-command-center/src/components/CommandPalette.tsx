import { useState } from 'react';
import { Command, CornerDownLeft, Search, X } from 'lucide-react';
import { SLASH_COMMANDS } from '../data/initialState';
import type { OperationalMode } from '../types/megan';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onExecuteCommand: (cmd: string) => void;
  onSetMode: (mode: OperationalMode) => void;
}

export function CommandPalette({
  open,
  onClose,
  onExecuteCommand,
  onSetMode,
}: CommandPaletteProps) {
  if (!open) return null;

  return (
    <CommandPaletteContent
      onClose={onClose}
      onExecuteCommand={onExecuteCommand}
      onSetMode={onSetMode}
    />
  );
}

function CommandPaletteContent({
  onClose,
  onExecuteCommand,
  onSetMode,
}: Omit<CommandPaletteProps, 'open'>) {
  const [query, setQuery] = useState('');

  const actions = [
    ...SLASH_COMMANDS.map((c) => ({
      id: c.cmd,
      title: `${c.cmd} — ${c.label}`,
      subtitle: c.desc,
      run: () => onExecuteCommand(c.cmd),
    })),
    {
      id: 'mode-auto',
      title: 'Mode: Switch to AUTONOMOUS',
      subtitle: 'Allow Megan to run low-risk tool chains automatically',
      run: () => onSetMode('AUTONOMOUS'),
    },
    {
      id: 'mode-sup',
      title: 'Mode: Switch to SUPERVISED',
      subtitle: 'Require operator confirmation on external gates',
      run: () => onSetMode('SUPERVISED'),
    },
    {
      id: 'mode-lock',
      title: 'Mode: Engage LOCKDOWN',
      subtitle: 'Freeze all sub-agent tool executions immediately',
      run: () => onSetMode('LOCKDOWN'),
    },
  ].filter(
    (item) =>
      item.title.toLowerCase().includes(query.toLowerCase()) ||
      item.subtitle.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/75 backdrop-blur-sm pt-20 px-4"
      onClick={onClose}
    >
      <div
        className="hud-panel w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-sky-400/20 px-4 py-3 bg-slate-950/80">
          <Search className="h-4 w-4 text-cyan-300" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search MEGAN directives, modes, or Browserbase actions..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto hud-scroll p-2 space-y-1">
          {actions.length === 0 ? (
            <p className="px-3 py-6 text-center font-mono text-xs text-slate-500">
              No matching directives found.
            </p>
          ) : (
            actions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => {
                  act.run();
                  onClose();
                }}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-sky-500/15 transition cursor-pointer"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <Command className="h-3.5 w-3.5 text-cyan-400" />
                    <span className="text-xs font-medium text-slate-100">{act.title}</span>
                  </div>
                  <p className="mt-0.5 pl-5.5 text-[11px] text-slate-400">{act.subtitle}</p>
                </div>
                <CornerDownLeft className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
