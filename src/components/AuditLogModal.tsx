import React, { useMemo, useState } from 'react';
import { History, Search, X, ArrowUpRight, User } from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  AuditLogAction,
  AuditLogEntry,
} from '../types/tender';
import { formatTurkishTimestamp } from '../lib/trackingAndCalendar';
import { trIncludes } from '../lib/turkishSearch';

interface AuditLogModalProps {
  open: boolean;
  logs: AuditLogEntry[];
  onClose: () => void;
  onOpenTender?: (tenderId: string) => void;
}

const ACTION_BADGE_CLASSES: Record<AuditLogAction, string> = {
  create: 'text-[#007A53]',
  update: 'text-[#0066B3]',
  status_change: 'text-amber-700',
  checklist: 'text-[#0B2239]',
  doc_upload: 'text-[#0066B3]',
  doc_verify: 'text-[#007A53]',
  doc_delete: 'text-red-700',
  delete: 'text-red-700',
  delete_request_create: 'text-amber-700',
  delete_request_approve: 'text-[#007A53]',
  delete_request_reject: 'text-red-700',
};

export const AuditLogModal: React.FC<AuditLogModalProps> = ({
  open,
  logs,
  onClose,
  onOpenTender,
}) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<AuditLogAction | 'all'>('all');

  const filtered = useMemo(() => {
    const q = search.trim();
    return logs.filter((log) => {
      if (actionFilter !== 'all' && log.action !== actionFilter) return false;
      if (!q) return true;
      return (
        trIncludes(log.entityTitle, q) ||
        trIncludes(log.summary, q) ||
        trIncludes(log.actorName, q) ||
        trIncludes(log.actorEmail, q) ||
        (log.changes || []).some(
          (c) =>
            trIncludes(c.label, q) ||
            trIncludes(c.oldValue, q) ||
            trIncludes(c.newValue, q)
        )
      );
    });
  }, [logs, search, actionFilter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B2239]/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="İşlem Kayıtları"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#DCE3EC] rounded-2xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-[#0B2239] text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <History className="w-5 h-5 text-[#FBBF24] shrink-0" />
            <div>
              <h2 className="font-display text-base font-bold">
                İhale İşlem Kayıtları (Audit Log)
              </h2>
              <p className="text-xs text-slate-300">
                Kim, ne zaman, hangi alanda değişiklik yaptı — son {logs.length} kayıt
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-[#143252] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-[#DCE3EC] bg-[#F8FAFC] flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#868686] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="İhale adı, takip kodu, kullanıcı adı veya değişen alan ara..."
              className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-white border border-[#DCE3EC] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value as AuditLogAction | 'all')}
            className="min-h-[40px] px-3 py-1.5 bg-white border border-[#DCE3EC] rounded-lg text-xs font-medium text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
          >
            <option value="all">Tüm İşlem Türleri ({logs.length})</option>
            {(Object.keys(AUDIT_ACTION_LABELS) as AuditLogAction[]).map((k) => (
              <option key={k} value={k}>
                {AUDIT_ACTION_LABELS[k]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#DCE3EC]">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#4E5D6C]">
              Seçili kriterlere uyan işlem kaydı bulunamadı.
            </div>
          ) : (
            filtered.map((log) => (
              <div key={log.id} className="p-4 hover:bg-[#F3F6FA]/50 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span className={`font-bold ${ACTION_BADGE_CLASSES[log.action] || 'text-[#0B2239]'}`}>
                        {AUDIT_ACTION_LABELS[log.action] || log.action}
                      </span>
                      <span className="text-[#DCE3EC]">·</span>
                      <span className="font-mono text-[#4E5D6C] tabular-nums">
                        {formatTurkishTimestamp(log.createdAt)}
                      </span>
                      <span className="text-[#DCE3EC]">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#0B2239]">
                        <User className="w-3 h-3 text-[#4E5D6C]" />
                        {log.actorName || log.actorEmail || 'Kullanıcı'}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#0B2239]">
                      {log.summary}
                    </p>
                    {log.entityTitle && (
                      <p className="text-xs text-[#4E5D6C] truncate">
                        Dosya: {log.entityTitle}
                      </p>
                    )}
                  </div>

                  {onOpenTender && log.tenderId && log.action !== 'delete' && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTender(log.tenderId);
                      }}
                      className="min-h-[32px] px-2.5 inline-flex items-center gap-1 border border-[#DCE3EC] hover:bg-white text-xs font-medium text-[#0066B3] rounded-md cursor-pointer shrink-0"
                    >
                      <span>İhaleyi Aç</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {log.changes && log.changes.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                    {log.changes.map((ch, idx) => (
                      <div
                        key={`${log.id}-${ch.field}-${idx}`}
                        className="px-2.5 py-1.5 bg-[#F8FAFC] border border-[#DCE3EC] rounded-md text-[11px] flex flex-wrap items-center gap-1.5"
                      >
                        <span className="font-semibold text-[#0B2239]">{ch.label}:</span>
                        <span className="text-red-700 line-through break-all">
                          {ch.oldValue}
                        </span>
                        <span className="text-[#4E5D6C]">→</span>
                        <span className="text-[#007A53] font-medium break-all">
                          {ch.newValue}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
