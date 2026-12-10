import React, { useEffect, useMemo, useState } from 'react';
import { Wallet, X } from 'lucide-react';
import {
  ACCOUNTING_PAYMENT_METHOD_LABELS,
  AccountingAccount,
  AccountingEntry,
  AccountingPaymentMethod,
  AccountingPaymentStatus,
} from '../types/tender';
import { formatCurrency } from '../lib/trackingAndCalendar';

interface AccountingQuickPayModalProps {
  entry: AccountingEntry | null;
  accounts: AccountingAccount[];
  onClose: () => void;
  onSubmit: (
    entry: AccountingEntry,
    nextStatus: AccountingPaymentStatus,
    nextPaidAmount: number,
    paymentMethod: AccountingPaymentMethod,
    account: { accountId: string; accountName: string }
  ) => Promise<void>;
}

export const AccountingQuickPayModal: React.FC<AccountingQuickPayModalProps> = ({
  entry,
  accounts,
  onClose,
  onSubmit,
}) => {
  const [payAmount, setPayAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<AccountingPaymentMethod>('banka_havale');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sameCurrencyAccounts = useMemo(() => {
    if (!entry) return accounts;
    return accounts.filter((a) => a.currency === entry.currency);
  }, [accounts, entry]);

  useEffect(() => {
    if (!entry) return;
    const remaining = Math.max(0, entry.totalAmount - (entry.paidAmount || 0));
    setPayAmount(String(Number(remaining.toFixed(2))));
    const preferredAcc =
      (entry.accountId
        ? sameCurrencyAccounts.find((a) => a.id === entry.accountId)
        : undefined) ||
      sameCurrencyAccounts.find((a) => a.isDefault) ||
      sameCurrencyAccounts[0];
    setAccountId(preferredAcc?.id || '');
    if (preferredAcc?.accountType === 'kasa') setPaymentMethod('nakit');
    else if (preferredAcc?.accountType === 'kredi_karti') setPaymentMethod('kredi_karti');
    else setPaymentMethod(entry.paymentMethod || 'banka_havale');
    setError(null);
  }, [entry, sameCurrencyAccounts]);

  if (!entry) return null;

  const remaining = Math.max(0, entry.totalAmount - (entry.paidAmount || 0));
  const isIncome = entry.entryType === 'satis_faturasi' || entry.entryType === 'tahsilat';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPay = Math.max(0, Number(payAmount) || 0);
    if (numericPay <= 0) {
      setError('Tahsilat / ödeme tutarı 0’dan büyük olmalıdır.');
      return;
    }
    const nextTotalPaid = Number(
      Math.min(entry.totalAmount, (entry.paidAmount || 0) + numericPay).toFixed(2)
    );
    const nextStatus: AccountingPaymentStatus =
      nextTotalPaid >= entry.totalAmount - 0.009 ? 'odendi' : 'kismi';
    const pickedAccount = sameCurrencyAccounts.find((a) => a.id === accountId);

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(entry, nextStatus, nextTotalPaid, paymentMethod, {
        accountId: pickedAccount?.id || '',
        accountName: pickedAccount?.name || '',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ödeme işlemi kaydedilemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B2239]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hızlı Tahsilat ve Ödeme İşle"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#DCE3EC] overflow-hidden">
        <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wallet className="w-5 h-5 text-[#34D399] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-white truncate">
                {isIncome ? 'Tahsilat İşle (Kasa / Banka)' : 'Ödeme İşle (Kasa / Banka)'}
              </h2>
              <p className="text-xs text-slate-300 truncate">{entry.companyName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-300 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium"
            >
              {error}
            </div>
          )}

          <div className="p-3.5 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg space-y-1.5 text-xs">
            <div className="font-semibold text-[#0B2239] truncate">{entry.title}</div>
            <div className="flex items-center justify-between text-[#4E5D6C]">
              <span>Fatura Toplamı:</span>
              <span className="font-mono font-semibold text-[#0B2239] tabular-nums">
                {formatCurrency(entry.totalAmount, entry.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#4E5D6C]">
              <span>Kalan Açık Bakiye:</span>
              <span className="font-mono font-bold text-amber-700 tabular-nums">
                {formatCurrency(remaining, entry.currency)}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
              {isIncome ? 'Tahsil Edilecek Tutar' : 'Ödenecek Tutar'} ({entry.currency}) *
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                required
                min={0.01}
                max={remaining > 0 ? remaining : entry.totalAmount}
                step="any"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="flex-1 min-h-[44px] px-3 py-2 bg-white border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
              />
              <button
                type="button"
                onClick={() => setPayAmount(String(Number(remaining.toFixed(2))))}
                className="min-h-[44px] px-3 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-semibold text-[#0066B3] rounded-lg cursor-pointer whitespace-nowrap"
              >
                Tamamı
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
              {isIncome ? 'Giriş Yapılacak Kasa / Banka' : 'Çıkış Yapılacak Kasa / Banka / Kart'}
            </label>
            <select
              value={accountId}
              onChange={(e) => {
                const nextId = e.target.value;
                setAccountId(nextId);
                const acc = sameCurrencyAccounts.find((a) => a.id === nextId);
                if (acc?.accountType === 'kasa') setPaymentMethod('nakit');
                else if (acc?.accountType === 'kredi_karti')
                  setPaymentMethod('kredi_karti');
                else if (acc) setPaymentMethod('banka_havale');
              }}
              className="w-full min-h-[44px] px-3 py-2 bg-white border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
            >
              <option value="">Hesap Seçme (Yalnızca Durum Güncelle)</option>
              {sameCurrencyAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.currency})
                </option>
              ))}
            </select>
            {sameCurrencyAccounts.length === 0 && (
              <p className="text-[11px] text-[#4E5D6C] mt-1">
                {entry.currency} para biriminde tanımlı kasa/banka hesabı yok; “Kasa &amp; Banka” sekmesinden ekleyebilirsiniz.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0B2239] mb-1.5">
              Ödeme Yöntemi
            </label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as AccountingPaymentMethod)}
              className="w-full min-h-[44px] px-3 py-2 bg-white border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
            >
              {(Object.keys(ACCOUNTING_PAYMENT_METHOD_LABELS) as AccountingPaymentMethod[]).map(
                (m) => (
                  <option key={m} value={m}>
                    {ACCOUNTING_PAYMENT_METHOD_LABELS[m]}
                  </option>
                )
              )}
            </select>
          </div>

          <div className="pt-3 border-t border-[#DCE3EC] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-sm font-medium rounded-lg cursor-pointer"
            >
              İptal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 py-2 bg-[#007A53] hover:bg-[#006344] text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'İşleniyor…' : 'Tahsilat / Ödeme Kaydet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
