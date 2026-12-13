import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  CalendarPlus,
  Zap,
  ExternalLink,
  History,
  Flag,
  AlertTriangle,
  TrendingDown,
  ShieldAlert,
  Edit3,
  Trash2,
  CheckCircle2,
  X,
  Lock,
  ArrowUpDown,
  Loader2,
  Database,
} from 'lucide-react';
import {
  CHECKLIST_ITEMS,
  CompanyProfile,
  DeleteRequest,
  isOwnRecord,
  PROCUREMENT_LABELS,
  STATUS_LABELS,
  TENDER_LOSS_REASON_LABELS,
  Tender,
  TenderLossReason,
  TenderStatus,
} from '../types/tender';
import {
  downloadTenderICS,
  formatCurrency,
  formatTurkishDate,
  formatTurkishTimestamp,
  getDaysDifference,
  getRelativeDayLabel,
  getTodayDateStr,
  isTenderActivelyUpcoming,
  isTenderOverdue,
} from '../lib/trackingAndCalendar';
import { trIncludes } from '../lib/turkishSearch';
import { DeleteRequestTarget } from './DeleteRequestModal';
import { BulkPurgeResult } from '../services/firestoreService';

interface TendersListViewProps {
  tenders: Tender[];
  companyProfile: CompanyProfile | null;
  currentUid?: string;
  isAdmin?: boolean;
  canCreateTender?: boolean;
  canEditTender?: boolean;
  canDeleteTender?: boolean;
  deleteRequests?: DeleteRequest[];
  pendingDeleteRequestsCount?: number;
  onOpenDeleteRequests?: () => void;
  onNewTender: () => void;
  onSelectTender: (tender: Tender) => void;
  onEditTender?: (tender: Tender) => void;
  onQuickStatusChange?: (tender: Tender, status: TenderStatus) => Promise<void> | void;
  onDeleteTender?: (tender: Tender, options?: { permanent?: boolean }) => Promise<void>;
  onPurgeAllTenders?: (onProgress?: (msg: string) => void) => Promise<BulkPurgeResult>;
  onPurgeEntireDatabase?: (onProgress?: (msg: string) => void) => Promise<BulkPurgeResult>;
  onRequestDelete?: (target: DeleteRequestTarget) => void;
  onOpenTenderDay: (tenderId: string) => void;
  onOpenOutcomeModal?: (tender: Tender, presetStatus?: TenderStatus) => void;
  onOpenAuditLogs?: () => void;
  auditLogCount?: number;
}

type FilterTab =
  | 'all'
  | 'active'
  | 'overdue'
  | 'kazanildi'
  | 'kaybedildi'
  | 'closed';

type SortOrder = 'date_asc' | 'date_desc' | 'created_desc' | 'amount_desc';

const STATUS_KEYS: TenderStatus[] = [
  'hazirlik',
  'onay_bekliyor',
  'teslim_edildi',
  'kazanildi',
  'kaybedildi',
  'sonuclandi',
  'iptal',
];

export const TendersListView: React.FC<TendersListViewProps> = ({
  tenders,
  companyProfile,
  currentUid = '',
  isAdmin = false,
  canCreateTender = true,
  canEditTender = false,
  canDeleteTender = false,
  deleteRequests = [],
  pendingDeleteRequestsCount = 0,
  onOpenDeleteRequests,
  onNewTender,
  onSelectTender,
  onEditTender,
  onQuickStatusChange,
  onDeleteTender,
  onPurgeAllTenders,
  onPurgeEntireDatabase,
  onRequestDelete,
  onOpenTenderDay,
  onOpenOutcomeModal,
  onOpenAuditLogs,
  auditLogCount = 0,
}) => {
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('date_asc');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyTenderId, setBusyTenderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [purgeConfirmMode, setPurgeConfirmMode] = useState<'none' | 'tenders' | 'database'>('none');
  const [purgeRunning, setPurgeRunning] = useState(false);
  const [purgeProgress, setPurgeProgress] = useState('');
  const todayStr = getTodayDateStr();

  const stats = useMemo(() => {
    let active = 0;
    let overdue = 0;
    let won = 0;
    let lost = 0;
    let closed = 0;
    for (const t of tenders) {
      if (isTenderActivelyUpcoming(t, todayStr)) active += 1;
      if (isTenderOverdue(t, todayStr)) overdue += 1;
      if (t.status === 'kazanildi') won += 1;
      if (t.status === 'kaybedildi') lost += 1;
      if (t.status === 'sonuclandi' || t.status === 'iptal') closed += 1;
    }
    return {
      total: tenders.length,
      active,
      overdue,
      won,
      lost,
      closed,
    };
  }, [tenders, todayStr]);

  const lostTenders = useMemo(
    () => tenders.filter((t) => t.status === 'kaybedildi'),
    [tenders]
  );

  const filtered = useMemo(() => {
    const q = search.trim();
    const list = tenders.filter((t) => {
      if (filterTab === 'active') {
        if (!isTenderActivelyUpcoming(t, todayStr)) return false;
      } else if (filterTab === 'overdue') {
        if (!isTenderOverdue(t, todayStr)) return false;
      } else if (filterTab === 'kazanildi') {
        if (t.status !== 'kazanildi') return false;
      } else if (filterTab === 'kaybedildi') {
        if (t.status !== 'kaybedildi') return false;
      } else if (filterTab === 'closed') {
        if (t.status !== 'sonuclandi' && t.status !== 'iptal') return false;
      }

      if (!q) return true;
      return (
        trIncludes(t.trackingCode, q) ||
        trIncludes(t.ikn || '', q) ||
        trIncludes(t.title, q) ||
        trIncludes(t.authority, q) ||
        trIncludes(t.location || '', q) ||
        trIncludes(t.winnerCompany || '', q) ||
        trIncludes(t.lossDetail || '', q) ||
        trIncludes(t.createdByName || '', q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortOrder === 'date_asc') {
        const cmp = `${a.tenderDate} ${a.tenderTime}`.localeCompare(
          `${b.tenderDate} ${b.tenderTime}`
        );
        return cmp;
      }
      if (sortOrder === 'date_desc') {
        return `${b.tenderDate} ${b.tenderTime}`.localeCompare(
          `${a.tenderDate} ${a.tenderTime}`
        );
      }
      if (sortOrder === 'amount_desc') {
        return (Number(b.estimatedAmount) || 0) - (Number(a.estimatedAmount) || 0);
      }
      const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds || 0;
      const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds || 0;
      return bSec - aSec;
    });
    return sorted;
  }, [tenders, search, filterTab, sortOrder, todayStr]);

  const getStatusClass = (status: TenderStatus): string => {
    switch (status) {
      case 'kazanildi':
      case 'teslim_edildi':
        return 'text-[#007A53]';
      case 'kaybedildi':
        return 'text-orange-700';
      case 'onay_bekliyor':
        return 'text-amber-700';
      case 'iptal':
        return 'text-red-700';
      case 'sonuclandi':
        return 'text-[#4E5D6C]';
      default:
        return 'text-[#0066B3]';
    }
  };

  const topLossReason = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of lostTenders) {
      if (!t.lossReason) continue;
      counts.set(t.lossReason, (counts.get(t.lossReason) || 0) + 1);
    }
    let bestKey = '';
    let bestCount = 0;
    counts.forEach((c, k) => {
      if (c > bestCount) {
        bestCount = c;
        bestKey = k;
      }
    });
    return bestKey
      ? {
          label: TENDER_LOSS_REASON_LABELS[bestKey as TenderLossReason] || bestKey,
          count: bestCount,
        }
      : null;
  }, [lostTenders]);

  const handleStatusIntervention = async (tender: Tender, nextStatus: TenderStatus) => {
    if (!onQuickStatusChange || tender.status === nextStatus) return;
    setActionError(null);
    setActionSuccess(null);
    setBusyTenderId(tender.id);
    try {
      await onQuickStatusChange(tender, nextStatus);
      setActionSuccess(
        `${tender.trackingCode} durumu "${STATUS_LABELS[nextStatus]}" olarak güncellendi.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'İhale durumu güncellenirken bir hata oluştu.'
      );
    } finally {
      setBusyTenderId(null);
    }
  };

  const handleDeleteConfirm = async (tender: Tender, permanent = false) => {
    if (!onDeleteTender) return;
    setActionError(null);
    setActionSuccess(null);
    setBusyTenderId(tender.id);
    try {
      await onDeleteTender(tender, permanent ? { permanent: true } : undefined);
      setConfirmDeleteId(null);
      setActionSuccess(
        permanent
          ? `${tender.trackingCode} · "${tender.title}" ve bağlı alt verileri kalıcı olarak silindi.`
          : `${tender.trackingCode} · "${tender.title}" geri dönüşüm kutusuna taşındı.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'İhale kaydı silinirken yetki veya bağlantı hatası oluştu.'
      );
    } finally {
      setBusyTenderId(null);
    }
  };

  const handleExecuteBulkPurge = async () => {
    if (purgeConfirmMode === 'none') return;
    const isDbWipe = purgeConfirmMode === 'database';
    const runner = isDbWipe ? onPurgeEntireDatabase : onPurgeAllTenders;
    if (!runner) return;

    setActionError(null);
    setActionSuccess(null);
    setPurgeRunning(true);
    setPurgeProgress(isDbWipe ? 'Veritabanı sıfırlanıyor…' : 'Tüm ihaleler temizleniyor…');
    try {
      const res = await runner((msg) => setPurgeProgress(msg));
      setPurgeConfirmMode('none');
      setConfirmDeleteId(null);
      setActionSuccess(
        isDbWipe
          ? `Veritabanı temizlendi: ${res.deletedTenders} ihale, ${res.deletedSubdocs} alt belge/parça, ${res.deletedPricingSheets} fiyat çalışması, ${res.deletedTrash} çöp kutusu ve ${res.deletedOtherDocs} çalışma alanı kaydı kalıcı olarak silindi.`
          : `Tüm ihaleler silindi: ${res.deletedTenders} ihale, ${res.deletedSubdocs} alt belge/parça, ${res.deletedPricingSheets} fiyat çalışması ve ${res.deletedTrash} çöp kutusu kaydı kalıcı olarak temizlendi.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Toplu silme işlemi sırasında bir hata oluştu.'
      );
    } finally {
      setPurgeRunning(false);
      setPurgeProgress('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Özet Durum Kartları (Tıklanabilir Hızlı Filtre) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {(
          [
            {
              id: 'all',
              label: 'Toplam Dosya',
              value: stats.total,
              accent: 'border-[#DCE3EC] text-[#0B2239]',
            },
            {
              id: 'active',
              label: 'Aktif Yaklaşan',
              value: stats.active,
              accent: 'border-[#0066B3]/30 text-[#0066B3]',
            },
            {
              id: 'overdue',
              label: 'Sonuç Bekleyen',
              value: stats.overdue,
              accent:
                stats.overdue > 0
                  ? 'border-amber-300 bg-amber-50/40 text-amber-800'
                  : 'border-[#DCE3EC] text-[#4E5D6C]',
            },
            {
              id: 'kazanildi',
              label: 'Kazanılan',
              value: stats.won,
              accent: 'border-[#007A53]/30 text-[#007A53]',
            },
            {
              id: 'kaybedildi',
              label: 'Kaybedilen',
              value: stats.lost,
              accent: 'border-orange-300/70 text-orange-800',
            },
          ] as { id: FilterTab; label: string; value: number; accent: string }[]
        ).map((card) => {
          const isSelected = filterTab === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setFilterTab(card.id)}
              className={`p-3.5 bg-white border rounded-xl text-left transition-all cursor-pointer ${
                isSelected
                  ? 'border-[#0066B3] ring-2 ring-[#0066B3]/15'
                  : `${card.accent} hover:border-[#0066B3]/50`
              }`}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4E5D6C]">
                {card.label}
              </div>
              <div className="mt-1 font-display text-2xl font-bold font-mono tabular-nums text-[#0B2239]">
                {card.value}
              </div>
            </button>
          );
        })}
      </div>

      {/* Hata veya Başarı Bildirim Çubuğu */}
      {actionError && (
        <div
          role="alert"
          className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-start justify-between gap-3 text-xs text-red-800 font-medium"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Hata mesajını kapat"
            className="text-red-700 hover:text-red-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionSuccess && (
        <div
          role="status"
          className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3 text-xs text-emerald-900 font-medium"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#007A53] shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            aria-label="Bilgi mesajını kapat"
            className="text-emerald-800 hover:text-emerald-950 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Arama, Sıralama & Filtre Araç Çubuğu */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#868686] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Takip no, İKN, ihale adı, kurum veya kazanan firma ara..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
              />
            </div>

            <div className="relative shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-[#4E5D6C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                aria-label="Sıralama"
                className="min-h-[44px] pl-8 pr-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-xs font-semibold text-[#0B2239] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
              >
                <option value="date_asc">İhale Tarihi (Yakından Uzağa)</option>
                <option value="date_desc">İhale Tarihi (Yeniden Eskiye)</option>
                <option value="created_desc">Son Eklenenler Önce</option>
                <option value="amount_desc">Yaklaşık Maliyet (Yüksekten Düşüğe)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenAuditLogs && (
              <button
                type="button"
                onClick={onOpenAuditLogs}
                className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 bg-white border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <History className="w-4 h-4 text-[#0066B3]" />
                <span>İşlem Kayıtları{auditLogCount > 0 ? ` (${auditLogCount})` : ''}</span>
              </button>
            )}

            {(isAdmin || canCreateTender) && (
              <button
                type="button"
                onClick={onNewTender}
                className="min-h-[44px] px-4 inline-flex items-center gap-1.5 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Yeni İhale</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: `Tümü (${stats.total})` },
                { id: 'active', label: `Aktif Yaklaşan (${stats.active})` },
                {
                  id: 'overdue',
                  label:
                    stats.overdue > 0 ? `Süresi Geçen (${stats.overdue})` : 'Süresi Geçen',
                },
                { id: 'kazanildi', label: `Kazanılan (${stats.won})` },
                {
                  id: 'kaybedildi',
                  label:
                    stats.lost > 0 ? `Kaybedilen (${stats.lost})` : 'Kaybedilen',
                },
                {
                  id: 'closed',
                  label:
                    stats.closed > 0
                      ? `Sonuçlanan / İptal (${stats.closed})`
                      : 'Sonuçlanan / İptal',
                },
              ] as { id: FilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filterTab === tab.id
                    ? 'bg-white text-[#0B2239] shadow-xs'
                    : tab.id === 'overdue' && stats.overdue > 0
                    ? 'text-amber-800 hover:text-amber-900 font-semibold'
                    : 'text-[#4E5D6C] hover:text-[#0B2239]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#0066B3]">
                Yönetici Modu: Tam düzenleme ve kalıcı silme yetkisi aktif
              </span>
              {onPurgeAllTenders && (
                <button
                  type="button"
                  disabled={purgeRunning}
                  onClick={() => {
                    setActionError(null);
                    setPurgeConfirmMode((prev) => (prev === 'tenders' ? 'none' : 'tenders'));
                  }}
                  className="min-h-[34px] px-3 inline-flex items-center gap-1.5 border border-red-300 bg-red-50 hover:bg-red-100 text-red-800 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Tüm İhaleleri Sil</span>
                </button>
              )}
              {onPurgeEntireDatabase && (
                <button
                  type="button"
                  disabled={purgeRunning}
                  onClick={() => {
                    setActionError(null);
                    setPurgeConfirmMode((prev) => (prev === 'database' ? 'none' : 'database'));
                  }}
                  className="min-h-[34px] px-3 inline-flex items-center gap-1.5 border border-red-400 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60 transition-colors"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Veritabanını Sıfırla</span>
                </button>
              )}
            </div>
          )}
        </div>

        {isAdmin && purgeConfirmMode !== 'none' && (
          <div
            role="alert"
            className="mt-2 p-4 bg-red-50 border border-red-300 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-2.5 text-xs text-red-950">
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-display text-sm font-bold text-red-950">
                  {purgeConfirmMode === 'database'
                    ? 'Tüm Çalışma Alanı Veritabanını Kalıcı Olarak Sıfırla'
                    : `Kayıtlı Tüm İhaleleri Kalıcı Olarak Sil (${tenders.length} İhale)`}
                </div>
                <p className="leading-relaxed text-red-900">
                  {purgeConfirmMode === 'database'
                    ? 'Bu işlem çalışma alanınızdaki tüm ihaleleri, ihale dokümanlarını, analizleri, fiyat çalışmalarını, ürünleri, ön muhasebe kayıtlarını, teklifleri, projeleri, kurumsal arşivi, geri dönüşüm kutusunu ve işlem günlüklerini geri dönüşsüz biçimde siler. Kullanıcı yetkileri korunur.'
                    : 'Bu işlem şu anda kayıtlı olan tüm ihaleleri, bağlı dokümanları, yapay zeka analizlerini, fiyat çalışmalarını, ihale çöp kutusu kayıtlarını ve silme taleplerini geri dönüşsüz biçimde kalıcı olarak siler.'}
                </p>
                {purgeRunning && purgeProgress && (
                  <p className="font-semibold text-red-800 flex items-center gap-1.5 pt-0.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{purgeProgress}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={purgeRunning}
                onClick={handleExecuteBulkPurge}
                className="min-h-[40px] px-4 inline-flex items-center gap-1.5 bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {purgeRunning ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Siliniyor…</span>
                  </>
                ) : (
                  <span>
                    {purgeConfirmMode === 'database'
                      ? 'Evet, Veritabanını Tamamen Boşalt'
                      : 'Evet, Tüm İhaleleri Kalıcı Sil'}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={purgeRunning}
                onClick={() => setPurgeConfirmMode('none')}
                className="min-h-[40px] px-3.5 border border-red-200 bg-white hover:bg-red-100/50 text-red-950 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
              >
                Vazgeç
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Yönetici Onayı Bekleyen Silme Talepleri Şeridi */}
      {pendingDeleteRequestsCount > 0 && onOpenDeleteRequests && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-950">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Yönetici onayı bekleyen{' '}
              <strong className="font-mono tabular-nums">{pendingDeleteRequestsCount}</strong>{' '}
              adet silme talebi bulunuyor.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenDeleteRequests}
            className="min-h-[36px] px-3 bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            Talepleri İncele
          </button>
        </div>
      )}

      {/* Süresi Geçen İhale Hatırlatıcı Şeridi */}
      {stats.overdue > 0 && filterTab !== 'overdue' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              İhale tarihi geçmiş ancak sonucu girilmemiş{' '}
              <strong className="font-mono tabular-nums">{stats.overdue}</strong> adet kayıt bulunuyor.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFilterTab('overdue')}
            className="min-h-[36px] px-3 bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            Süresi Geçenleri Göster
          </button>
        </div>
      )}

      {/* Kaybedilen İhaleler Analiz Şeridi */}
      {filterTab === 'kaybedildi' && lostTenders.length > 0 && (
        <div className="bg-orange-50/70 border border-orange-200 rounded-xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-orange-950 font-semibold">
            <TrendingDown className="w-4 h-4 text-orange-700 shrink-0" />
            <span>
              Kaybedilen İhale Arşivi ·{' '}
              <span className="font-mono tabular-nums">{lostTenders.length}</span> dosya
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-orange-900">
            <span>
              Kazanan firma bilgisi girilen:{' '}
              <strong className="font-mono tabular-nums">
                {lostTenders.filter((t) => Boolean(t.winnerCompany?.trim())).length}
              </strong>
            </span>
            {topLossReason && (
              <span>
                En sık neden: <strong>{topLossReason.label}</strong> ({topLossReason.count})
              </span>
            )}
          </div>
        </div>
      )}

      {/* Veri Tablosu ve Mobil Kartlar */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-[#DCE3EC] rounded-xl p-10 text-center space-y-3">
          <p className="text-sm font-medium text-[#0B2239]">
            Arama kriterlerinize uygun ihale kaydı bulunamadı.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setFilterTab('all');
            }}
            className="min-h-[44px] px-4 py-2 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-semibold text-[#0B2239] rounded-lg cursor-pointer"
          >
            Filtreleri Temizle
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
          {/* Masaüstü Tablo */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE3EC] bg-[#0B2239] text-xs font-semibold text-slate-200">
                  <th className="py-3 px-4">Takip No / İKN</th>
                  <th className="py-3 px-4">İhale Konusu &amp; Kurum</th>
                  <th className="py-3 px-4">İhale Tarihi</th>
                  <th className="py-3 px-4">Durum / Müdahale</th>
                  <th className="py-3 px-4 text-right">Tutar</th>
                  <th className="py-3 px-4 text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC] text-sm">
                {filtered.map((t) => {
                  const doneCount = CHECKLIST_ITEMS.filter((i) => t.checklist?.[i.key]).length;
                  const diff = getDaysDifference(t.tenderDate);
                  const overdue = isTenderOverdue(t, todayStr);
                  const isLost = t.status === 'kaybedildi';
                  const isCancelled = t.status === 'iptal';
                  const canEditRow = Boolean(isAdmin || (canEditTender && !isCancelled));
                  const canDeleteRow = Boolean(
                    isAdmin || (canDeleteTender && isOwnRecord(t, currentUid))
                  );
                  const pendingReq = deleteRequests.find(
                    (r) =>
                      r.entityType === 'tender' &&
                      r.entityId === t.id &&
                      r.status === 'pending'
                  );
                  const isBusy = busyTenderId === t.id;
                  const isConfirmingDelete = confirmDeleteId === t.id;

                  return (
                    <tr
                      key={t.id}
                      onClick={() => onSelectTender(t)}
                      className="hover:bg-[#F3F6FA]/70 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-semibold text-xs text-[#0066B3] tabular-nums">
                          {t.trackingCode}
                        </div>
                        <div className="font-mono text-xs text-[#4E5D6C] tabular-nums mt-0.5">
                          {t.ikn || '—'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-md">
                        <div className="flex items-center gap-1.5">
                          {isCancelled && (
                            <Lock
                              className="w-3.5 h-3.5 text-red-700 shrink-0"
                              aria-label="İptal edildi"
                            />
                          )}
                          <span className="font-semibold text-[#0B2239] truncate">{t.title}</span>
                        </div>
                        <div className="text-xs text-[#4E5D6C] truncate mt-0.5">
                          {t.authority} · {PROCUREMENT_LABELS[t.procurementType]}
                        </div>
                        <div className="text-[11px] text-[#4E5D6C] truncate mt-0.5">
                          Kayıt: {t.createdByName || t.createdByEmail || 'Sistem'} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatTurkishTimestamp(t.createdAt)}
                          </span>
                        </div>
                        {isLost && (t.winnerCompany || t.lossReason) && (
                          <div className="text-xs text-orange-800 truncate mt-1">
                            {t.winnerCompany ? `Kazanan: ${t.winnerCompany}` : ''}
                            {t.winnerCompany && t.winningPrice && t.winningPrice > 0
                              ? ` (${formatCurrency(t.winningPrice, t.winningCurrency || t.currency)})`
                              : ''}
                            {t.lossReason
                              ? ` · ${
                                  TENDER_LOSS_REASON_LABELS[t.lossReason as TenderLossReason] ||
                                  t.lossReason
                                }`
                              : ''}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-[#0B2239] tabular-nums">
                          {formatTurkishDate(t.tenderDate)} · {t.tenderTime}
                        </div>
                        <div
                          className={`text-xs mt-0.5 ${
                            overdue
                              ? 'text-amber-800 font-semibold'
                              : diff === 0
                              ? 'text-red-700 font-semibold'
                              : diff > 0 && diff <= 3
                              ? 'text-amber-700 font-medium'
                              : 'text-[#4E5D6C]'
                          }`}
                        >
                          {overdue
                            ? `${getRelativeDayLabel(t.tenderDate)} · Sonuç Girilmedi`
                            : getRelativeDayLabel(t.tenderDate)}
                        </div>
                      </td>

                      <td
                        className="py-3.5 px-4 align-top whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canEditRow && onQuickStatusChange ? (
                          <select
                            value={t.status}
                            disabled={isBusy}
                            onChange={(e) =>
                              handleStatusIntervention(t, e.target.value as TenderStatus)
                            }
                            aria-label={`${t.trackingCode} durumunu değiştir`}
                            className={`min-h-[32px] px-2 py-1 bg-[#F3F6FA] border border-[#DCE3EC] rounded-md text-xs font-semibold cursor-pointer focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3] disabled:opacity-60 ${getStatusClass(
                              t.status
                            )}`}
                          >
                            {STATUS_KEYS.map((s) => (
                              <option key={s} value={s} className="text-[#0B2239]">
                                {STATUS_LABELS[s]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className={`text-xs font-semibold ${getStatusClass(t.status)}`}>
                            {STATUS_LABELS[t.status]}
                          </div>
                        )}
                        <div className="text-xs font-mono text-[#4E5D6C] tabular-nums mt-1">
                          {doneCount}/{CHECKLIST_ITEMS.length} hazır
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap font-mono text-xs font-semibold text-[#0B2239] tabular-nums">
                        {formatCurrency(t.estimatedAmount, t.currency)}
                      </td>

                      <td
                        className="py-3.5 px-4 align-top text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteConfirm(t, false)}
                              className="min-h-[36px] px-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-60"
                            >
                              {isBusy ? 'Siliniyor…' : isAdmin ? 'Çöpe Taşı' : 'Evet, Sil'}
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteConfirm(t, true)}
                                title="Geri dönüşüm kutusuna atmadan doğrudan kalıcı olarak sil"
                                className="min-h-[36px] px-2.5 bg-red-900 hover:bg-red-950 text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-60"
                              >
                                {isBusy ? '…' : 'Kalıcı Sil'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[36px] px-2.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-medium text-[#0B2239] rounded-md cursor-pointer"
                            >
                              Vazgeç
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {canEditRow && onEditTender && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onEditTender(t)}
                                title="İhaleyi Düzenle"
                                className="min-h-[36px] px-2.5 inline-flex items-center gap-1 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-medium text-[#0B2239] rounded-md cursor-pointer disabled:opacity-60"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#0066B3]" />
                                <span>Düzenle</span>
                              </button>
                            )}
                            {canEditRow && onOpenOutcomeModal && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => onOpenOutcomeModal(t)}
                                title="İhale Sonucunu Kaydet / Güncelle"
                                className={`min-h-[36px] px-2.5 inline-flex items-center gap-1 border text-xs font-medium rounded-md cursor-pointer disabled:opacity-60 ${
                                  overdue
                                    ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                                    : 'border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239]'
                                }`}
                              >
                                <Flag className="w-3.5 h-3.5 text-[#0066B3]" />
                                <span>{overdue ? 'Sonuç Gir' : 'Sonuç'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenTenderDay(t.id)}
                              title="İhale Günü Modu"
                              className="min-h-[36px] px-2.5 inline-flex items-center gap-1 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs font-medium text-[#0B2239] rounded-md cursor-pointer"
                            >
                              <Zap className="w-3.5 h-3.5 text-[#0066B3]" />
                              <span>İhale Günü</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadTenderICS(t, companyProfile?.companyName)}
                              title="Takvime Aktar (.ics)"
                              aria-label="Takvime Aktar"
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#4E5D6C] rounded-md cursor-pointer"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                            </button>
                            <a
                              href={`?detail=tender&id=${encodeURIComponent(t.id)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Yeni Sekmede Aç"
                              aria-label="İhaleyi Yeni Sekmede Aç"
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#4E5D6C] rounded-md"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                            {canDeleteRow && onDeleteTender ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(t.id)}
                                title="İhaleyi Sil (Geri Dönüşüm Kutusuna Taşı)"
                                aria-label={`${t.trackingCode} İhalesini Sil`}
                                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-[#DCE3EC] hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-[#4E5D6C] rounded-md cursor-pointer disabled:opacity-60 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : pendingReq ? (
                              <span className="text-[11px] font-semibold text-amber-800 px-2">
                                Onay Bekliyor
                              </span>
                            ) : (
                              onRequestDelete && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRequestDelete({
                                      entityType: 'tender',
                                      entityId: t.id,
                                      entityTitle: t.title,
                                      entitySubtitle: `${t.trackingCode} · ${t.authority}`,
                                      parentTenderId: t.id,
                                      parentTenderCode: t.trackingCode,
                                    })
                                  }
                                  title="Yönetici Silme Onayı İste"
                                  className="min-h-[36px] px-2.5 inline-flex items-center gap-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-md cursor-pointer"
                                >
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                  <span>Silme Onayı</span>
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobil Kart Görünümü */}
          <div className="lg:hidden divide-y divide-[#DCE3EC]">
            {filtered.map((t) => {
              const diff = getDaysDifference(t.tenderDate);
              const overdue = isTenderOverdue(t, todayStr);
              const isLost = t.status === 'kaybedildi';
              const isCancelled = t.status === 'iptal';
              const canEditRow = Boolean(isAdmin || (canEditTender && !isCancelled));
              const canDeleteRow = Boolean(
                isAdmin || (canDeleteTender && isOwnRecord(t, currentUid))
              );
              const pendingReq = deleteRequests.find(
                (r) =>
                  r.entityType === 'tender' &&
                  r.entityId === t.id &&
                  r.status === 'pending'
              );
              const isBusy = busyTenderId === t.id;
              const isConfirmingDelete = confirmDeleteId === t.id;

              return (
                <div
                  key={t.id}
                  onClick={() => onSelectTender(t)}
                  className="w-full p-4 space-y-3 text-left hover:bg-[#F3F6FA]/70 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span className="font-mono font-semibold text-[#0066B3] tabular-nums">
                        {t.trackingCode}
                      </span>
                      <span className="text-[#DCE3EC]">·</span>
                      <span className={`font-semibold ${getStatusClass(t.status)}`}>
                        {STATUS_LABELS[t.status]}
                      </span>
                      <span className="text-[#DCE3EC]">·</span>
                      <span
                        className={
                          overdue
                            ? 'text-amber-800 font-semibold'
                            : diff === 0
                            ? 'text-red-700 font-semibold'
                            : 'text-[#4E5D6C]'
                        }
                      >
                        {overdue
                          ? `${getRelativeDayLabel(t.tenderDate)} · Sonuç Girilmedi`
                          : getRelativeDayLabel(t.tenderDate)}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-[#0B2239]">{t.title}</div>
                    <div className="text-xs text-[#4E5D6C] truncate">{t.authority}</div>
                    {isLost && t.winnerCompany && (
                      <div className="text-xs text-orange-800 truncate">
                        Kazanan: {t.winnerCompany}
                        {t.winningPrice && t.winningPrice > 0
                          ? ` (${formatCurrency(t.winningPrice, t.winningCurrency || t.currency)})`
                          : ''}
                      </div>
                    )}
                    <div className="text-xs font-mono text-[#4E5D6C] tabular-nums">
                      {formatTurkishDate(t.tenderDate)} · {t.tenderTime} ·{' '}
                      {formatCurrency(t.estimatedAmount, t.currency)}
                    </div>
                    <div className="text-[11px] text-[#4E5D6C] truncate">
                      Kayıt: {t.createdByName || t.createdByEmail || 'Sistem'} ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatTurkishTimestamp(t.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Mobil Müdahale & İşlem Şeridi */}
                  <div
                    className="flex flex-wrap items-center gap-1.5 pt-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteConfirm(t, false)}
                          className="min-h-[36px] px-3 bg-red-600 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
                        >
                          {isBusy ? 'Siliniyor…' : isAdmin ? 'Çöpe Taşı' : 'Evet, Sil'}
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteConfirm(t, true)}
                            className="min-h-[36px] px-3 bg-red-900 text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
                          >
                            {isBusy ? '…' : 'Kalıcı Sil'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] px-3 border border-[#DCE3EC] bg-white text-xs font-medium text-[#0B2239] rounded-lg cursor-pointer"
                        >
                          Vazgeç
                        </button>
                      </>
                    ) : (
                      <>
                        {canEditRow && onEditTender && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onEditTender(t)}
                            className="min-h-[36px] px-2.5 inline-flex items-center gap-1 bg-white border border-[#DCE3EC] text-xs font-medium text-[#0B2239] rounded-lg cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#0066B3]" />
                            <span>Düzenle</span>
                          </button>
                        )}
                        {canEditRow && onOpenOutcomeModal && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onOpenOutcomeModal(t)}
                            className={`min-h-[36px] px-2.5 inline-flex items-center gap-1 border text-xs font-semibold rounded-lg cursor-pointer ${
                              overdue
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-white border-[#DCE3EC] text-[#0B2239]'
                            }`}
                          >
                            <Flag className="w-3.5 h-3.5 text-[#0066B3]" />
                            <span>{overdue ? 'Sonuç Gir' : 'Sonuç'}</span>
                          </button>
                        )}
                        {canEditRow && onQuickStatusChange && (
                          <select
                            value={t.status}
                            disabled={isBusy}
                            onChange={(e) =>
                              handleStatusIntervention(t, e.target.value as TenderStatus)
                            }
                            aria-label={`${t.trackingCode} durumunu değiştir`}
                            className="min-h-[36px] px-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-xs font-semibold text-[#0B2239]"
                          >
                            {STATUS_KEYS.map((s) => (
                              <option key={s} value={s}>
                                {STATUS_LABELS[s]}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenTenderDay(t.id)}
                          className="min-h-[36px] px-2.5 inline-flex items-center gap-1 bg-white border border-[#DCE3EC] text-xs font-medium text-[#0B2239] rounded-lg cursor-pointer"
                        >
                          <Zap className="w-3.5 h-3.5 text-[#0066B3]" />
                          <span>İhale Günü</span>
                        </button>
                        {canDeleteRow && onDeleteTender ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(t.id)}
                            className="min-h-[36px] px-2.5 inline-flex items-center gap-1 bg-white border border-red-200 text-red-700 text-xs font-semibold rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Sil</span>
                          </button>
                        ) : pendingReq ? (
                          <span className="text-[11px] font-semibold text-amber-800 px-2">
                            Onay Bekliyor
                          </span>
                        ) : (
                          onRequestDelete && (
                            <button
                              type="button"
                              onClick={() =>
                                onRequestDelete({
                                  entityType: 'tender',
                                  entityId: t.id,
                                  entityTitle: t.title,
                                  entitySubtitle: `${t.trackingCode} · ${t.authority}`,
                                  parentTenderId: t.id,
                                  parentTenderCode: t.trackingCode,
                                })
                              }
                              className="min-h-[36px] px-2.5 inline-flex items-center gap-1 bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold rounded-lg cursor-pointer"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>Silme Onayı</span>
                            </button>
                          )
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
