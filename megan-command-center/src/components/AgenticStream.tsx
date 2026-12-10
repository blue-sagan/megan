import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Mic,
  Send,
  Paperclip,
  Download,
  Trash2,
  X,
  Slash,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import { SLASH_COMMANDS } from '../data/initialState';
import type { ChatAttachment, ChatMessage, CoreState } from '../types/megan';

interface AgenticStreamProps {
  messages: ChatMessage[];
  coreState: CoreState;
  isListening: boolean;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSubmit: (text: string) => void;
  onToggleListen: () => void;
  pendingFiles: Array<{ id: string; name: string; sizeBytes: number }>;
  storageUsage: { used_bytes: number; quota_bytes: number; available_bytes: number };
  uploadingFiles: boolean;
  onSelectFiles: (files: FileList) => void;
  onRemovePendingFile: (id: string) => void;
  onDownloadAttachment: (attachment: ChatAttachment) => void;
  onDeleteAttachment: (attachment: ChatAttachment) => void;
}

export function AgenticStream({
  messages,
  coreState,
  isListening,
  inputValue,
  onInputChange,
  onSubmit,
  onToggleListen,
  pendingFiles,
  storageUsage,
  uploadingFiles,
  onSelectFiles,
  onRemovePendingFile,
  onDownloadAttachment,
  onDeleteAttachment,
}: AgenticStreamProps) {
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, coreState]);

  const showSlashMenu = inputValue.startsWith('/') && !inputValue.includes(' ');
  const matchingSlash = showSlashMenu
    ? SLASH_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(inputValue.toLowerCase()))
    : [];

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed && pendingFiles.length === 0) return;
    onSubmit(trimmed);
  };

  return (
    <section className="hud-panel flex flex-col flex-1 min-h-0 rounded-xl overflow-hidden">
      {/* Stream Header */}
      <div className="flex items-center justify-between border-b border-sky-400/15 px-4 py-2.5 bg-slate-950/50">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-cyan-300" />
          <h2 className="font-display text-xs font-semibold tracking-[0.12em] text-sky-100">
            MEGAN // COMPANION STREAM
          </h2>
        </div>
        <span className="font-mono text-[10px] text-slate-400">
          {messages.length} EVENTS LOGGED
        </span>
      </div>
      <div className="border-b border-sky-400/10 bg-slate-950/30 px-4 py-2">
        <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-[9px] text-slate-400">
          <span>CHAT ATTACHMENT STORAGE</span>
          <span className={storageUsage.used_bytes >= storageUsage.quota_bytes ? 'text-rose-300' : 'text-cyan-200'}>
            {(storageUsage.used_bytes / (1024 * 1024)).toFixed(1)} / {(storageUsage.quota_bytes / (1024 * 1024)).toFixed(0)} MB
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div
            className={storageUsage.used_bytes >= storageUsage.quota_bytes ? 'h-full rounded-full bg-rose-400' : 'h-full rounded-full bg-cyan-400'}
            style={{ width: Math.min(100, storageUsage.quota_bytes ? storageUsage.used_bytes / storageUsage.quota_bytes * 100 : 0) + '%' }}
          />
        </div>
        <p className="mt-1 font-mono text-[9px] text-slate-500">
          {uploadingFiles ? 'UPLOADING CHAT FILES…' : storageUsage.available_bytes <= 0 ? 'STORAGE FULL · DELETE CHAT ATTACHMENTS TO CONTINUE' : (storageUsage.available_bytes / (1024 * 1024)).toFixed(1) + ' MB AVAILABLE · FILES STAY IN THEIR CHATS'}
        </p>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto hud-scroll px-4 py-3 space-y-3">
        {messages.map((msg) => {
          const isUser = msg.sender === 'USER';
          const isSystem = msg.sender === 'SYSTEM';

          if (isSystem) {
            return (
              <div
                key={msg.id}
                className="flex items-center gap-2 rounded-lg border border-sky-400/15 bg-slate-950/60 px-3 py-1.5 font-mono text-[11px] text-slate-400"
              >
                <span className="text-cyan-400">[{msg.timestamp}]</span>
                <span>{msg.content}</span>
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              className={`rounded-xl border p-3.5 transition ${
                isUser
                  ? 'ml-8 border-sky-400/30 bg-sky-500/10'
                  : 'mr-4 border-cyan-400/20 bg-slate-950/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  {isUser ? (
                    <span className="font-mono text-[10px] font-semibold tracking-wider text-sky-300">
                      YOU
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-cyan-300">
                      <Cpu className="h-3 w-3" />
                      MEGAN
                    </span>
                  )}
                  {msg.confidence && (
                    <span className="rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                      CONF {msg.confidence}%
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] text-slate-500">{msg.timestamp}</span>
              </div>

              <p className="text-sm leading-relaxed text-slate-100 whitespace-pre-line">
                {msg.content}
              </p>
              {msg.routing && <div className="mt-2 font-mono text-[9px] tracking-wide text-cyan-400/80">MODEL ROUTE // {msg.routing}</div>}
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {msg.attachments.map((attachment) => (
                    <div key={attachment.id} className="flex items-center gap-2 rounded-lg border border-sky-400/15 bg-slate-950/70 px-2.5 py-2">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] text-slate-200">{attachment.fileName}</div>
                        <div className="font-mono text-[9px] text-slate-500">{(attachment.sizeBytes / (1024 * 1024)).toFixed(2)} MB · {attachment.mimeType || 'application/octet-stream'}</div>
                      </div>
                      <button type="button" onClick={() => onDownloadAttachment(attachment)} title="Download attachment" className="rounded border border-sky-400/20 p-1.5 text-cyan-200 hover:bg-cyan-500/10"><Download className="h-3.5 w-3.5"/></button>
                      <button type="button" onClick={() => onDeleteAttachment(attachment)} title="Delete attachment and free storage" className="rounded border border-rose-400/20 p-1.5 text-rose-300 hover:bg-rose-500/10"><Trash2 className="h-3.5 w-3.5"/></button>
                    </div>
                  ))}
                </div>
              )}

              {/* Collapsible Reasoning Trace */}
              {msg.reasoningSteps && msg.reasoningSteps.length > 0 && (
                <div className="mt-2.5 rounded-lg border border-sky-400/15 bg-slate-900/60">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedReasoning((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                    }
                    className="flex w-full items-center justify-between px-2.5 py-1.5 font-mono text-[10px] text-sky-300 hover:text-cyan-200 cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="h-3 w-3" />
                      REASONING TRACE ({msg.reasoningSteps.length} STEPS)
                    </span>
                    {expandedReasoning[msg.id] ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {expandedReasoning[msg.id] && (
                    <ol className="border-t border-sky-400/10 px-3 py-2 space-y-1 font-mono text-[11px] text-slate-300">
                      {msg.reasoningSteps.map((step, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="text-cyan-400">0{i + 1}.</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {/* Tool Invocation Cards */}
              {msg.tools && msg.tools.length > 0 && (
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {msg.tools.map((tool) => {
                    const isOpen = Boolean(expandedTools[tool.id]);
                    return (
                      <div
                        key={tool.id}
                        className="rounded-lg border border-cyan-400/20 bg-slate-900/80 p-2"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTools((prev) => ({ ...prev, [tool.id]: !prev[tool.id] }))
                          }
                          className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Wrench className="h-3 w-3 text-cyan-300 shrink-0" />
                            <span className="font-mono text-[11px] font-medium text-cyan-200 truncate">
                              {tool.name}
                            </span>
                          </div>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] shrink-0 ${
                              tool.status === 'COMPLETED'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : tool.status === 'BLOCKED'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {tool.durationMs}ms
                          </span>
                        </button>
                        <p className="mt-1 text-[11px] text-slate-400">{tool.summary}</p>
                        {isOpen && (
                          <pre className="mt-1.5 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-sky-200">
                            {tool.payload}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {(coreState === 'REASONING' || coreState === 'EXECUTING') && (
          <div className="mr-4 flex items-center gap-2.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3.5 py-2.5 font-mono text-xs text-cyan-200">
            <span className="h-2 w-2 rounded-full bg-cyan-300 animate-ping" />
            <span>
              Megan is {coreState === 'REASONING' ? 'thinking through your request' : 'preparing your response'}...
            </span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Command Bar & Slash Autocomplete */}
      <div className="relative border-t border-sky-400/15 bg-slate-950/80 p-3">
        {matchingSlash.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 mb-2 rounded-xl border border-cyan-400/35 bg-[#081222]/95 p-1.5 shadow-2xl backdrop-blur-xl z-20">
            {matchingSlash.map((item) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => onSubmit(item.cmd)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-sky-500/15 transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-semibold text-cyan-300">{item.cmd}</span>
                  <span className="text-xs text-slate-200">{item.label}</span>
                </div>
                <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                  {item.desc}
                </span>
              </button>
            ))}
          </div>
        )}

        {pendingFiles.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {pendingFiles.map((file) => (
              <span key={file.id} className="flex max-w-full items-center gap-1.5 rounded-lg border border-cyan-400/20 bg-cyan-500/10 px-2 py-1 font-mono text-[9px] text-cyan-100">
                <Paperclip className="h-3 w-3 shrink-0" />
                <span className="max-w-[190px] truncate">{file.name}</span>
                <span className="shrink-0 text-slate-400">{(file.sizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
                <button type="button" onClick={() => onRemovePendingFile(file.id)} title="Remove pending file" className="rounded p-0.5 text-rose-300 hover:bg-rose-500/10"><X className="h-3 w-3"/></button>
              </span>
            ))}
          </div>
        )}
        <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
          <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { if(event.currentTarget.files?.length) onSelectFiles(event.currentTarget.files); event.currentTarget.value=''; }} />
          <button type="button" onClick={() => fileInputRef.current?.click()} title="Attach any file" className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-400/25 bg-slate-900/80 text-slate-300 hover:border-cyan-400/60 hover:text-cyan-200"><Paperclip className="h-4 w-4"/></button>
          <div className="relative flex-1 flex items-center rounded-xl border border-sky-400/25 bg-slate-900/80 px-3 focus-within:border-cyan-400/70 focus-within:shadow-[0_0_16px_rgba(34,211,238,0.16)] transition">
            {pendingImageName && <span className="mr-2 flex max-w-[110px] items-center gap-1 rounded border border-cyan-400/20 bg-cyan-500/10 px-1.5 py-1 text-[9px] text-cyan-200"><span className="truncate">{pendingImageName}</span><button type="button" onClick={onClearImage} title="Remove image"><X className="h-3 w-3"/></button></span>}
            <Slash className="h-3.5 w-3.5 text-cyan-400 mr-2 shrink-0" />
            <input
              type="text"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder="Message Megan…"
              className="w-full bg-transparent py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={onToggleListen}
            title="Push to Talk"
            className={`flex h-10 w-10 items-center justify-center rounded-xl border transition cursor-pointer ${
              isListening
                ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                : 'border-sky-400/25 bg-slate-900/80 text-slate-300 hover:border-cyan-400/60 hover:text-cyan-200'
            }`}
          >
            <Mic className="h-4 w-4" />
          </button>

          <button
            type="submit"
            disabled={(!inputValue.trim() && pendingFiles.length === 0) || uploadingFiles}
            className="flex h-10 items-center gap-1.5 rounded-xl border border-cyan-400/50 bg-cyan-500/20 px-4 font-mono text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <span>{uploadingFiles ? 'UPLOADING' : 'EXECUTE'}</span>
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </section>
  );
}
