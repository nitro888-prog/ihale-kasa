import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Loader2, TrendingDown, X, XCircle } from 'lucide-react';
import {
  CurrencyCode,
  SCHEMA_LIMITS,
  STATUS_LABELS,
  TENDER_LOSS_REASON_LABELS,
  Tender,
  TenderLossReason,
  TenderStatus,
} from '../types/tender';
import { TenderOutcomeInput } from '../services/firestoreService';
import { formatCurrency, formatTurkishDate, getTodayDateStr } from '../lib/trackingAndCalendar';

interface TenderOutcomeModalProps {
  open: boolean;
  tender: Tender | null;
  presetStatus?: TenderStatus | null;
  onClose: () => void;
  onSubmit: (tender: Tender, outcome: TenderOutcomeInput) => Promise<void>;
}

const OUTCOME_STATUSES: {
  value: TenderStatus;
  label: string;
  desc: string;
}[] = [
  {
    value: 'kazanildi',
    label: 'Kazanıldı',
    desc: 'İhale firmamız lehine sonuçlandı',
  },
  {
    value: 'kaybedildi',
    label: 'Kaybedildi',
    desc: 'Kazanan firma, fiyat ve kaybetme nedeni kaydedilir',
  },
  {
    value: 'sonuclandi',
    label: 'Sonuçlandı (Diğer)',
    desc: 'Süreç tamamlandı / karara bağlandı',
  },
  {
    value: 'iptal',
    label: 'İptal Edildi',
    desc: 'Kurum tarafından iptal edildi veya katılım olmadı',
  },
];

export const TenderOutcomeModal: React.FC<TenderOutcomeModalProps> = ({
  open,
  tender,
  presetStatus = null,
  onClose,
  onSubmit,
}) => {
  const [status, setStatus] = useState<TenderStatus>('kaybedildi');
  const [winnerCompany, setWinnerCompany] = useState('');
  const [winningPrice, setWinningPrice] = useState('');
  const [winningCurrency, setWinningCurrency] = useState<CurrencyCode>('TRY');
  const [lossReason, setLossReason] = useState<TenderLossReason | ''>('fiyat_yuksekligi');
  const [lossDetail, setLossDetail] = useState('');
  const [resultDate, setResultDate] = useState(getTodayDateStr());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !tender) return;
    const initialStatus: TenderStatus =
      presetStatus ||
      (tender.status === 'kazanildi' ||
      tender.status === 'kaybedildi' ||
      tender.status === 'sonuclandi' ||
      tender.status === 'iptal'
        ? tender.status
        : 'kaybedildi');

    setStatus(initialStatus);
    setWinnerCompany(tender.winnerCompany || '');
    setWinningPrice(
      tender.winningPrice && tender.winningPrice > 0 ? String(tender.winningPrice) : ''
    );
    setWinningCurrency(tender.winningCurrency || tender.currency || 'TRY');
    setLossReason(tender.lossReason || 'fiyat_yuksekligi');
    setLossDetail(tender.lossDetail || '');
    setResultDate(tender.resultDate || getTodayDateStr());
    setError(null);
  }, [open, tender, presetStatus]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open || !tender) return null;

  const numericWinningPrice = Math.max(0, Number(winningPrice) || 0);
  const showPriceDelta =
    status === 'kaybedildi' &&
    numericWinningPrice > 0 &&
    tender.estimatedAmount > 0 &&
    winningCurrency === tender.currency;
  const priceDiff = showPriceDelta ? numericWinningPrice - tender.estimatedAmount : 0;
  const priceDiffPct =
    showPriceDelta && tender.estimatedAmount > 0
      ? (priceDiff / tender.estimatedAmount) * 100
      : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'kaybedildi' && !winnerCompany.trim() && !lossReason) {
      setError('Kaybedilen ihalede en azından kazanan firma veya kaybetme nedeni belirtilmelidir.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(tender, {
        status,
        winnerCompany: status === 'kaybedildi' ? winnerCompany.trim() : '',
        winningPrice: status === 'kaybedildi' ? numericWinningPrice : 0,
        winningCurrency: status === 'kaybedildi' ? winningCurrency : '',
        lossReason: status === 'kaybedildi' ? lossReason : '',
        lossDetail: status === 'kaybedildi' ? lossDetail.trim() : '',
        resultDate: resultDate || getTodayDateStr(),
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'İhale sonucu kaydedilirken bir hata oluştu.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B2239]/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-white border border-[#DCE3EC] rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#DCE3EC] flex items-center justify-between gap-4 sticky top-0 bg-white z-10">
          <div>
            <p className="text-[11px] font-mono text-[#0066B3] font-semibold">
              {tender.trackingCode} · {formatTurkishDate(tender.tenderDate)}
            </p>
            <h2 className="font-display text-base font-bold text-[#0B2239]">
              İhale Sonucunu Kaydet
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="w-9 h-9 rounded-lg border border-[#DCE3EC] flex items-center justify-center text-[#4E5D6C] hover:bg-[#F3F6FA]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="bg-[#F3F6FA] border border-[#DCE3EC] rounded-xl p-3.5">
            <p className="text-xs font-semibold text-[#0B2239] line-clamp-2">
              {tender.title}
            </p>
            <p className="text-[11px] text-[#4E5D6C] mt-1">
              {tender.authority}
              {tender.estimatedAmount > 0 && (
                <> · Yaklaşık / Teklif Tutarı: <strong className="tabular-nums">{formatCurrency(tender.estimatedAmount, tender.currency)}</strong></>
              )}
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0B2239] mb-2">
              İhale Sonucu
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {OUTCOME_STATUSES.map((opt) => {
                const selected = status === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStatus(opt.value)}
                    className={`text-left p-3 rounded-xl border transition-colors ${
                      selected
                        ? opt.value === 'kazanildi'
                          ? 'bg-[#007A53]/10 border-[#007A53] text-[#0B2239]'
                          : opt.value === 'kaybedildi'
                          ? 'bg-orange-50 border-orange-500 text-[#0B2239]'
                          : 'bg-[#0066B3]/10 border-[#0066B3] text-[#0B2239]'
                        : 'bg-white border-[#DCE3EC] text-[#4E5D6C] hover:border-[#0066B3]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        {opt.value === 'kazanildi' && <Award className="w-3.5 h-3.5 text-[#007A53]" />}
                        {opt.value === 'kaybedildi' && <TrendingDown className="w-3.5 h-3.5 text-orange-600" />}
                        {opt.value === 'sonuclandi' && <CheckCircle2 className="w-3.5 h-3.5 text-[#0066B3]" />}
                        {opt.value === 'iptal' && <XCircle className="w-3.5 h-3.5 text-red-600" />}
                        {opt.label}
                      </span>
                      {selected && (
                        <span className="text-[10px] font-semibold text-[#0066B3]">
                          Seçili
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#4E5D6C] mt-1">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
              Sonuç Tarihi
            </label>
            <input
              type="date"
              value={resultDate}
              onChange={(e) => setResultDate(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
            />
          </div>

          {status === 'kaybedildi' && (
            <div className="space-y-4 p-4 rounded-xl bg-orange-50/70 border border-orange-200">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-orange-900">
                  Kaybedilen İhale · Rakip & Fiyat Analizi
                </p>
                <span className="text-[11px] text-orange-700">
                  Sonraki teklif fiyatlaması için arşivlenir
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
                  Kazanan Firma / Kuruluş
                </label>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.WINNER_COMPANY_MAX}
                  value={winnerCompany}
                  onChange={(e) => setWinnerCompany(e.target.value)}
                  placeholder="Örn: XYZ Savunma Sistemleri A.Ş."
                  className="w-full min-h-[42px] px-3 py-2 bg-white border border-orange-200 rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
                    Kazanan Teklif Fiyatı
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={winningPrice}
                    onChange={(e) => setWinningPrice(e.target.value)}
                    placeholder="Örn: 1250000"
                    className="w-full min-h-[42px] px-3 py-2 bg-white border border-orange-200 rounded-lg text-sm text-[#0B2239] tabular-nums focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
                    Para Birimi
                  </label>
                  <select
                    value={winningCurrency}
                    onChange={(e) => setWinningCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[42px] px-3 py-2 bg-white border border-orange-200 rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-orange-500"
                  >
                    <option value="TRY">TRY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
              </div>

              {showPriceDelta && (
                <div className="text-xs px-3 py-2 rounded-lg bg-white border border-orange-200 text-[#0B2239] tabular-nums">
                  Bizim tutarımıza göre fark:{' '}
                  <strong className={priceDiff < 0 ? 'text-orange-700' : 'text-[#007A53]'}>
                    {priceDiff >= 0 ? '+' : ''}
                    {formatCurrency(priceDiff, tender.currency)} (
                    {priceDiffPct >= 0 ? '+' : ''}
                    {priceDiffPct.toFixed(1)}%)
                  </strong>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
                  Kaybetme Nedeni
                </label>
                <select
                  value={lossReason}
                  onChange={(e) => setLossReason(e.target.value as TenderLossReason | '')}
                  className="w-full min-h-[42px] px-3 py-2 bg-white border border-orange-200 rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <option value="">Seçiniz...</option>
                  {(Object.keys(TENDER_LOSS_REASON_LABELS) as TenderLossReason[]).map(
                    (key) => (
                      <option key={key} value={key}>
                        {TENDER_LOSS_REASON_LABELS[key]}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
                  Kayıp Detayı / Fiyat Değerlendirmesi
                </label>
                <textarea
                  rows={3}
                  maxLength={SCHEMA_LIMITS.LOSS_DETAIL_MAX}
                  value={lossDetail}
                  onChange={(e) => setLossDetail(e.target.value)}
                  placeholder="Örn: Rakip firma %8 daha düşük birim fiyat verdi, lojistik maliyeti aşağı çekilmeli..."
                  className="w-full px-3 py-2 bg-white border border-orange-200 rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#DCE3EC]">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 rounded-lg border border-[#DCE3EC] text-xs font-semibold text-[#4E5D6C] hover:bg-[#F3F6FA]"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0066B3] hover:bg-[#005291] disabled:opacity-60 text-white text-xs font-semibold"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {STATUS_LABELS[status]} Olarak Kaydet
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
