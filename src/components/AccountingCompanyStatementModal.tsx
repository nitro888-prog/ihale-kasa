import React, { useMemo, useState } from 'react';
import { Building2, Download, FileDown, Loader2, Plus, RotateCcw, X } from 'lucide-react';
import {
  ACCOUNTING_COMPANY_TYPE_LABELS,
  ACCOUNTING_ENTRY_TYPE_LABELS,
  AccountingCheque,
  AccountingCompany,
  AccountingEntry,
  CurrencyCode,
} from '../types/tender';
import {
  buildFilteredStatementBucket,
  computeCompanyStatement,
  CURRENCIES,
} from '../lib/accountingUtils';
import { downloadCompanyStatementPdf } from '../lib/accountingReportPdf';
import { formatCurrency, formatTurkishDate } from '../lib/trackingAndCalendar';
import { AccountingEntryPrefill } from './AccountingEntryModal';

interface AccountingCompanyStatementModalProps {
  ownCompanyName?: string;
  company: AccountingCompany | null;
  entries: AccountingEntry[];
  cheques: AccountingCheque[];
  canManageAccounting: boolean;
  onClose: () => void;
  onNewEntryForCompany: (prefill: AccountingEntryPrefill) => void;
  onViewEntry: (entry: AccountingEntry) => void;
}

export const AccountingCompanyStatementModal: React.FC<
  AccountingCompanyStatementModalProps
> = ({
  ownCompanyName,
  company,
  entries,
  cheques,
  canManageAccounting,
  onClose,
  onNewEntryForCompany,
  onViewEntry,
}) => {
  const [currency, setCurrency] = useState<CurrencyCode>('TRY');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const statement = useMemo(() => {
    if (!company) return null;
    return computeCompanyStatement(company.id, company.name, entries, cheques);
  }, [company, entries, cheques]);

  React.useEffect(() => {
    setDateFrom('');
    setDateTo('');
    setPdfError(null);
  }, [company?.id, company?.name]);

  React.useEffect(() => {
    if (!statement) return;
    const firstNonEmpty = CURRENCIES.find(
      (c) =>
        statement.byCurrency[c].lines.length > 0 ||
        statement.byCurrency[c].openChequesCount > 0
    );
    if (firstNonEmpty) setCurrency(firstNonEmpty);
  }, [statement]);

  if (!company || !statement) return null;

  const bucket = buildFilteredStatementBucket(statement, currency, dateFrom, dateTo);

  const handleExportCsv = () => {
    const header = ['Tarih', 'İşlem Türü', 'Belge No', 'Açıklama', 'Borç', 'Alacak', 'Bakiye'];
    const rows: string[][] = [];
    if (bucket.hasPriorActivity) {
      rows.push([
        dateFrom || '',
        'Dönem Öncesi Devir',
        '',
        'Seçilen başlangıç tarihinden önceki net devir bakiyesi',
        bucket.openingBalance > 0 ? String(bucket.openingBalance) : '0',
        bucket.openingBalance < 0 ? String(Math.abs(bucket.openingBalance)) : '0',
        String(bucket.openingBalance),
      ]);
    }
    for (const line of bucket.lines) {
      rows.push([
        line.entry.entryDate,
        ACCOUNTING_ENTRY_TYPE_LABELS[line.entry.entryType],
        line.entry.invoiceNo || '',
        line.entry.title,
        String(line.debit),
        String(line.credit),
        String(line.runningBalance),
      ]);
    }
    const csv = [header, ...rows]
      .map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(';'))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cari-ekstre-${company.name.toLowerCase().replace(/\s+/g, '-')}-${currency}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    setPdfError(null);
    try {
      await downloadCompanyStatementPdf({
        ownCompanyName,
        company,
        entries,
        cheques,
        currency,
        dateFrom,
        dateTo,
      });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Cari ekstre PDF oluşturulamadı.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B2239]/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Cari Hesap Ekstresi"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-4xl max-h-[90vh] rounded-2xl border border-[#DCE3EC] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 bg-[#0B2239] text-white border-b-2 border-[#007A53] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-[#34D399] font-semibold">
              {ACCOUNTING_COMPANY_TYPE_LABELS[company.companyType]} · Cari Hesap Ekstresi
            </div>
            <h2 className="font-display text-lg font-bold text-white mt-0.5 flex items-center gap-2 truncate">
              <Building2 className="w-5 h-5 text-[#FBBF24] shrink-0" />
              <span className="truncate">{company.name}</span>
            </h2>
            {(company.taxOffice || company.taxNumber || company.iban) && (
              <p className="text-xs text-slate-300 font-mono mt-0.5 truncate">
                {company.taxOffice} {company.taxNumber ? `· VKN: ${company.taxNumber}` : ''}{' '}
                {company.iban ? `· IBAN: ${company.iban}` : ''}
              </p>
            )}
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

        {/* Araç Çubuğu & Özet */}
        <div className="px-5 py-3.5 bg-[#F3F6FA] border-b border-[#DCE3EC] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex border border-[#DCE3EC] rounded-lg overflow-hidden bg-white">
                {CURRENCIES.map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => setCurrency(cur)}
                    className={`min-h-[36px] px-3 text-xs font-mono font-bold cursor-pointer ${
                      currency === cur
                        ? 'bg-[#0B2239] text-white'
                        : 'text-[#4E5D6C] hover:text-[#0B2239]'
                    }`}
                  >
                    {cur}
                  </button>
                ))}
              </div>

              {canManageAccounting && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNewEntryForCompany({
                      entryType:
                        bucket.closingBalance > 0
                          ? 'tahsilat'
                          : bucket.closingBalance < 0
                          ? 'odeme'
                          : 'alis_faturasi',
                      companyId: company.id,
                      companyName: company.name,
                      currency,
                    });
                  }}
                  className="min-h-[36px] px-3 inline-flex items-center gap-1.5 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tahsilat / Ödeme İşle</span>
                </button>
              )}

              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportPdf}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 bg-[#0B2239] hover:bg-[#143252] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5 text-[#FBBF24]" />
                )}
                <span>{exportingPdf ? 'Hazırlanıyor…' : 'Ekstre PDF'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] bg-white hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#0066B3]" />
                <span>Ekstre CSV</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <div>
                <span className="text-[#4E5D6C]">Borç: </span>
                <span className="font-semibold text-[#0B2239]">
                  {formatCurrency(bucket.totalDebit, currency)}
                </span>
              </div>
              <div>
                <span className="text-[#4E5D6C]">Alacak: </span>
                <span className="font-semibold text-[#0B2239]">
                  {formatCurrency(bucket.totalCredit, currency)}
                </span>
              </div>
              <div>
                <span className="text-[#4E5D6C]">Net Bakiye: </span>
                <span
                  className={`font-bold ${
                    bucket.closingBalance > 0
                      ? 'text-[#007A53]'
                      : bucket.closingBalance < 0
                      ? 'text-red-700'
                      : 'text-[#0B2239]'
                  }`}
                >
                  {formatCurrency(Math.abs(bucket.closingBalance), currency)}{' '}
                  {bucket.closingBalance > 0
                    ? '(Alacağımız)'
                    : bucket.closingBalance < 0
                    ? '(Borcumuz)'
                    : '(Kapalı)'}
                </span>
              </div>
            </div>
          </div>

          {/* Tarih Aralığı Filtresi */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#DCE3EC]">
            <span className="text-[11px] font-semibold text-[#4E5D6C]">Ekstre Dönemi:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Ekstre Başlangıç Tarihi"
              className="min-h-[34px] px-2.5 bg-white border border-[#DCE3EC] rounded-lg text-xs font-mono text-[#0B2239]"
            />
            <span className="text-xs text-[#4E5D6C]">—</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Ekstre Bitiş Tarihi"
              className="min-h-[34px] px-2.5 bg-white border border-[#DCE3EC] rounded-lg text-xs font-mono text-[#0B2239]"
            />
            {(dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
                className="min-h-[34px] px-2.5 inline-flex items-center gap-1 border border-[#DCE3EC] bg-white hover:bg-[#F3F6FA] text-[#4E5D6C] hover:text-[#0B2239] text-xs font-medium rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Tüm Tarihler</span>
              </button>
            )}
          </div>

          {pdfError && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {pdfError}
            </div>
          )}
        </div>

        {/* Hareket Tablosu */}
        <div className="flex-1 overflow-y-auto">
          {bucket.lines.length === 0 && !bucket.hasPriorActivity ? (
            <div className="p-10 text-center text-xs text-[#4E5D6C]">
              Bu firma için {currency} para biriminde seçilen dönemde cari hareket bulunmuyor.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#F3F6FA] border-b border-[#DCE3EC] text-[#4E5D6C] sticky top-0">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Tarih</th>
                  <th className="py-2.5 px-4 font-semibold">Tür &amp; Belge</th>
                  <th className="py-2.5 px-4 font-semibold">Açıklama</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Borç</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Alacak</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Bakiye</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC]">
                {bucket.hasPriorActivity && (
                  <tr className="bg-[#F3F6FA]/70">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-[#4E5D6C]">
                      {dateFrom ? formatTurkishDate(dateFrom) : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-[#0B2239]">
                      Dönem Öncesi Devir
                    </td>
                    <td className="py-2.5 px-4 text-[#4E5D6C]">
                      Başlangıç tarihinden önceki devir bakiyesi
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#0B2239]">
                      {bucket.openingBalance > 0
                        ? formatCurrency(bucket.openingBalance, currency)
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#007A53]">
                      {bucket.openingBalance < 0
                        ? formatCurrency(Math.abs(bucket.openingBalance), currency)
                        : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                        bucket.openingBalance > 0
                          ? 'text-[#007A53]'
                          : bucket.openingBalance < 0
                          ? 'text-red-700'
                          : 'text-[#0B2239]'
                      }`}
                    >
                      {formatCurrency(bucket.openingBalance, currency)}
                    </td>
                  </tr>
                )}
                {bucket.lines.map((line) => (
                  <tr
                    key={line.entry.id}
                    onClick={() => {
                      onClose();
                      onViewEntry(line.entry);
                    }}
                    className="hover:bg-[#F3F6FA]/70 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-[#4E5D6C]">
                      {formatTurkishDate(line.entry.entryDate)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#0B2239]">
                        {ACCOUNTING_ENTRY_TYPE_LABELS[line.entry.entryType]}
                      </div>
                      {line.entry.invoiceNo && (
                        <div className="text-[11px] font-mono text-[#4E5D6C]">
                          {line.entry.invoiceNo}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-[#0B2239]">{line.entry.title}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0B2239]">
                      {line.debit > 0 ? formatCurrency(line.debit, currency) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#007A53]">
                      {line.credit > 0 ? formatCurrency(line.credit, currency) : '—'}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono font-bold tabular-nums ${
                        line.runningBalance > 0
                          ? 'text-[#007A53]'
                          : line.runningBalance < 0
                          ? 'text-red-700'
                          : 'text-[#0B2239]'
                      }`}
                    >
                      {formatCurrency(line.runningBalance, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {bucket.openChequesCount > 0 && (
          <div className="px-5 py-3 bg-[#F3F6FA] border-t border-[#DCE3EC] text-xs font-mono tabular-nums text-[#0B2239]">
            Açık Çek Riski: {bucket.openChequesCount} adet ·{' '}
            {formatCurrency(bucket.openChequesAmount, currency)}
          </div>
        )}
      </div>
    </div>
  );
};

