import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Eye,
  FolderOpen,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ActorIdentity,
  COMPANY_VAULT_CATEGORY_LABELS,
  CompanyVaultCategory,
  CompanyVaultDocument,
  DeleteRequest,
  isOwnRecord,
  TENDER_DOC_CATEGORY_LABELS,
  Tender,
  TenderDocCategory,
  TenderDocument,
} from '../types/tender';
import {
  formatBytes,
  formatTurkishDate,
  formatTurkishTimestamp,
  getDaysDifference,
} from '../lib/trackingAndCalendar';
import { trIncludes } from '../lib/turkishSearch';
import {
  deleteCompanyVaultDocument,
  deleteTenderDocument,
  downloadCompanyVaultBlob,
  downloadTenderDocumentBlob,
  subscribeTenderDocuments,
  updateCompanyVaultExpiry,
  uploadCompanyVaultDocument,
  uploadTenderDocument,
} from '../services/firestoreService';
import { PreviewTarget } from './DocumentPreviewModal';
import { DeleteRequestTarget } from './DeleteRequestModal';

interface VaultViewProps {
  uid: string;
  workspaceOwnerId: string;
  actor: ActorIdentity;
  memberIds?: string[];
  tenders: Tender[];
  companyVault: CompanyVaultDocument[];
  canManageVault?: boolean;
  isAdmin?: boolean;
  deleteRequests?: DeleteRequest[];
  onPreview: (target: PreviewTarget) => void;
  onRequestDelete?: (target: DeleteRequestTarget) => void;
}

type VaultTab = 'company' | 'tenders';

export const VaultView: React.FC<VaultViewProps> = ({
  uid,
  workspaceOwnerId,
  actor,
  memberIds,
  tenders,
  companyVault,
  canManageVault = true,
  isAdmin = false,
  deleteRequests = [],
  onPreview,
  onRequestDelete,
}) => {
  const [activeTab, setActiveTab] = useState<VaultTab>('company');

  // Company Vault Upload & Filter State
  const [cvCategory, setCvCategory] = useState<CompanyVaultCategory>('imza_sirkuleri');
  const [cvExpiry, setCvExpiry] = useState('');
  const [cvUploading, setCvUploading] = useState(false);
  const [cvError, setCvError] = useState<string | null>(null);
  const [cvSearch, setCvSearch] = useState('');
  const [cvExpiryFilter, setCvExpiryFilter] = useState<'all' | 'expiring'>('all');
  const [editingExpiryId, setEditingExpiryId] = useState<string | null>(null);
  const [editingExpiryDate, setEditingExpiryDate] = useState('');
  const [savingExpiry, setSavingExpiry] = useState(false);
  const cvInputRef = useRef<HTMLInputElement>(null);

  // Tender Docs Archive State
  const [selectedTenderId, setSelectedTenderId] = useState<string>(tenders[0]?.id || '');
  const [tenderDocs, setTenderDocs] = useState<TenderDocument[]>([]);
  const [tdCategory, setTdCategory] = useState<TenderDocCategory>('idari_sartname');
  const [tdUploading, setTdUploading] = useState(false);
  const [tdError, setTdError] = useState<string | null>(null);
  const tdInputRef = useRef<HTMLInputElement>(null);

  const vaultHealth = useMemo(() => {
    let expiredCount = 0;
    let expiringSoonCount = 0;
    for (const cv of companyVault) {
      if (!cv.expiryDate) continue;
      const diff = getDaysDifference(cv.expiryDate);
      if (diff < 0) expiredCount += 1;
      else if (diff <= 30) expiringSoonCount += 1;
    }
    return {
      total: companyVault.length,
      expiredCount,
      expiringSoonCount,
      criticalCount: expiredCount + expiringSoonCount,
    };
  }, [companyVault]);

  const filteredCompanyVault = useMemo(() => {
    return companyVault
      .filter((cv) => {
        if (cvExpiryFilter === 'expiring') {
          if (!cv.expiryDate) return false;
          const diff = getDaysDifference(cv.expiryDate);
          if (diff > 30) return false;
        }
        if (!cvSearch.trim()) return true;
        return (
          trIncludes(cv.name, cvSearch) ||
          trIncludes(COMPANY_VAULT_CATEGORY_LABELS[cv.category], cvSearch) ||
          trIncludes(cv.createdByName || '', cvSearch)
        );
      })
      .sort((a, b) => {
        const aDiff = a.expiryDate ? getDaysDifference(a.expiryDate) : 999999;
        const bDiff = b.expiryDate ? getDaysDifference(b.expiryDate) : 999999;
        return aDiff - bDiff;
      });
  }, [companyVault, cvSearch, cvExpiryFilter]);

  useEffect(() => {
    if (!selectedTenderId && tenders[0]) {
      setSelectedTenderId(tenders[0].id);
    }
  }, [selectedTenderId, tenders]);

  useEffect(() => {
    if (!selectedTenderId) {
      setTenderDocs([]);
      return;
    }
    const unsub = subscribeTenderDocuments(
      uid,
      workspaceOwnerId,
      selectedTenderId,
      setTenderDocs
    );
    return () => unsub();
  }, [uid, workspaceOwnerId, selectedTenderId]);

  const selectedTender = tenders.find((t) => t.id === selectedTenderId) || null;

  const handleUploadCompanyDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canManageVault) return;
    setCvUploading(true);
    setCvError(null);
    try {
      await uploadCompanyVaultDocument(
        workspaceOwnerId,
        file,
        cvCategory,
        cvExpiry,
        memberIds,
        actor
      );
      setCvExpiry('');
      if (cvInputRef.current) cvInputRef.current.value = '';
    } catch (err) {
      setCvError(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
    } finally {
      setCvUploading(false);
    }
  };

  const handleUploadTenderDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedTenderId || !canManageVault) return;
    setTdUploading(true);
    setTdError(null);
    try {
      await uploadTenderDocument(
        workspaceOwnerId,
        selectedTenderId,
        file,
        tdCategory,
        '',
        memberIds,
        actor
      );
      if (tdInputRef.current) tdInputRef.current.value = '';
    } catch (err) {
      setTdError(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
    } finally {
      setTdUploading(false);
    }
  };

  const handleDeleteCompanyDoc = async (cv: CompanyVaultDocument) => {
    setCvError(null);
    try {
      await deleteCompanyVaultDocument(uid, workspaceOwnerId, cv, {
        actor,
        memberIds,
        isAdmin,
      });
    } catch (err) {
      setCvError(err instanceof Error ? err.message : 'Evrak silinemedi.');
    }
  };

  const handleDeleteTenderDoc = async (d: TenderDocument) => {
    setTdError(null);
    try {
      await deleteTenderDocument(uid, workspaceOwnerId, selectedTenderId, d, {
        actor,
        parentTenderCode: selectedTender?.trackingCode || '',
        memberIds,
        isAdmin,
      });
    } catch (err) {
      setTdError(err instanceof Error ? err.message : 'Doküman silinemedi.');
    }
  };

  const handleSaveInlineExpiry = async (docId: string) => {
    if (!canManageVault || savingExpiry) return;
    setSavingExpiry(true);
    setCvError(null);
    try {
      await updateCompanyVaultExpiry(docId, editingExpiryDate.trim());
      setEditingExpiryId(null);
      setEditingExpiryDate('');
    } catch (err) {
      setCvError(err instanceof Error ? err.message : 'Geçerlilik tarihi güncellenemedi.');
    } finally {
      setSavingExpiry(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Segmented Tabs */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-[#0066B3] shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-bold text-[#0B2239]">
              Güvenli Doküman Kasası
            </h2>
            <p className="text-xs text-[#4E5D6C] mt-0.5">
              Tüm belgeler yalnızca firmanıza özel Firestore kurallarıyla korunur ve SHA-256 ile bütünlük kontrolü yapılır.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('company')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'company'
                ? 'bg-white text-[#0B2239] shadow-xs'
                : 'text-[#4E5D6C] hover:text-[#0B2239]'
            }`}
          >
            Firma Sabit Evrakları ({companyVault.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tenders')}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'tenders'
                ? 'bg-white text-[#0B2239] shadow-xs'
                : 'text-[#4E5D6C] hover:text-[#0B2239]'
            }`}
          >
            İhale Dosyası Dokümanları
          </button>
        </div>
      </div>

      {activeTab === 'company' ? (
        <div className="space-y-4">
          {/* Belge Geçerlilik Özeti & Uyarı Şeridi */}
          {vaultHealth.criticalCount > 0 && (
            <div
              role="alert"
              className={`border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                vaultHealth.expiredCount > 0
                  ? 'bg-red-50 border-red-200'
                  : 'bg-amber-50 border-amber-200'
              }`}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    vaultHealth.expiredCount > 0 ? 'text-red-700' : 'text-amber-700'
                  }`}
                />
                <div className="text-xs space-y-0.5">
                  <div className="font-display text-sm font-bold text-[#0B2239]">
                    Kurumsal Evrak Geçerlilik Uyarısı
                  </div>
                  <p className="text-[#4E5D6C]">
                    <span className="font-semibold text-red-700 tabular-nums">
                      {vaultHealth.expiredCount} süresi dolmuş
                    </span>{' '}
                    ·{' '}
                    <span className="font-semibold text-amber-800 tabular-nums">
                      {vaultHealth.expiringSoonCount} belge 30 gün içinde dolacak
                    </span>
                    . İhale günü komisyon önünde sorun yaşamamak için belgelerinizi yenileyin.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setCvExpiryFilter((prev) => (prev === 'expiring' ? 'all' : 'expiring'))
                }
                className="min-h-[38px] px-3.5 bg-white border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
              >
                {cvExpiryFilter === 'expiring'
                  ? 'Tüm Evrakları Göster'
                  : `Kritik Evrakları Süz (${vaultHealth.criticalCount})`}
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Upload Panel */}
            {canManageVault && (
              <section className="lg:col-span-4 bg-white border border-[#DCE3EC] rounded-xl p-5 space-y-4">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#0B2239]">
                    Yeni Kurumsal Evrak Ekle
                  </h3>
                  <p className="text-xs text-[#4E5D6C] mt-1 leading-relaxed">
                    İmza sirküleri, vergi levhası, oda kaydı ve borcu yoktur yazılarınızı buraya ekleyin; tüm ihalelerin İhale Günü ekranında otomatik hazır bulunsun.
                  </p>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      Belge Türü
                    </label>
                    <select
                      value={cvCategory}
                      onChange={(e) => setCvCategory(e.target.value as CompanyVaultCategory)}
                      className="w-full min-h-[44px] px-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
                    >
                      {(Object.keys(COMPANY_VAULT_CATEGORY_LABELS) as CompanyVaultCategory[]).map(
                        (k) => (
                          <option key={k} value={k}>
                            {COMPANY_VAULT_CATEGORY_LABELS[k]}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#0B2239] mb-1">
                      Geçerlilik Bitiş Tarihi (İsteğe Bağlı)
                    </label>
                    <input
                      type="date"
                      value={cvExpiry}
                      onChange={(e) => setCvExpiry(e.target.value)}
                      className="w-full min-h-[44px] px-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm text-[#0B2239] font-mono tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
                    />
                  </div>

                  <input
                    ref={cvInputRef}
                    type="file"
                    id="cv-upload-input"
                    onChange={handleUploadCompanyDoc}
                    disabled={cvUploading}
                    className="hidden"
                  />
                  <label
                    htmlFor="cv-upload-input"
                    className={`w-full min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-2 bg-[#0066B3] hover:bg-[#00508E] text-white text-sm font-semibold rounded-lg cursor-pointer transition-colors ${
                      cvUploading ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-4 h-4" />
                    <span>{cvUploading ? 'Kasaya Şifreleniyor…' : 'Belge Seç ve Yükle'}</span>
                  </label>

                  {cvError && <p className="text-xs text-red-700 font-medium">{cvError}</p>}
                  <p className="text-[11px] text-[#4E5D6C]">
                    Maksimum dosya boyutu: 10 MB (PDF, PNG, JPG, DOCX, XLSX, TXT)
                  </p>
                </div>
              </section>
            )}

            {/* List Panel */}
            <section
              className={`${
                canManageVault ? 'lg:col-span-8' : 'lg:col-span-12'
              } bg-white border border-[#DCE3EC] rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-4 border-b border-[#DCE3EC] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="font-display text-sm font-bold text-[#0B2239]">
                    Kayıtlı Sabit Firma Evrakları ({filteredCompanyVault.length})
                  </h3>
                  <div className="flex items-center gap-3 text-xs text-[#4E5D6C] tabular-nums">
                    <span>Toplam: {vaultHealth.total}</span>
                    <span aria-hidden="true">·</span>
                    <span className={vaultHealth.expiredCount > 0 ? 'text-red-700 font-semibold' : ''}>
                      Süresi Dolmuş: {vaultHealth.expiredCount}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={vaultHealth.expiringSoonCount > 0 ? 'text-amber-700 font-semibold' : ''}>
                      30 Gün İçinde: {vaultHealth.expiringSoonCount}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#868686] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={cvSearch}
                      onChange={(e) => setCvSearch(e.target.value)}
                      placeholder="Evrak adı, belge türü veya ekleyen ara..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-xs text-[#0B2239] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg shrink-0">
                    <button
                      type="button"
                      onClick={() => setCvExpiryFilter('all')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                        cvExpiryFilter === 'all'
                          ? 'bg-white text-[#0B2239] shadow-xs'
                          : 'text-[#4E5D6C] hover:text-[#0B2239]'
                      }`}
                    >
                      Tümü ({vaultHealth.total})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCvExpiryFilter('expiring')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                        cvExpiryFilter === 'expiring'
                          ? 'bg-white text-[#0B2239] shadow-xs'
                          : 'text-[#4E5D6C] hover:text-[#0B2239]'
                      }`}
                    >
                      Süresi Kritik ({vaultHealth.criticalCount})
                    </button>
                  </div>
                </div>
              </div>

              {filteredCompanyVault.length === 0 ? (
                <div className="p-10 text-center text-xs text-[#4E5D6C]">
                  {companyVault.length === 0
                    ? 'Henüz sabit firma evrakı yüklenmedi. Sol panelden imza sirküleri veya vergi levhanızı ekleyebilirsiniz.'
                    : 'Seçilen filtreye uygun sabit firma evrakı bulunamadı.'}
                </div>
              ) : (
                <div className="divide-y divide-[#DCE3EC]">
                  {filteredCompanyVault.map((cv) => {
                    const diff = cv.expiryDate ? getDaysDifference(cv.expiryDate) : null;
                    const canDeleteOwn = Boolean(isAdmin || (canManageVault && isOwnRecord(cv, uid)));
                    const pendingVaultReq = deleteRequests.find(
                      (r) =>
                        r.entityType === 'company_vault' &&
                        r.entityId === cv.id &&
                        r.status === 'pending'
                    );
                    const isEditingThisExpiry = editingExpiryId === cv.id;
                    return (
                      <div
                        key={cv.id}
                        className="p-4 flex flex-col gap-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#0B2239] truncate">
                              {cv.name}
                            </div>
                            <div className="text-xs text-[#4E5D6C] mt-0.5 flex flex-wrap items-center gap-x-2">
                              <span>{COMPANY_VAULT_CATEGORY_LABELS[cv.category]}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{formatBytes(cv.sizeBytes)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-[#007A53] font-mono text-[11px]">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                {cv.sha256.slice(0, 8)}
                              </span>
                              <span aria-hidden="true">·</span>
                              {cv.expiryDate && diff !== null ? (
                                <span
                                  className={`font-mono tabular-nums font-semibold ${
                                    diff < 0
                                      ? 'text-red-700'
                                      : diff <= 30
                                      ? 'text-amber-700'
                                      : 'text-[#007A53]'
                                  }`}
                                >
                                  Son: {formatTurkishDate(cv.expiryDate)} (
                                  {diff < 0
                                    ? `Süresi Doldu · ${Math.abs(diff)} gün geçti`
                                    : diff === 0
                                    ? 'Bugün Son Gün'
                                    : `${diff} gün kaldı`}
                                  )
                                </span>
                              ) : (
                                <span className="text-[#4E5D6C]">Süresiz</span>
                              )}
                              {Boolean(cv.createdByName || cv.createdAt) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    Ekleyen: {cv.createdByName || 'Kullanıcı'}
                                    {cv.createdAt ? ` · ${formatTurkishTimestamp(cv.createdAt)}` : ''}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {canManageVault && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingThisExpiry) {
                                    setEditingExpiryId(null);
                                    setEditingExpiryDate('');
                                  } else {
                                    setEditingExpiryId(cv.id);
                                    setEditingExpiryDate(cv.expiryDate || '');
                                  }
                                }}
                                className="min-h-[40px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#4E5D6C] hover:text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                                <span>Tarih Güncelle</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                onPreview({
                                  name: cv.name,
                                  mimeType: cv.mimeType,
                                  sizeBytes: cv.sizeBytes,
                                  sha256: cv.sha256,
                                  categoryLabel: COMPANY_VAULT_CATEGORY_LABELS[cv.category],
                                  loadBlob: () => downloadCompanyVaultBlob(uid, workspaceOwnerId, cv),
                                })
                              }
                              className="min-h-[40px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
                            >
                              <Eye className="w-4 h-4" />
                              <span>Aç / İndir</span>
                            </button>
                            {canDeleteOwn ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteCompanyDoc(cv)}
                                aria-label="Evrakı Sil"
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center border border-[#DCE3EC] hover:bg-red-50 hover:text-red-700 text-[#4E5D6C] rounded-lg cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ) : pendingVaultReq ? (
                              <span className="text-[11px] font-medium text-amber-800 px-2 whitespace-nowrap">
                                Onay Bekliyor
                              </span>
                            ) : (
                              onRequestDelete && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRequestDelete({
                                      entityType: 'company_vault',
                                      entityId: cv.id,
                                      entityTitle: cv.name,
                                      entitySubtitle: COMPANY_VAULT_CATEGORY_LABELS[cv.category],
                                    })
                                  }
                                  className="min-h-[40px] px-2.5 inline-flex items-center gap-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                                >
                                  <ShieldAlert className="w-3.5 h-3.5" />
                                  <span>Silme Onayı İste</span>
                                </button>
                              )
                            )}
                          </div>
                        </div>

                        {isEditingThisExpiry && canManageVault && (
                          <div className="pt-2 border-t border-[#DCE3EC] flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-[#0B2239]">
                              Yeni Geçerlilik Tarihi:
                            </span>
                            <input
                              type="date"
                              value={editingExpiryDate}
                              onChange={(e) => setEditingExpiryDate(e.target.value)}
                              className="min-h-[36px] px-2.5 py-1 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-xs text-[#0B2239] font-mono tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveInlineExpiry(cv.id)}
                              disabled={savingExpiry}
                              className="min-h-[36px] px-3 inline-flex items-center gap-1 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-60"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{savingExpiry ? 'Kaydediliyor…' : 'Kaydet'}</span>
                            </button>
                            {editingExpiryDate && (
                              <button
                                type="button"
                                onClick={() => setEditingExpiryDate('')}
                                className="min-h-[36px] px-2.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-xs text-[#4E5D6C] rounded-lg cursor-pointer"
                              >
                                Süresiz Yap
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingExpiryId(null);
                                setEditingExpiryDate('');
                              }}
                              aria-label="İptal"
                              className="min-h-[36px] px-2 inline-flex items-center text-xs text-[#4E5D6C] hover:text-[#0B2239] cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-[#DCE3EC] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <FolderOpen className="w-5 h-5 text-[#0066B3] shrink-0" />
              <select
                value={selectedTenderId}
                onChange={(e) => setSelectedTenderId(e.target.value)}
                disabled={tenders.length === 0}
                className="w-full sm:w-96 min-h-[44px] px-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm font-medium text-[#0B2239] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
              >
                {tenders.length === 0 ? (
                  <option value="">Henüz ihale kaydı yok</option>
                ) : (
                  tenders.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.trackingCode} — {t.title}
                    </option>
                  ))
                )}
              </select>
            </div>

            {selectedTenderId && canManageVault && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={tdCategory}
                  onChange={(e) => setTdCategory(e.target.value as TenderDocCategory)}
                  className="min-h-[44px] px-3 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-xs text-[#0B2239] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
                >
                  {(Object.keys(TENDER_DOC_CATEGORY_LABELS) as TenderDocCategory[]).map(
                    (k) => (
                      <option key={k} value={k}>
                        {TENDER_DOC_CATEGORY_LABELS[k]}
                      </option>
                    )
                  )}
                </select>
                <input
                  ref={tdInputRef}
                  type="file"
                  id="td-vault-upload"
                  onChange={handleUploadTenderDoc}
                  disabled={tdUploading}
                  className="hidden"
                />
                <label
                  htmlFor="td-vault-upload"
                  className={`min-h-[44px] px-4 inline-flex items-center gap-2 bg-[#0066B3] hover:bg-[#00508E] text-white text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                    tdUploading ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  <span>{tdUploading ? 'Yükleniyor…' : 'Bu İhaleye Ekle'}</span>
                </label>
              </div>
            )}
          </div>

          {tdError && (
            <div className="px-5 py-2 bg-red-50 text-xs text-red-700 font-medium">
              {tdError}
            </div>
          )}

          {tenderDocs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#4E5D6C]">
              Seçili ihale dosyasına ait kayıtlı doküman bulunmuyor.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE3EC]">
              {tenderDocs.map((d) => {
                const canDeleteOwnDoc = Boolean(
                  isAdmin || (canManageVault && isOwnRecord(d, uid))
                );
                const pendingDocReq = deleteRequests.find(
                  (r) =>
                    r.entityType === 'tender_document' &&
                    r.entityId === d.id &&
                    r.status === 'pending'
                );
                return (
                  <div
                    key={d.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0B2239] truncate">{d.name}</div>
                      <div className="text-xs text-[#4E5D6C] mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span>{TENDER_DOC_CATEGORY_LABELS[d.category]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatBytes(d.sizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-[#007A53]">
                          SHA-256: {d.sha256.slice(0, 10)}
                        </span>
                        {Boolean(d.createdByName || d.createdAt) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              Ekleyen: {d.createdByName || 'Kullanıcı'}
                              {d.createdAt ? ` · ${formatTurkishTimestamp(d.createdAt)}` : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onPreview({
                            name: d.name,
                            mimeType: d.mimeType,
                            sizeBytes: d.sizeBytes,
                            sha256: d.sha256,
                            categoryLabel: TENDER_DOC_CATEGORY_LABELS[d.category],
                            loadBlob: () =>
                              downloadTenderDocumentBlob(
                                uid,
                                workspaceOwnerId,
                                selectedTenderId,
                                d
                              ),
                          })
                        }
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 border border-[#DCE3EC] hover:bg-[#F3F6FA] text-[#0B2239] text-xs font-semibold rounded-lg cursor-pointer transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                        <span>Aç / İndir</span>
                      </button>
                      {canDeleteOwnDoc ? (
                        <button
                          type="button"
                          onClick={() => handleDeleteTenderDoc(d)}
                          aria-label="Dokümanı Sil"
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center border border-[#DCE3EC] hover:bg-red-50 hover:text-red-700 text-[#4E5D6C] rounded-lg cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : pendingDocReq ? (
                        <span className="text-[11px] font-medium text-amber-800 px-2 whitespace-nowrap">
                          Onay Bekliyor
                        </span>
                      ) : (
                        onRequestDelete && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestDelete({
                                entityType: 'tender_document',
                                entityId: d.id,
                                entityTitle: d.name,
                                entitySubtitle: `${selectedTender?.trackingCode || ''} · ${TENDER_DOC_CATEGORY_LABELS[d.category]}`,
                                parentTenderId: selectedTenderId,
                                parentTenderCode: selectedTender?.trackingCode || '',
                              })
                            }
                            className="min-h-[44px] px-2.5 inline-flex items-center gap-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Silme Onayı İste</span>
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
