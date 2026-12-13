import React, { useEffect, useState } from 'react';
import { Loader2, ShieldAlert, X } from 'lucide-react';
import {
  DELETE_REQUEST_ENTITY_LABELS,
  DeleteRequestEntityType,
  SCHEMA_LIMITS,
} from '../types/tender';

export interface DeleteRequestTarget {
  entityType: DeleteRequestEntityType;
  entityId: string;
  parentTenderId?: string;
  parentTenderCode?: string;
  entityTitle: string;
  entitySubtitle?: string;
}

interface DeleteRequestModalProps {
  open: boolean;
  target: DeleteRequestTarget | null;
  onClose: () => void;
  onSubmit: (target: DeleteRequestTarget, reason: string) => Promise<void>;
}

export const DeleteRequestModal: React.FC<DeleteRequestModalProps> = ({
  open,
  target,
  onClose,
  onSubmit,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
      setSubmitting(false);
    }
  }, [open, target?.entityId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, submitting, onClose]);

  if (!open || !target) return null;

  const entityLabel =
    DELETE_REQUEST_ENTITY_LABELS[target.entityType] || 'Kayıt';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(target, reason.trim());
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Silme onay talebi gönderilemedi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B2239]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-request-modal-title"
    >
      <div className="bg-white border border-[#DCE3EC] rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="bg-[#0B2239] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldAlert className="w-5 h-5 text-[#FBBF24] shrink-0" />
            <div className="min-w-0">
              <h2
                id="delete-request-modal-title"
                className="font-display text-sm font-bold text-white truncate"
              >
                Yönetici Silme Onayı Talebi
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {entityLabel} · Yönetici onayından sonra geri dönüşüm kutusuna taşınır
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Kapat"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-300 hover:text-white hover:bg-[#143252] rounded-lg cursor-pointer transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3.5 bg-[#F3F6FA] border border-[#DCE3EC] rounded-xl space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4E5D6C]">
              {entityLabel}
              {target.parentTenderCode ? ` · ${target.parentTenderCode}` : ''}
            </div>
            <div className="text-sm font-bold text-[#0B2239] break-words">
              {target.entityTitle}
            </div>
            {target.entitySubtitle && (
              <div className="text-xs text-[#4E5D6C] break-words">
                {target.entitySubtitle}
              </div>
            )}
          </div>

          <p className="text-xs text-[#4E5D6C] leading-relaxed">
            Bu kaydı doğrudan silme yetkiniz bulunmadığı için talebiniz Sistem Yöneticisine iletilecektir. Yönetici onayladığında kayıt güvenli şekilde geri dönüşüm kutusuna taşınır.
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="delete-request-reason"
              className="block text-xs font-semibold text-[#0B2239]"
            >
              Silme Nedeni / Açıklama (İsteğe bağlı)
            </label>
            <textarea
              id="delete-request-reason"
              rows={3}
              maxLength={SCHEMA_LIMITS.DELETE_REQUEST_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Örn: Mükerrer kayıt açılmış, güncel evrak yeniden yüklenecek…"
              className="w-full px-3 py-2.5 bg-white border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-[#0066B3] resize-none"
            />
            <div className="text-[11px] text-[#4E5D6C] text-right tabular-nums">
              {reason.length}/{SCHEMA_LIMITS.DELETE_REQUEST_REASON_MAX}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium"
            >
              {error}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[42px] px-4 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer transition-colors disabled:opacity-50"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-4 inline-flex items-center gap-2 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Gönderiliyor…</span>
                </>
              ) : (
                <span>Silme Onay Talebi Gönder</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
