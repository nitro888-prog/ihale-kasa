import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  LayoutGrid,
  List,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import {
  USER_ROLE_DESCRIPTIONS,
  USER_ROLE_LABELS,
  USER_STATUS_LABELS,
  UserRole,
  WorkspaceMemberSummary,
} from '../types/tender';
import { trIncludes } from '../lib/turkishSearch';

interface TeamDirectoryViewProps {
  members: WorkspaceMemberSummary[];
  currentUid: string;
  isAdmin: boolean;
  onOpenUsersAdmin?: () => void;
}

type TeamViewMode = 'cards' | 'list';
const TEAM_VIEW_MODE_KEY = 'tiniatech_team_directory_view_mode';

function loadInitialTeamViewMode(): TeamViewMode {
  try {
    const saved = localStorage.getItem(TEAM_VIEW_MODE_KEY);
    return saved === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export const TeamDirectoryView: React.FC<TeamDirectoryViewProps> = ({
  members,
  currentUid,
  isAdmin,
  onOpenUsersAdmin,
}) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [viewMode, setViewMode] = useState<TeamViewMode>(() => loadInitialTeamViewMode());

  const handleChangeViewMode = (mode: TeamViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(TEAM_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === 'active'),
    [members]
  );

  const roleCounts = useMemo(() => {
    const counts: Record<UserRole, number> = {
      admin: 0,
      onay_yetkilisi: 0,
      ihale_sorumlusu: 0,
      goruntuleyici: 0,
    };
    for (const m of activeMembers) {
      counts[m.role] = (counts[m.role] || 0) + 1;
    }
    return counts;
  }, [activeMembers]);

  const filtered = useMemo(() => {
    const q = search.trim();
    return members.filter((m) => {
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (!q) return true;
      return (
        trIncludes(m.displayName, q) ||
        trIncludes(m.department || '', q) ||
        trIncludes(USER_ROLE_LABELS[m.role] || '', q)
      );
    });
  }, [members, search, roleFilter]);

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#DCE3EC] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0066B3]/10 border border-[#0066B3]/20 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-[#0066B3]" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#0B2239]">
              Ekip Üyeleri ve Görev Dağılımı
            </h2>
            <p className="text-xs text-[#4E5D6C] mt-0.5">
              Çalışma alanındaki kullanıcılar, görev rolleri ve yetki tanımları. Kişisel e-posta ve iletişim bilgileri gizlilik gereği listelenmez.
            </p>
          </div>
        </div>

        {isAdmin && onOpenUsersAdmin && (
          <button
            type="button"
            onClick={onOpenUsersAdmin}
            className="min-h-[40px] px-4 inline-flex items-center gap-2 bg-[#0B2239] hover:bg-[#143252] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <Shield className="w-4 h-4 text-[#FBBF24]" />
            <span>Yetki &amp; Davet Yönetimi</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </section>

      {/* Rol Özeti */}
      <section className="bg-white border border-[#DCE3EC] rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#DCE3EC]">
        {(['admin', 'onay_yetkilisi', 'ihale_sorumlusu', 'goruntuleyici'] as UserRole[]).map(
          (role, idx) => (
            <div
              key={role}
              className={`p-4 sm:p-5 ${idx % 2 === 1 ? 'border-l border-[#DCE3EC] lg:border-l-0' : ''}`}
            >
              <div className="text-xs text-[#4E5D6C]">{USER_ROLE_LABELS[role]}</div>
              <div className="mt-1 text-2xl font-bold text-[#0B2239] font-mono tabular-nums">
                {roleCounts[role]}
              </div>
              <div className="mt-1 text-[11px] text-[#4E5D6C] line-clamp-2">
                {USER_ROLE_DESCRIPTIONS[role]}
              </div>
            </div>
          )
        )}
      </section>

      {/* Arama ve Rol Filtresi */}
      <div className="bg-white border border-[#DCE3EC] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#868686] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Ad soyad, birim veya görev ara..."
            className="w-full min-h-[42px] pl-10 pr-4 py-2 bg-[#F3F6FA] border border-[#DCE3EC] rounded-lg text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0066B3]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: `Tümü (${members.length})` },
                { id: 'admin', label: 'Yönetici' },
                { id: 'onay_yetkilisi', label: 'Onay Yetkilisi' },
                { id: 'ihale_sorumlusu', label: 'İhale Sorumlusu' },
                { id: 'goruntuleyici', label: 'Görüntüleyici' },
              ] as { id: UserRole | 'all'; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoleFilter(tab.id)}
                className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  roleFilter === tab.id
                    ? 'bg-white text-[#0B2239] shadow-xs'
                    : 'text-[#4E5D6C] hover:text-[#0B2239]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            className="flex items-center gap-1 p-1 bg-[#F3F6FA] rounded-lg shrink-0"
            role="group"
            aria-label="Ekip Görünüm Seçeneği"
          >
            <button
              type="button"
              onClick={() => handleChangeViewMode('cards')}
              aria-pressed={viewMode === 'cards'}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'cards'
                  ? 'bg-white text-[#0B2239] shadow-xs'
                  : 'text-[#4E5D6C] hover:text-[#0B2239]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Kartlar</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'list'
                  ? 'bg-white text-[#0B2239] shadow-xs'
                  : 'text-[#4E5D6C] hover:text-[#0B2239]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Liste</span>
            </button>
          </div>
        </div>
      </div>

      {/* Üye Listesi */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-[#DCE3EC] rounded-xl p-10 text-center text-xs text-[#4E5D6C]">
          Gösterilecek ekip üyesi bulunamadı.
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white border border-[#DCE3EC] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0B2239] text-slate-200 border-b border-[#DCE3EC] font-semibold">
                  <th className="py-3 px-4">Ad Soyad</th>
                  <th className="py-3 px-4">Birim / Departman</th>
                  <th className="py-3 px-4">Yetki Rolü</th>
                  <th className="py-3 px-4">Görev Tanımı</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Durum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE3EC]">
                {filtered.map((m) => {
                  const isSelf = m.uid === currentUid;
                  return (
                    <tr key={m.uid} className="hover:bg-[#F3F6FA]/60">
                      <td className="py-3.5 px-4 font-bold text-[#0B2239] whitespace-nowrap">
                        {m.displayName || 'Kullanıcı'}
                        {isSelf ? ' (Siz)' : ''}
                      </td>
                      <td className="py-3.5 px-4 text-[#4E5D6C]">
                        {m.department || 'Birim belirtilmedi'}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-[#0066B3] whitespace-nowrap">
                        {USER_ROLE_LABELS[m.role]}
                      </td>
                      <td className="py-3.5 px-4 text-[#4E5D6C]">
                        {USER_ROLE_DESCRIPTIONS[m.role]}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            m.status === 'active'
                              ? 'text-[#007A53]'
                              : m.status === 'pending'
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }`}
                        >
                          {m.status === 'active' && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {m.status === 'pending' && <Clock className="w-3.5 h-3.5" />}
                          {m.status === 'suspended' && <Ban className="w-3.5 h-3.5" />}
                          <span>{USER_STATUS_LABELS[m.status]}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((m) => {
            const isSelf = m.uid === currentUid;
            return (
              <div
                key={m.uid}
                className="bg-white border border-[#DCE3EC] rounded-xl p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-sm font-bold text-[#0B2239] truncate">
                        {m.displayName || 'Kullanıcı'}
                        {isSelf ? ' (Siz)' : ''}
                      </h3>
                      <p className="text-xs text-[#4E5D6C] truncate mt-0.5">
                        {m.department || 'Birim belirtilmedi'}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                        m.status === 'active'
                          ? 'text-[#007A53]'
                          : m.status === 'pending'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {m.status === 'active' && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {m.status === 'pending' && <Clock className="w-3.5 h-3.5" />}
                      {m.status === 'suspended' && <Ban className="w-3.5 h-3.5" />}
                      <span>{USER_STATUS_LABELS[m.status]}</span>
                    </span>
                  </div>

                  <div className="pt-2 border-t border-[#DCE3EC]">
                    <div className="text-xs font-bold text-[#0066B3]">
                      {USER_ROLE_LABELS[m.role]}
                    </div>
                    <p className="text-xs text-[#4E5D6C] mt-1 leading-relaxed">
                      {USER_ROLE_DESCRIPTIONS[m.role]}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
