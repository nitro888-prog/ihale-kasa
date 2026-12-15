/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { BellRing, Loader2, X, ArrowRight, AlertTriangle } from 'lucide-react';
import {
  auth,
  FIRESTORE_PRICING_URL,
  FIRESTORE_QUOTA_UPGRADE_URL,
  isQuotaExceededError,
  subscribeFirestoreQuotaExceeded,
} from './lib/firebase';
import {
  AccountingAccountInput,
  AccountingChequeInput,
  AccountingCompanyInput,
  AccountingEntryInput,
  AccountingGoalInput,
  AccountingRecurringInput,
  AccountingTransferInput,
  adjustAccountingGoalAmount,
  approveDeleteRequest,
  BidProductInput,
  buildMemberIds,
  BulkPurgeResult,
  createAccountingAccount,
  createAccountingCheque,
  createAccountingCompany,
  createAccountingEntry,
  createAccountingGoal,
  createAccountingRecurring,
  createAccountingTransfer,
  createBidProduct,
  createDeleteRequest,
  createProject,
  createProjectTransaction,
  createSalesQuote,
  createTender,
  deleteAccountingAccount,
  deleteAccountingCheque,
  deleteAccountingCompany,
  deleteAccountingEntry,
  deleteAccountingGoal,
  deleteAccountingRecurring,
  deleteAccountingTransfer,
  deleteBidProduct,
  deleteProject,
  deleteProjectTransaction,
  deleteSalesQuote,
  deleteTender,
  ensureUserAuthorization,
  linkProjectToSalesQuote,
  loadSampleTenderScenario,
  processAccountingRecurringPayment,
  ProjectInput,
  ProjectTransactionInput,
  purgeAllTenders,
  purgeEntireWorkspaceDatabase,
  reassignProjectManagers,
  reconcileAccountingAccount,
  rejectDeleteRequest,
  SalesQuoteInput,
  saveTenderPricingSheet,
  subscribeAccountingAccounts,
  subscribeAccountingCheques,
  subscribeAccountingCompanies,
  subscribeAccountingEntries,
  subscribeAccountingGoals,
  subscribeAccountingRecurring,
  subscribeAccountingTransfers,
  subscribeAllUsers,
  subscribeBidProducts,
  subscribeCompanyProfile,
  subscribeCompanyVault,
  subscribeCurrentUserAuth,
  subscribeDeleteRequests,
  subscribeProjects,
  subscribeProjectTransactions,
  subscribeRecycleBin,
  subscribeSalesQuotes,
  subscribeTenderPricingSheets,
  subscribeTenders,
  subscribeUserInvites,
  subscribeWorkspaceAuditLogs,
  subscribeWorkspaceMembers,
  syncAllWorkspaceMembersDirectory,
  syncWorkspaceMemberIds,
  TenderInput,
  TenderOutcomeInput,
  TenderPricingSheetInput,
  updateAccountingAccount,
  updateAccountingCheque,
  updateAccountingChequeStatus,
  updateAccountingCompany,
  updateAccountingEntry,
  updateAccountingEntryPayment,
  updateAccountingGoal,
  updateAccountingRecurring,
  updateBidProduct,
  updateProject,
  updateProjectTransaction,
  updateProjectTransactionPayment,
  updateSalesQuote,
  updateSalesQuoteStatus,
  updateTender,
  updateTenderOutcome,
  updateTenderStatus,
  updateUserAuthorization,
} from './services/firestoreService';
import {
  getDaysDifference,
  getTodayDateStr,
  isTenderActivelyUpcoming,
  isTenderOverdue,
} from './lib/trackingAndCalendar';
import { trEquals, trLower } from './lib/turkishSearch';
import {
  dispatchBrowserNotification,
  getDueMorningAlerts,
  getNextMorningTriggerDelayMs,
  getNotificationPermission,
  loadNotificationPrefs,
  markNotifiedTenderMorning,
  NotificationPrefs,
  registerNotificationServiceWorker,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
} from './lib/morningNotifications';
import {
  AccountingAccount,
  AccountingCheque,
  AccountingChequeStatus,
  AccountingCompany,
  AccountingEntry,
  AccountingGoal,
  AccountingPaymentMethod,
  AccountingPaymentStatus,
  AccountingRecurring,
  AccountingTransfer,
  ActiveView,
  ActorIdentity,
  AuditLogEntry,
  BidProduct,
  BOOTSTRAP_ADMIN_EMAIL,
  CompanyProfile,
  CompanyVaultDocument,
  DeleteRequest,
  FULL_PERMISSIONS,
  getProjectManagers,
  hasAccountingAccess,
  hasPricingAccess,
  hasProjectsAccess,
  hasQuotesAccess,
  isProjectManager,
  Project,
  ProjectTransaction,
  ProjectTransactionType,
  RecycleBinItem,
  SalesQuote,
  SalesQuoteDocType,
  SalesQuoteStatus,
  Tender,
  TenderPricingSheet,
  TenderStatus,
  UserAuthorization,
  UserInvite,
  UserPermissions,
  WorkspaceMemberSummary,
  ZERO_PERMISSIONS,
} from './types/tender';
import { AuthGate } from './components/AuthGate';
import { PendingAccessGate } from './components/PendingAccessGate';
import { AppShell } from './components/AppShell';
import { HomeView } from './components/HomeView';
import { OverviewView } from './components/OverviewView';
import { CalendarView } from './components/CalendarView';
import { TenderDayView } from './components/TenderDayView';
import { TendersListView } from './components/TendersListView';
import { TenderPricingView } from './components/TenderPricingView';
import { SalesQuotesView } from './components/SalesQuotesView';
import { ProjectsView } from './components/ProjectsView';
import { BidProductsView } from './components/BidProductsView';
import { AccountingView } from './components/AccountingView';
import { VaultView } from './components/VaultView';
import { RecycleBinView } from './components/RecycleBinView';
import { SettingsView } from './components/SettingsView';
import { UserManagementView } from './components/UserManagementView';
import { TeamDirectoryView } from './components/TeamDirectoryView';
import { TenderFormModal } from './components/TenderFormModal';
import { TenderOutcomeModal } from './components/TenderOutcomeModal';
import { AuditLogModal } from './components/AuditLogModal';
import {
  DeleteRequestModal,
  DeleteRequestTarget,
} from './components/DeleteRequestModal';
import { SalesQuoteFormModal } from './components/SalesQuoteFormModal';
import { SalesQuoteDetailModal } from './components/SalesQuoteDetailModal';
import { BidProductFormModal, BidProductPrefill } from './components/BidProductFormModal';
import { AccountingCompanyModal } from './components/AccountingCompanyModal';
import { AccountingEntryModal, AccountingEntryPrefill } from './components/AccountingEntryModal';
import { AccountingEntryDetailModal } from './components/AccountingEntryDetailModal';
import { AccountingQuickPayModal } from './components/AccountingQuickPayModal';
import { AccountingChequeModal, AccountingChequePrefill } from './components/AccountingChequeModal';
import { AccountingChequeDetailModal } from './components/AccountingChequeDetailModal';
import { ProjectFormModal } from './components/ProjectFormModal';
import {
  ProjectTransactionModal,
  ProjectTransactionPrefill,
} from './components/ProjectTransactionModal';
import { ProjectDetailModal } from './components/ProjectDetailModal';
import { TenderDetailDrawer } from './components/TenderDetailDrawer';
import { BidProductDetailModal } from './components/BidProductDetailModal';
import { DocumentPreviewModal, PreviewTarget } from './components/DocumentPreviewModal';
import {
  InvoicePdfImportPayload,
  InvoicePdfImportResult,
} from './components/InvoicePdfImportModal';
import { TiniatechLogo } from './components/TiniatechLogo';

function formatAuthCheckError(err: unknown): { message: string; isQuotaError: boolean } {
  let rawMsg = '';
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      rawMsg = parsed?.error || err.message;
    } catch {
      rawMsg = err.message;
    }
  } else {
    rawMsg = String(err || '');
  }

  if (isQuotaExceededError(err) || isQuotaExceededError(rawMsg)) {
    return {
      isQuotaError: true,
      message:
        'Firestore ücretsiz katman (Spark) günlük okuma/yazma kotası dolduğu için işlem şu anda tamamlanamıyor. Kota ertesi gün (Pasifik saatiyle gece yarısı) otomatik sıfırlanır veya Firebase konsolundan veritabanı durumu kontrol edilebilir.',
    };
  }

  if (
    rawMsg.includes('permission') ||
    rawMsg.includes('PERMISSION_DENIED') ||
    rawMsg.includes('403')
  ) {
    return {
      isQuotaError: false,
      message:
        'Firestore yetki doğrulaması başarısız oldu (403 / Permission Denied). Lütfen yöneticinizden davet kaydınızı yenilemesini veya erişimlerinizi senkronize etmesini isteyin.',
    };
  }

  return {
    isQuotaError: false,
    message: rawMsg
      ? `Yetki durumu kontrol edilirken hata oluştu: ${rawMsg}`
      : 'Yetki durumu yeniden kontrol edilirken hata oluştu.',
  };
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userAuth, setUserAuth] = useState<UserAuthorization | null>(null);
  const [userAuthLoading, setUserAuthLoading] = useState(false);
  const [authSetupError, setAuthSetupError] = useState<string | null>(null);
  const [authQuotaExceeded, setAuthQuotaExceeded] = useState(false);

  const [activeView, setActiveView] = useState<ActiveView>('home');

  const [tenders, setTenders] = useState<Tender[]>([]);
  const [bidProducts, setBidProducts] = useState<BidProduct[]>([]);
  const [pricingSheets, setPricingSheets] = useState<TenderPricingSheet[]>([]);
  const [salesQuotes, setSalesQuotes] = useState<SalesQuote[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectTransactions, setProjectTransactions] = useState<ProjectTransaction[]>([]);
  const [accountingCompanies, setAccountingCompanies] = useState<AccountingCompany[]>([]);
  const [accountingEntries, setAccountingEntries] = useState<AccountingEntry[]>([]);
  const [accountingCheques, setAccountingCheques] = useState<AccountingCheque[]>([]);
  const [accountingAccounts, setAccountingAccounts] = useState<AccountingAccount[]>([]);
  const [accountingTransfers, setAccountingTransfers] = useState<AccountingTransfer[]>([]);
  const [accountingRecurring, setAccountingRecurring] = useState<AccountingRecurring[]>([]);
  const [accountingGoals, setAccountingGoals] = useState<AccountingGoal[]>([]);
  const [companyVault, setCompanyVault] = useState<CompanyVaultDocument[]>([]);
  const [recycleBinItems, setRecycleBinItems] = useState<RecycleBinItem[]>([]);
  const [deleteRequests, setDeleteRequests] = useState<DeleteRequest[]>([]);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [workspaceUsers, setWorkspaceUsers] = useState<UserAuthorization[]>([]);
  const [userInvites, setUserInvites] = useState<UserInvite[]>([]);
  const [workspaceAuditLogs, setWorkspaceAuditLogs] = useState<AuditLogEntry[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMemberSummary[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [quotaExceededMessage, setQuotaExceededMessage] = useState<string | null>(null);

  // Morning Browser Notifications & In-App Alert Banner
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>({
    enabled: true,
    morningTime: '08:00',
  });
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getNotificationPermission());
  const [morningAlerts, setMorningAlerts] = useState<Tender[]>([]);

  // Modals & Drawers
  const [formOpen, setFormOpen] = useState(false);
  const [editingTender, setEditingTender] = useState<Tender | null>(null);
  const [formInitialDate, setFormInitialDate] = useState<string | undefined>(undefined);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<BidProduct | null>(null);
  const [productDefaultTenderId, setProductDefaultTenderId] = useState<string>('');
  const [productPrefill, setProductPrefill] = useState<BidProductPrefill | null>(null);
  const [projectFormOpen, setProjectFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [projectDefaultTenderId, setProjectDefaultTenderId] = useState<string>('');
  const [projectDefaultQuoteId, setProjectDefaultQuoteId] = useState<string>('');
  const [quoteFormOpen, setQuoteFormOpen] = useState(false);
  const [quoteDefaultDocType, setQuoteDefaultDocType] = useState<SalesQuoteDocType>('teklif');
  const [editingQuote, setEditingQuote] = useState<SalesQuote | null>(null);
  const [detailQuoteId, setDetailQuoteId] = useState<string | null>(null);
  const [projectTxModalOpen, setProjectTxModalOpen] = useState(false);
  const [editingProjectTx, setEditingProjectTx] = useState<ProjectTransaction | null>(null);
  const [projectTxPrefill, setProjectTxPrefill] =
    useState<ProjectTransactionPrefill | null>(null);
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [accountingCompanyModalOpen, setAccountingCompanyModalOpen] = useState(false);
  const [editingAccountingCompany, setEditingAccountingCompany] =
    useState<AccountingCompany | null>(null);
  const [accountingCompanyInitialName, setAccountingCompanyInitialName] = useState('');
  const [accountingEntryModalOpen, setAccountingEntryModalOpen] = useState(false);
  const [editingAccountingEntry, setEditingAccountingEntry] =
    useState<AccountingEntry | null>(null);
  const [accountingEntryPrefill, setAccountingEntryPrefill] =
    useState<AccountingEntryPrefill | null>(null);
  const [detailAccountingEntryId, setDetailAccountingEntryId] = useState<string | null>(null);
  const [quickPayEntry, setQuickPayEntry] = useState<AccountingEntry | null>(null);
  const [accountingChequeModalOpen, setAccountingChequeModalOpen] = useState(false);
  const [editingAccountingCheque, setEditingAccountingCheque] =
    useState<AccountingCheque | null>(null);
  const [accountingChequePrefill, setAccountingChequePrefill] =
    useState<AccountingChequePrefill | null>(null);
  const [detailAccountingChequeId, setDetailAccountingChequeId] = useState<string | null>(null);
  const [detailTenderId, setDetailTenderId] = useState<string | null>(null);
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [tenderDayTargetId, setTenderDayTargetId] = useState<string | null>(null);
  const [pricingTargetTenderId, setPricingTargetTenderId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [deleteRequestTarget, setDeleteRequestTarget] =
    useState<DeleteRequestTarget | null>(null);
  const [outcomeModalState, setOutcomeModalState] = useState<{
    open: boolean;
    tender: Tender | null;
    presetStatus?: TenderStatus | null;
  }>({ open: false, tender: null, presetStatus: null });
  const deepLinkAppliedRef = useRef(false);

  // Register notification service worker once on mount
  useEffect(() => {
    registerNotificationServiceWorker();
    return subscribeFirestoreQuotaExceeded(({ message }) => {
      setQuotaExceededMessage(message || 'Firestore günlük ücretsiz kota limiti aşıldı.');
    });
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setUserAuth(null);
        setUserAuthLoading(false);
        setTenders([]);
        setBidProducts([]);
        setPricingSheets([]);
        setSalesQuotes([]);
        setProjects([]);
        setProjectTransactions([]);
        setAccountingCompanies([]);
        setAccountingEntries([]);
        setAccountingCheques([]);
        setAccountingAccounts([]);
        setAccountingTransfers([]);
        setAccountingRecurring([]);
        setAccountingGoals([]);
        setQuickPayEntry(null);
        setCompanyVault([]);
        setRecycleBinItems([]);
        setDeleteRequests([]);
        setCompanyProfile(null);
        setWorkspaceUsers([]);
        setUserInvites([]);
        setWorkspaceAuditLogs([]);
        setWorkspaceMembers([]);
        setMorningAlerts([]);
        setDataLoading(false);
      } else {
        setUserAuthLoading(true);
        setNotificationPrefs(loadNotificationPrefs(firebaseUser.uid));
        setNotificationPermission(getNotificationPermission());
      }
    });
    return () => unsub();
  }, []);

  // Ensure /users/{uid} authorization record & subscribe to live updates
  useEffect(() => {
    if (!authReady || !user) {
      setAuthSetupError(null);
      setAuthQuotaExceeded(false);
      return;
    }
    let active = true;
    let unsubAuthDoc: (() => void) | null = null;
    setUserAuthLoading(true);
    setAuthSetupError(null);
    setAuthQuotaExceeded(false);

    ensureUserAuthorization(user)
      .then((resolved) => {
        if (!active) return;
        setUserAuth(resolved);
        setAuthSetupError(null);
        setAuthQuotaExceeded(false);
        setUserAuthLoading(false);

        unsubAuthDoc = subscribeCurrentUserAuth(user.uid, (docData) => {
          if (!active) return;
          if (docData) {
            setUserAuth(docData);
            setAuthSetupError(null);
            setAuthQuotaExceeded(false);
            setUserAuthLoading(false);
          }
        });
      })
      .catch((err) => {
        if (!active) return;
        const formatted = formatAuthCheckError(err);
        setAuthSetupError(formatted.message);
        setAuthQuotaExceeded(formatted.isQuotaError);
        setUserAuthLoading(false);
      });

    return () => {
      active = false;
      if (unsubAuthDoc) unsubAuthDoc();
    };
  }, [authReady, user?.uid]);

  const workspaceOwnerId = useMemo(() => {
    if (!userAuth || !user) return '';
    return userAuth.workspaceOwnerId || user.uid;
  }, [userAuth, user]);

  const isBootstrapAdmin = useMemo(() => {
    return (user?.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
  }, [user?.email]);

  const isActiveAuthorized = Boolean(userAuth && userAuth.status === 'active');

  const isAdmin = useMemo(() => {
    return Boolean(isActiveAuthorized && (isBootstrapAdmin || userAuth?.role === 'admin'));
  }, [isActiveAuthorized, isBootstrapAdmin, userAuth?.role]);

  const permissions: UserPermissions = useMemo(() => {
    if (!userAuth || userAuth.status !== 'active') return ZERO_PERMISSIONS;
    if (isAdmin) return FULL_PERMISSIONS;
    return userAuth.permissions || ZERO_PERMISSIONS;
  }, [userAuth, isAdmin]);

  const canViewProjects = useMemo(
    () => Boolean(isActiveAuthorized && (isAdmin || hasProjectsAccess(permissions, userAuth?.role))),
    [isActiveAuthorized, isAdmin, permissions, userAuth?.role]
  );

  // Redirect away from admin-only or permission-gated views if role/permissions change
  useEffect(() => {
    if (activeView === 'users' && userAuth && !isAdmin) {
      setActiveView('home');
    }
    if (activeView === 'projects' && userAuth && !canViewProjects) {
      setActiveView('home');
      setDetailProjectId(null);
    }
  }, [activeView, userAuth, isAdmin, canViewProjects]);

  // Workspace data subscriptions (only when status === 'active')
  useEffect(() => {
    if (!authReady || !user || !isActiveAuthorized || !workspaceOwnerId) {
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    let tendersLoaded = false;

    const unsubTenders = subscribeTenders(user.uid, workspaceOwnerId, (items) => {
      setTenders(items);
      tendersLoaded = true;
      setDataLoading(false);
    });
    const unsubBidProducts = subscribeBidProducts(
      user.uid,
      workspaceOwnerId,
      setBidProducts
    );
    const unsubPricingSheets = subscribeTenderPricingSheets(
      user.uid,
      workspaceOwnerId,
      setPricingSheets
    );
    const unsubSalesQuotes = subscribeSalesQuotes(
      user.uid,
      workspaceOwnerId,
      setSalesQuotes
    );
    const unsubAccountingCompanies = subscribeAccountingCompanies(
      user.uid,
      workspaceOwnerId,
      setAccountingCompanies
    );
    const unsubAccountingEntries = subscribeAccountingEntries(
      user.uid,
      workspaceOwnerId,
      setAccountingEntries
    );
    const unsubAccountingCheques = subscribeAccountingCheques(
      user.uid,
      workspaceOwnerId,
      setAccountingCheques
    );
    const unsubAccountingAccounts = subscribeAccountingAccounts(
      user.uid,
      workspaceOwnerId,
      setAccountingAccounts
    );
    const unsubAccountingTransfers = subscribeAccountingTransfers(
      user.uid,
      workspaceOwnerId,
      setAccountingTransfers
    );
    const unsubAccountingRecurring = subscribeAccountingRecurring(
      user.uid,
      workspaceOwnerId,
      setAccountingRecurring
    );
    const unsubAccountingGoals = subscribeAccountingGoals(
      user.uid,
      workspaceOwnerId,
      setAccountingGoals
    );
    const unsubVault = subscribeCompanyVault(
      user.uid,
      workspaceOwnerId,
      setCompanyVault
    );
    const unsubRecycleBin = subscribeRecycleBin(
      user.uid,
      workspaceOwnerId,
      setRecycleBinItems
    );
    const unsubDeleteRequests = subscribeDeleteRequests(
      user.uid,
      workspaceOwnerId,
      setDeleteRequests
    );
    const unsubProfile = subscribeCompanyProfile(workspaceOwnerId, (prof) => {
      setCompanyProfile(prof);
      setProfileLoaded(true);
    });
    const unsubAuditLogs = subscribeWorkspaceAuditLogs(
      user.uid,
      workspaceOwnerId,
      setWorkspaceAuditLogs
    );
    const unsubWorkspaceMembers = subscribeWorkspaceMembers(
      user.uid,
      workspaceOwnerId,
      setWorkspaceMembers
    );

    let unsubUsers = () => {};
    let unsubInvites = () => {};
    if (isAdmin) {
      unsubUsers = subscribeAllUsers(user.uid, isBootstrapAdmin, setWorkspaceUsers);
      unsubInvites = subscribeUserInvites(user.uid, isBootstrapAdmin, setUserInvites);
    } else {
      setWorkspaceUsers([]);
      setUserInvites([]);
    }

    const safetyTimer = setTimeout(() => {
      if (!tendersLoaded) setDataLoading(false);
    }, 3000);

    return () => {
      clearTimeout(safetyTimer);
      unsubTenders();
      unsubBidProducts();
      unsubPricingSheets();
      unsubSalesQuotes();
      unsubAccountingCompanies();
      unsubAccountingEntries();
      unsubAccountingCheques();
      unsubAccountingAccounts();
      unsubAccountingTransfers();
      unsubAccountingRecurring();
      unsubAccountingGoals();
      unsubVault();
      unsubRecycleBin();
      unsubDeleteRequests();
      unsubProfile();
      unsubAuditLogs();
      unsubWorkspaceMembers();
      unsubUsers();
      unsubInvites();
    };
  }, [
    authReady,
    user?.uid,
    isActiveAuthorized,
    workspaceOwnerId,
    isAdmin,
    isBootstrapAdmin,
  ]);

  // Admin-gated Project Management subscriptions
  useEffect(() => {
    if (!authReady || !user || !isActiveAuthorized || !workspaceOwnerId || !canViewProjects) {
      setProjects([]);
      setProjectTransactions([]);
      return;
    }

    const unsubProjects = subscribeProjects(user.uid, workspaceOwnerId, setProjects);
    const unsubProjectTxs = subscribeProjectTransactions(
      user.uid,
      workspaceOwnerId,
      setProjectTransactions
    );

    return () => {
      unsubProjects();
      unsubProjectTxs();
    };
  }, [authReady, user?.uid, isActiveAuthorized, workspaceOwnerId, canViewProjects]);

  // Active member UIDs for new workspace records & sync
  const activeMemberIds = useMemo(() => {
    const adminList = workspaceUsers
      .filter(
        (u) =>
          u.status === 'active' &&
          (u.workspaceOwnerId === workspaceOwnerId || u.uid === workspaceOwnerId)
      )
      .map((u) => u.uid);
    return buildMemberIds(workspaceOwnerId, [
      ...(companyProfile?.memberIds || []),
      ...adminList,
    ]);
  }, [workspaceOwnerId, workspaceUsers, companyProfile?.memberIds]);

  const handleSyncWorkspace = useCallback(async (): Promise<number> => {
    if (!workspaceOwnerId || !isAdmin) return 0;
    const activeUids = workspaceUsers
      .filter(
        (u) =>
          u.status === 'active' &&
          (u.workspaceOwnerId === workspaceOwnerId || u.uid === workspaceOwnerId)
      )
      .map((u) => u.uid);
    const updatedCount = await syncWorkspaceMemberIds(workspaceOwnerId, activeUids);
    const dirUpdated = await syncAllWorkspaceMembersDirectory(
      workspaceOwnerId,
      workspaceUsers,
      activeMemberIds,
      workspaceMembers
    );
    return updatedCount + dirUpdated;
  }, [workspaceOwnerId, isAdmin, workspaceUsers, activeMemberIds, workspaceMembers]);

  // Support opening Tender, Product or Accounting detail directly in a new tab/window via ?detail=tender|product|accounting&id=...
  useEffect(() => {
    if (!isActiveAuthorized || dataLoading || deepLinkAppliedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const detailType = params.get('detail');
    const targetId = params.get('id');
    if (!detailType || !targetId) {
      deepLinkAppliedRef.current = true;
      return;
    }
    if (detailType === 'tender' && tenders.some((t) => t.id === targetId)) {
      deepLinkAppliedRef.current = true;
      setActiveView('tenders');
      setDetailTenderId(targetId);
    } else if (detailType === 'product' && bidProducts.some((p) => p.id === targetId)) {
      deepLinkAppliedRef.current = true;
      setActiveView('products');
      setDetailProductId(targetId);
    } else if (
      detailType === 'accounting' &&
      accountingEntries.some((e) => e.id === targetId)
    ) {
      deepLinkAppliedRef.current = true;
      setActiveView('accounting');
      setDetailAccountingEntryId(targetId);
    } else if (
      detailType === 'cheque' &&
      accountingCheques.some((ch) => ch.id === targetId)
    ) {
      deepLinkAppliedRef.current = true;
      setActiveView('accounting');
      setDetailAccountingChequeId(targetId);
    } else if (
      detailType === 'project' &&
      canViewProjects &&
      projects.some((p) => p.id === targetId)
    ) {
      deepLinkAppliedRef.current = true;
      setActiveView('projects');
      setDetailProjectId(targetId);
    } else if (
      detailType === 'quote' &&
      salesQuotes.some((q) => q.id === targetId)
    ) {
      deepLinkAppliedRef.current = true;
      setActiveView('quotes');
      setDetailQuoteId(targetId);
    }
  }, [
    isActiveAuthorized,
    dataLoading,
    canViewProjects,
    tenders,
    bidProducts,
    salesQuotes,
    projects,
    accountingEntries,
    accountingCheques,
  ]);

  const checkAndTriggerMorningAlerts = useCallback(() => {
    if (!user || !isActiveAuthorized || tenders.length === 0) return;
    const due = getDueMorningAlerts(user.uid, tenders, notificationPrefs);
    if (due.length === 0) return;

    for (const tender of due) {
      markNotifiedTenderMorning(user.uid, tender.id, tender.tenderDate);
      dispatchBrowserNotification(tender, (tenderId) => {
        setTenderDayTargetId(tenderId);
        setActiveView('tender-day');
      });
    }

    setMorningAlerts((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const merged = [...prev];
      for (const d of due) {
        if (!existingIds.has(d.id)) merged.push(d);
      }
      return merged;
    });
  }, [user, isActiveAuthorized, tenders, notificationPrefs]);

  useEffect(() => {
    if (!user || !isActiveAuthorized || dataLoading || !notificationPrefs.enabled) return;

    checkAndTriggerMorningAlerts();

    const delayMs = getNextMorningTriggerDelayMs(user.uid, tenders, notificationPrefs);
    const timer =
      delayMs !== null
        ? setTimeout(() => {
            checkAndTriggerMorningAlerts();
          }, delayMs)
        : null;

    const interval = setInterval(() => {
      checkAndTriggerMorningAlerts();
    }, 60000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndTriggerMorningAlerts();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    user,
    isActiveAuthorized,
    dataLoading,
    tenders,
    notificationPrefs,
    checkAndTriggerMorningAlerts,
  ]);

  if (!authReady || (user && userAuthLoading && !userAuth)) {
    return (
      <div className="min-h-screen bg-[#F3F6FA] flex flex-col items-center justify-center gap-5 p-6">
        <TiniatechLogo variant="plaque" subtitle="Kurumsal Erişim" />
        <div className="flex items-center gap-3 text-[#4E5D6C] text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#0066B3]" />
          <span>Oturum ve yetkiler doğrulanıyor…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (!userAuth || userAuth.status !== 'active') {
    const fallbackAuth: UserAuthorization = userAuth || {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      department: '',
      role: 'goruntuleyici',
      status: 'pending',
      workspaceOwnerId: '',
      inviteId: '',
      permissions: { ...ZERO_PERMISSIONS },
      approvedBy: '',
    };

    return (
      <PendingAccessGate
        userAuth={fallbackAuth}
        setupError={authSetupError}
        isQuotaError={authQuotaExceeded}
        onRetryCheck={async () => {
          setAuthSetupError(null);
          setAuthQuotaExceeded(false);
          try {
            const refreshed = await ensureUserAuthorization(user);
            setUserAuth(refreshed);
          } catch (err) {
            const formatted = formatAuthCheckError(err);
            setAuthSetupError(formatted.message);
            setAuthQuotaExceeded(formatted.isQuotaError);
          }
        }}
        onSignOut={() => signOut(auth)}
      />
    );
  }

  const actor: ActorIdentity = {
    uid: user.uid,
    email: (user.email || userAuth.email || '').toLowerCase(),
    displayName: userAuth.displayName || user.displayName || user.email || 'Kullanıcı',
  };

  const todayStr = getTodayDateStr();
  const todayTendersCount = tenders.filter(
    (t) =>
      t.tenderDate === todayStr &&
      t.status !== 'iptal' &&
      t.status !== 'kazanildi' &&
      t.status !== 'kaybedildi' &&
      t.status !== 'sonuclandi'
  ).length;
  const activeTendersCount = tenders.filter((t) =>
    isTenderActivelyUpcoming(t, todayStr)
  ).length;
  const overdueTendersCount = tenders.filter((t) =>
    isTenderOverdue(t, todayStr)
  ).length;
  const expiringVaultCount = companyVault.filter(
    (doc) => Boolean(doc.expiryDate) && getDaysDifference(doc.expiryDate) <= 30
  ).length;
  const activeTeamCount = workspaceMembers.filter((m) => m.status === 'active').length;
  const pendingUsersCount = workspaceUsers.filter((u) => u.status === 'pending').length;
  const pendingDeleteRequestsCount = deleteRequests.filter(
    (r) => r.status === 'pending'
  ).length;

  const canManageAccounting = isAdmin || hasAccountingAccess(permissions, userAuth.role);
  const canManageQuotes = isAdmin || hasQuotesAccess(permissions, userAuth.role);
  const canManagePricing = isAdmin || hasPricingAccess(permissions, userAuth.role);

  const selectedDetailTender =
    tenders.find((t) => t.id === detailTenderId) || null;
  const selectedDetailProduct =
    bidProducts.find((p) => p.id === detailProductId) || null;
  const selectedDetailQuote =
    salesQuotes.find((q) => q.id === detailQuoteId) || null;
  const selectedDetailProject =
    canViewProjects ? projects.find((p) => p.id === detailProjectId) || null : null;
  const selectedDetailAccountingEntry =
    accountingEntries.find((e) => e.id === detailAccountingEntryId) || null;
  const selectedDetailAccountingCheque =
    accountingCheques.find((ch) => ch.id === detailAccountingChequeId) || null;

  const clearDetailUrlParamIfMatching = (
    type: 'tender' | 'product' | 'accounting' | 'cheque' | 'project' | 'quote'
  ) => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('detail') === type) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  };

  const handleOpenNewTender = (initialDate?: string) => {
    if (!isAdmin && !permissions.canCreateTender) return;
    setEditingTender(null);
    setFormInitialDate(initialDate);
    setFormOpen(true);
  };

  const handleOpenEditTender = (tender: Tender) => {
    if (!isAdmin && !permissions.canEditTender) return;
    setEditingTender(tender);
    setFormInitialDate(undefined);
    setFormOpen(true);
  };

  const handleSaveTender = async (data: TenderInput) => {
    if (editingTender) {
      if (!isAdmin && !permissions.canEditTender) return;
      await updateTender(editingTender.id, data, {
        currentUid: user.uid,
        workspaceOwnerId,
        canSyncProducts: isAdmin || permissions.canManageProducts,
        actor,
        previousTender: editingTender,
        memberIds: activeMemberIds,
      });
    } else {
      if (!isAdmin && !permissions.canCreateTender) return;
      const createdId = await createTender(
        workspaceOwnerId,
        data,
        activeMemberIds,
        actor,
        {
          userWorkspaceOwnerId: userAuth?.workspaceOwnerId,
          userRole: userAuth?.role,
          userStatus: userAuth?.status,
          canCreateTender: isAdmin || Boolean(permissions.canCreateTender),
        }
      );
      setDetailTenderId(createdId);
    }
  };

  const handleOpenOutcomeModal = (tender: Tender, presetStatus?: TenderStatus) => {
    if (!isAdmin && !permissions.canEditTender) return;
    setOutcomeModalState({
      open: true,
      tender,
      presetStatus: presetStatus || null,
    });
  };

  const handleSaveTenderOutcome = async (
    tender: Tender,
    outcome: TenderOutcomeInput
  ) => {
    if (!isAdmin && !permissions.canEditTender) return;
    await updateTenderOutcome(tender.id, workspaceOwnerId, outcome, {
      actor,
      previousTender: tender,
      memberIds: activeMemberIds,
    });
  };

  const handleQuickOutcome = async (tender: Tender, status: TenderStatus) => {
    if (!isAdmin && !permissions.canEditTender) return;
    if (status === 'kaybedildi') {
      handleOpenOutcomeModal(tender, 'kaybedildi');
      return;
    }
    await updateTenderOutcome(
      tender.id,
      workspaceOwnerId,
      {
        status,
        resultDate: getTodayDateStr(),
      },
      {
        actor,
        previousTender: tender,
        memberIds: activeMemberIds,
      }
    );
  };

  const handleQuickTenderStatus = async (tender: Tender, status: TenderStatus) => {
    if (!isAdmin && !permissions.canEditTender) return;
    await updateTenderStatus(tender.id, status, {
      workspaceOwnerId,
      previousTender: tender,
      actor,
      memberIds: activeMemberIds,
    });
  };

  const handleOpenTenderDay = (tenderId?: string) => {
    if (tenderId) setTenderDayTargetId(tenderId);
    setActiveView('tender-day');
  };

  const handleOpenPricing = (tenderId?: string) => {
    if (tenderId) setPricingTargetTenderId(tenderId);
    setActiveView('pricing');
  };

  const handleSavePricingSheet = async (input: TenderPricingSheetInput) => {
    if (!canManagePricing) {
      throw new Error('İhale fiyat çalışması düzenleme yetkiniz bulunmuyor.');
    }
    const hasExistingSheet = pricingSheets.some((s) => s.tenderId === input.tenderId);
    return saveTenderPricingSheet(
      workspaceOwnerId,
      input,
      activeMemberIds,
      actor,
      hasExistingSheet
    );
  };

  const handleOpenNewProduct = (
    defaultTenderId = '',
    prefill: BidProductPrefill | null = null
  ) => {
    if (!isAdmin && !permissions.canManageProducts) return;
    setEditingProduct(null);
    setProductDefaultTenderId(defaultTenderId);
    setProductPrefill(prefill);
    setProductFormOpen(true);
  };

  const handleOpenEditProduct = (product: BidProduct) => {
    if (!isAdmin && !permissions.canManageProducts) return;
    setEditingProduct(product);
    setProductDefaultTenderId(product.tenderId || '');
    setProductPrefill(null);
    setProductFormOpen(true);
  };

  const handleSaveProduct = async (data: BidProductInput) => {
    if (!isAdmin && !permissions.canManageProducts) return;
    if (editingProduct) {
      await updateBidProduct(editingProduct.id, data);
    } else {
      await createBidProduct(workspaceOwnerId, data, activeMemberIds, actor);
    }
  };

  const handleDeleteProduct = async (product: BidProduct) => {
    if (!permissions.canManageProducts && !isAdmin) return;
    await deleteBidProduct(user.uid, workspaceOwnerId, product, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleDuplicateProductForNewCompany = (product: BidProduct) => {
    if (!isAdmin && !permissions.canManageProducts) return;
    handleOpenNewProduct(product.tenderId || '', {
      tenderId: product.tenderId || '',
      materialName: product.materialName,
      stockNumber: product.stockNumber,
      partNumber: product.partNumber,
      supplierCompany: '',
    });
  };

  const handleOpenNewAccountingCompany = (initialName = '') => {
    if (!canManageAccounting) return;
    setEditingAccountingCompany(null);
    setAccountingCompanyInitialName(initialName);
    setAccountingCompanyModalOpen(true);
  };

  const handleOpenEditAccountingCompany = (company: AccountingCompany) => {
    if (!canManageAccounting) return;
    setEditingAccountingCompany(company);
    setAccountingCompanyInitialName('');
    setAccountingCompanyModalOpen(true);
  };

  const handleSaveAccountingCompany = async (data: AccountingCompanyInput) => {
    if (!canManageAccounting) return;
    if (editingAccountingCompany) {
      await updateAccountingCompany(editingAccountingCompany.id, data);
    } else {
      await createAccountingCompany(workspaceOwnerId, data, activeMemberIds, actor);
    }
  };

  const handleDeleteAccountingCompany = async (company: AccountingCompany) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingCompany(user.uid, workspaceOwnerId, company, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleOpenNewAccountingEntry = (prefill: AccountingEntryPrefill | null = null) => {
    if (!canManageAccounting) return;
    setEditingAccountingEntry(null);
    setAccountingEntryPrefill(prefill);
    setAccountingEntryModalOpen(true);
  };

  const handleCreateAccountingFromProduct = (product: BidProduct) => {
    handleOpenNewAccountingEntry({
      entryType: 'alis_faturasi',
      companyName: product.supplierCompany,
      title: product.materialName,
      stockNumber: product.stockNumber,
      partNumber: product.partNumber,
      unitPrice: product.offeredSalePrice,
      quantity: 1,
      unit: 'Adet',
      currency: product.currency,
      tenderId: product.tenderId || '',
    });
  };

  const handleOpenEditAccountingEntry = (entry: AccountingEntry) => {
    if (!canManageAccounting) return;
    setEditingAccountingEntry(entry);
    setAccountingEntryPrefill(null);
    setAccountingEntryModalOpen(true);
  };

  const handleSaveAccountingEntry = async (
    data: AccountingEntryInput,
    options?: { alsoCreateProduct?: boolean; alsoEnsureCompany?: boolean }
  ) => {
    if (!canManageAccounting) return;
    let resolvedCompanyId = data.companyId;
    if (
      !resolvedCompanyId &&
      options?.alsoEnsureCompany &&
      data.companyName.trim()
    ) {
      const existing = accountingCompanies.find((c) =>
        trEquals(c.name, data.companyName)
      );
      if (existing) {
        resolvedCompanyId = existing.id;
      } else {
        resolvedCompanyId = await createAccountingCompany(
          workspaceOwnerId,
          {
            name: data.companyName.trim(),
            companyType: data.entryType === 'satis_faturasi' ? 'musteri' : 'tedarikci',
            taxOffice: '',
            taxNumber: '',
            contactPerson: '',
            phone: '',
            email: '',
            address: '',
            iban: '',
            notes: '',
          },
          activeMemberIds,
          actor
        );
      }
    }

    const payload: AccountingEntryInput = {
      ...data,
      companyId: resolvedCompanyId,
    };

    if (editingAccountingEntry) {
      await updateAccountingEntry(editingAccountingEntry.id, payload);
    } else {
      await createAccountingEntry(workspaceOwnerId, payload, activeMemberIds, actor);
      if (options?.alsoCreateProduct && permissions.canManageProducts) {
        await createBidProduct(
          workspaceOwnerId,
          {
            tenderId: payload.tenderId,
            tenderTrackingCode: payload.tenderTrackingCode,
            stockNumber: payload.stockNumber,
            partNumber: payload.partNumber,
            materialName: payload.title,
            supplierCompany: payload.companyName,
            priceDate: payload.entryDate,
            offeredSalePrice: payload.unitPrice > 0 ? payload.unitPrice : payload.totalAmount,
            currency: payload.currency,
            purchaseDate: payload.entryDate,
            quotedDate: payload.entryDate,
          },
          activeMemberIds,
          actor
        );
      }
    }
  };

  const handleMarkAccountingEntryPaid = async (entry: AccountingEntry) => {
    if (!canManageAccounting) return;
    await updateAccountingEntryPayment(
      entry.id,
      'odendi',
      entry.totalAmount,
      entry.paymentMethod
    );
  };

  const handleDeleteAccountingEntry = async (entry: AccountingEntry) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingEntry(user.uid, workspaceOwnerId, entry, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleOpenNewAccountingCheque = (prefill: AccountingChequePrefill | null = null) => {
    if (!canManageAccounting) return;
    setEditingAccountingCheque(null);
    setAccountingChequePrefill(prefill);
    setAccountingChequeModalOpen(true);
  };

  const handleOpenEditAccountingCheque = (cheque: AccountingCheque) => {
    if (!canManageAccounting) return;
    setEditingAccountingCheque(cheque);
    setAccountingChequePrefill(null);
    setAccountingChequeModalOpen(true);
  };

  const handleSaveAccountingCheque = async (
    data: AccountingChequeInput,
    options?: { alsoEnsureCompany?: boolean; alsoLogAccountingEntry?: boolean }
  ) => {
    if (!canManageAccounting) return;
    let resolvedCompanyId = data.companyId;
    if (!resolvedCompanyId && options?.alsoEnsureCompany && data.companyName.trim()) {
      const existing = accountingCompanies.find((c) =>
        trEquals(c.name, data.companyName)
      );
      if (existing) {
        resolvedCompanyId = existing.id;
      } else {
        resolvedCompanyId = await createAccountingCompany(
          workspaceOwnerId,
          {
            name: data.companyName.trim(),
            companyType: data.direction === 'alinan' ? 'musteri' : 'tedarikci',
            taxOffice: '',
            taxNumber: '',
            contactPerson: '',
            phone: '',
            email: '',
            address: '',
            iban: '',
            notes: '',
          },
          activeMemberIds,
          actor
        );
      }
    }

    const payload: AccountingChequeInput = {
      ...data,
      companyId: resolvedCompanyId,
    };

    if (editingAccountingCheque) {
      await updateAccountingCheque(editingAccountingCheque.id, payload);
    } else {
      await createAccountingCheque(workspaceOwnerId, payload, activeMemberIds, actor);
      if (options?.alsoLogAccountingEntry) {
        await createAccountingEntry(
          workspaceOwnerId,
          {
            entryType: payload.direction === 'alinan' ? 'tahsilat' : 'odeme',
            companyId: payload.companyId,
            companyName: payload.companyName,
            invoiceNo: payload.chequeNo,
            title: `${payload.bankName} Çeki (${payload.chequeNo})`,
            stockNumber: '',
            partNumber: '',
            quantity: 1,
            unit: 'Adet',
            unitPrice: payload.amount,
            vatRate: 0,
            subtotalAmount: payload.amount,
            vatAmount: 0,
            totalAmount: payload.amount,
            paidAmount:
              payload.status === 'tahsil_edildi' || payload.status === 'odendi'
                ? payload.amount
                : 0,
            currency: payload.currency,
            entryDate: payload.issueDate || getTodayDateStr(),
            dueDate: payload.dueDate,
            paymentMethod: 'cek_senet',
            paymentStatus:
              payload.status === 'tahsil_edildi' || payload.status === 'odendi'
                ? 'odendi'
                : 'bekliyor',
            tenderId: payload.tenderId,
            tenderTrackingCode: payload.tenderTrackingCode,
            notes: payload.notes,
          },
          activeMemberIds,
          actor
        );
      }
    }
  };

  const handleUpdateAccountingChequeStatus = async (
    cheque: AccountingCheque,
    nextStatus: AccountingChequeStatus,
    endorsedTo = ''
  ) => {
    if (!canManageAccounting) return;
    await updateAccountingChequeStatus(cheque.id, nextStatus, endorsedTo);
  };

  const handleDeleteAccountingCheque = async (cheque: AccountingCheque) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingCheque(user.uid, workspaceOwnerId, cheque, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleQuickPayAccountingEntrySubmit = async (
    entry: AccountingEntry,
    nextStatus: AccountingPaymentStatus,
    nextPaidAmount: number,
    paymentMethod: AccountingPaymentMethod,
    account: { accountId: string; accountName: string }
  ) => {
    if (!canManageAccounting) return;
    await updateAccountingEntryPayment(
      entry.id,
      nextStatus,
      nextPaidAmount,
      paymentMethod,
      account
    );
  };

  const handleSaveAccountingAccount = async (
    data: AccountingAccountInput,
    editingId?: string
  ) => {
    if (!canManageAccounting) return;
    if (editingId) {
      await updateAccountingAccount(editingId, data);
    } else {
      await createAccountingAccount(workspaceOwnerId, data, activeMemberIds, actor);
    }
  };

  const handleReconcileAccountingAccount = async (
    account: AccountingAccount,
    countedBalance: number,
    expectedBalance: number,
    reconcileDate: string,
    notes: string
  ) => {
    if (!canManageAccounting) return;
    await reconcileAccountingAccount(
      account.id,
      countedBalance,
      expectedBalance,
      reconcileDate,
      notes
    );
  };

  const handleDeleteAccountingAccount = async (account: AccountingAccount) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingAccount(user.uid, workspaceOwnerId, account, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleCreateAccountingTransfer = async (data: AccountingTransferInput) => {
    if (!canManageAccounting) return;
    await createAccountingTransfer(workspaceOwnerId, data, activeMemberIds, actor);
  };

  const handleDeleteAccountingTransfer = async (transfer: AccountingTransfer) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingTransfer(user.uid, workspaceOwnerId, transfer, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleSaveAccountingRecurring = async (
    data: AccountingRecurringInput,
    editingId?: string
  ) => {
    if (!canManageAccounting) return;
    if (editingId) {
      await updateAccountingRecurring(editingId, data);
    } else {
      await createAccountingRecurring(workspaceOwnerId, data, activeMemberIds, actor);
    }
  };

  const handleProcessAccountingRecurring = async (rec: AccountingRecurring) => {
    if (!canManageAccounting) return;
    await processAccountingRecurringPayment(
      workspaceOwnerId,
      rec,
      getTodayDateStr(),
      undefined,
      activeMemberIds,
      actor
    );
  };

  const handleDeleteAccountingRecurring = async (rec: AccountingRecurring) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingRecurring(user.uid, workspaceOwnerId, rec, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleSaveAccountingGoal = async (
    data: AccountingGoalInput,
    editingId?: string
  ) => {
    if (!canManageAccounting) return;
    if (editingId) {
      await updateAccountingGoal(editingId, data);
    } else {
      await createAccountingGoal(workspaceOwnerId, data, activeMemberIds, actor);
    }
  };

  const handleAdjustAccountingGoalAmount = async (
    goal: AccountingGoal,
    nextAmount: number
  ) => {
    if (!canManageAccounting) return;
    await adjustAccountingGoalAmount(goal.id, nextAmount);
  };

  const handleDeleteAccountingGoal = async (goal: AccountingGoal) => {
    if (!canManageAccounting && !isAdmin) return;
    await deleteAccountingGoal(user.uid, workspaceOwnerId, goal, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleImportCompaniesFromProducts = async (names: string[]): Promise<number> => {
    if (!canManageAccounting) return 0;
    let count = 0;
    for (const name of names) {
      await createAccountingCompany(
        workspaceOwnerId,
        {
          name,
          companyType: 'tedarikci',
          taxOffice: '',
          taxNumber: '',
          contactPerson: '',
          phone: '',
          email: '',
          address: '',
          iban: '',
          notes: 'Ürün/işlem kayıtlarından otomatik aktarıldı',
        },
        activeMemberIds,
        actor
      );
      count += 1;
    }
    return count;
  };

  const handleImportInvoicePdf = async (
    payload: InvoicePdfImportPayload
  ): Promise<InvoicePdfImportResult> => {
    if (!canManageAccounting) {
      throw new Error('Ön muhasebe kaydı oluşturma yetkiniz bulunmuyor.');
    }

    const safeDate = (val: string, fallback = '') =>
      /^\d{4}-\d{2}-\d{2}$/.test((val || '').trim()) ? val.trim() : fallback;

    const entryDate = safeDate(payload.invoice.entryDate, getTodayDateStr());
    const dueDate = safeDate(payload.invoice.dueDate, '');
    const companyName = payload.company.name.trim() || 'Cari Firma';

    let companyCreated = false;
    let companyUpdated = false;
    let resolvedCompanyId = payload.company.matchedCompanyId || '';

    const normTax = (s: string) => (s || '').replace(/\D/g, '');
    const normName = (s: string) => trLower((s || '').trim());

    const matchedExisting =
      (resolvedCompanyId
        ? accountingCompanies.find((c) => c.id === resolvedCompanyId)
        : undefined) ||
      (normTax(payload.company.taxNumber).length >= 8
        ? accountingCompanies.find(
            (c) => normTax(c.taxNumber) === normTax(payload.company.taxNumber)
          )
        : undefined) ||
      accountingCompanies.find((c) => normName(c.name) === normName(companyName));

    if (matchedExisting) {
      resolvedCompanyId = matchedExisting.id;
      if (payload.options.updateMatchedCompanyDetails) {
        const mergedType =
          matchedExisting.companyType !== payload.company.companyType &&
          (matchedExisting.companyType === 'her_ikisi' ||
            (matchedExisting.companyType === 'tedarikci' &&
              payload.company.companyType === 'musteri') ||
            (matchedExisting.companyType === 'musteri' &&
              payload.company.companyType === 'tedarikci'))
            ? 'her_ikisi'
            : matchedExisting.companyType;

        const nextInput: AccountingCompanyInput = {
          name: matchedExisting.name || companyName,
          companyType: mergedType,
          taxOffice: matchedExisting.taxOffice || payload.company.taxOffice,
          taxNumber: matchedExisting.taxNumber || payload.company.taxNumber,
          contactPerson: matchedExisting.contactPerson || payload.company.contactPerson,
          phone: matchedExisting.phone || payload.company.phone,
          email: matchedExisting.email || payload.company.email,
          address: matchedExisting.address || payload.company.address,
          iban: matchedExisting.iban || payload.company.iban,
          notes: matchedExisting.notes || '',
        };

        const hasNewField =
          nextInput.taxOffice !== matchedExisting.taxOffice ||
          nextInput.taxNumber !== matchedExisting.taxNumber ||
          nextInput.contactPerson !== matchedExisting.contactPerson ||
          nextInput.phone !== matchedExisting.phone ||
          nextInput.email !== matchedExisting.email ||
          nextInput.address !== matchedExisting.address ||
          nextInput.iban !== matchedExisting.iban ||
          nextInput.companyType !== matchedExisting.companyType;

        if (hasNewField) {
          await updateAccountingCompany(matchedExisting.id, nextInput);
          companyUpdated = true;
        }
      }
    } else if (payload.options.saveCompany) {
      resolvedCompanyId = await createAccountingCompany(
        workspaceOwnerId,
        {
          name: companyName,
          companyType: payload.company.companyType,
          taxOffice: payload.company.taxOffice,
          taxNumber: payload.company.taxNumber,
          contactPerson: payload.company.contactPerson,
          phone: payload.company.phone,
          email: payload.company.email,
          address: payload.company.address,
          iban: payload.company.iban,
          notes: `PDF Fatura (${payload.invoice.invoiceNo || entryDate}) ile otomatik oluşturuldu`,
        },
        activeMemberIds,
        actor
      );
      companyCreated = true;
    }

    let entriesCreated = 0;
    if (payload.options.saveAccountingEntry) {
      const selectedItems = payload.items;
      if (
        payload.options.entryGranularity === 'per_item' &&
        selectedItems.length > 0
      ) {
        const totalInvAmount =
          payload.invoice.totalAmount > 0
            ? payload.invoice.totalAmount
            : selectedItems.reduce((acc, i) => acc + i.totalAmount, 0);

        for (const item of selectedItems) {
          const itemPaid =
            payload.invoice.paymentStatus === 'odendi'
              ? item.totalAmount
              : payload.invoice.paymentStatus === 'kismi' && totalInvAmount > 0
              ? Number(
                  ((payload.invoice.paidAmount * item.totalAmount) / totalInvAmount).toFixed(
                    2
                  )
                )
              : 0;

          await createAccountingEntry(
            workspaceOwnerId,
            {
              entryType: payload.direction,
              companyId: resolvedCompanyId,
              companyName,
              invoiceNo: payload.invoice.invoiceNo,
              title: item.materialName,
              stockNumber: item.stockNumber,
              partNumber: item.partNumber,
              quantity: item.quantity,
              unit: item.unit,
              unitPrice: item.unitPrice,
              vatRate: item.vatRate,
              subtotalAmount: item.subtotalAmount,
              vatAmount: item.vatAmount,
              totalAmount: item.totalAmount,
              paidAmount: itemPaid,
              currency: payload.invoice.currency,
              entryDate,
              dueDate,
              paymentMethod: payload.invoice.paymentMethod,
              paymentStatus: payload.invoice.paymentStatus,
              tenderId: payload.invoice.tenderId,
              tenderTrackingCode: payload.invoice.tenderTrackingCode,
              notes: payload.invoice.notes,
            },
            activeMemberIds,
            actor
          );
          entriesCreated += 1;
        }
      } else {
        const firstItem = selectedItems[0];
        const summaryTitle =
          selectedItems.length === 1 && firstItem
            ? firstItem.materialName
            : selectedItems.length > 1 && firstItem
            ? `${firstItem.materialName} (+${selectedItems.length - 1} kalem)`
            : payload.invoice.invoiceNo
            ? `Fatura ${payload.invoice.invoiceNo}`
            : payload.direction === 'satis_faturasi'
            ? 'Satış Faturası'
            : 'Alış Faturası';

        const effectiveVatRate =
          selectedItems.length === 1 && firstItem
            ? firstItem.vatRate
            : payload.invoice.subtotalAmount > 0
            ? Math.max(
                0,
                Math.min(
                  100,
                  Math.round(
                    (payload.invoice.vatAmount / payload.invoice.subtotalAmount) * 100
                  )
                )
              )
            : 20;

        const itemsBreakdownNote =
          selectedItems.length > 1
            ? `Kalemler: ${selectedItems
                .map(
                  (it) =>
                    `${it.materialName} (${it.quantity} ${it.unit} x ${it.unitPrice} ${payload.invoice.currency}, KDV %${it.vatRate})`
                )
                .join(' | ')}`
            : '';

        const combinedNotes = [payload.invoice.notes, itemsBreakdownNote]
          .filter(Boolean)
          .join('\n');

        await createAccountingEntry(
          workspaceOwnerId,
          {
            entryType: payload.direction,
            companyId: resolvedCompanyId,
            companyName,
            invoiceNo: payload.invoice.invoiceNo,
            title: summaryTitle,
            stockNumber:
              selectedItems.length === 1 && firstItem ? firstItem.stockNumber : '',
            partNumber:
              selectedItems.length === 1 && firstItem ? firstItem.partNumber : '',
            quantity: selectedItems.length === 1 && firstItem ? firstItem.quantity : 1,
            unit:
              selectedItems.length === 1 && firstItem ? firstItem.unit : 'Fatura',
            unitPrice:
              selectedItems.length === 1 && firstItem
                ? firstItem.unitPrice
                : payload.invoice.subtotalAmount,
            vatRate: effectiveVatRate,
            subtotalAmount: payload.invoice.subtotalAmount,
            vatAmount: payload.invoice.vatAmount,
            totalAmount: payload.invoice.totalAmount,
            paidAmount: payload.invoice.paidAmount,
            currency: payload.invoice.currency,
            entryDate,
            dueDate,
            paymentMethod: payload.invoice.paymentMethod,
            paymentStatus: payload.invoice.paymentStatus,
            tenderId: payload.invoice.tenderId,
            tenderTrackingCode: payload.invoice.tenderTrackingCode,
            notes: combinedNotes,
          },
          activeMemberIds,
          actor
        );
        entriesCreated += 1;
      }
    }

    let productsCreated = 0;
    let productsSkippedDuplicate = 0;
    if (payload.options.saveProducts && permissions.canManageProducts) {
      for (const item of payload.items) {
        const cleanMat = item.materialName.trim();
        if (!cleanMat) continue;
        const unitPrice = item.unitPrice > 0 ? item.unitPrice : item.subtotalAmount;

        const duplicateExists = bidProducts.some(
          (p) =>
            trEquals(p.materialName, cleanMat) &&
            trEquals(p.supplierCompany, companyName) &&
            p.currency === payload.invoice.currency &&
            Math.abs(p.offeredSalePrice - unitPrice) < 0.01 &&
            (p.priceDate || '') === entryDate
        );

        if (duplicateExists) {
          productsSkippedDuplicate += 1;
          continue;
        }

        await createBidProduct(
          workspaceOwnerId,
          {
            tenderId: payload.invoice.tenderId,
            tenderTrackingCode: payload.invoice.tenderTrackingCode,
            stockNumber: item.stockNumber,
            partNumber: item.partNumber,
            materialName: cleanMat,
            supplierCompany: companyName,
            priceDate: entryDate,
            offeredSalePrice: unitPrice,
            currency: payload.invoice.currency,
            purchaseDate: payload.direction === 'alis_faturasi' ? entryDate : '',
            quotedDate: payload.direction === 'satis_faturasi' ? entryDate : '',
          },
          activeMemberIds,
          actor
        );
        productsCreated += 1;
      }
    }

    return {
      companyCreated,
      companyUpdated,
      companyName,
      entriesCreated,
      productsCreated,
      productsSkippedDuplicate,
    };
  };

  // Özel Sektör Teklif ve Proforma Handlers
  const handleOpenNewQuote = (defaultType: SalesQuoteDocType = 'teklif') => {
    if (!canManageQuotes) return;
    setEditingQuote(null);
    setQuoteDefaultDocType(defaultType);
    setQuoteFormOpen(true);
  };

  const handleOpenEditQuote = (quote: SalesQuote) => {
    if (!canManageQuotes) return;
    setEditingQuote(quote);
    setQuoteDefaultDocType(quote.docType);
    setQuoteFormOpen(true);
  };

  const handleSaveQuote = async (
    data: SalesQuoteInput,
    options?: { alsoEnsureCustomerCompany?: boolean }
  ) => {
    if (!canManageQuotes) return;
    let resolvedCustomerId = data.customerId;
    if (
      !resolvedCustomerId &&
      options?.alsoEnsureCustomerCompany &&
      canManageAccounting &&
      data.customerName.trim()
    ) {
      const existing = accountingCompanies.find((c) =>
        trEquals(c.name, data.customerName)
      );
      if (existing) {
        resolvedCustomerId = existing.id;
      } else {
        resolvedCustomerId = await createAccountingCompany(
          workspaceOwnerId,
          {
            name: data.customerName.trim(),
            companyType: 'musteri',
            taxOffice: data.customerTaxOffice,
            taxNumber: data.customerTaxNumber,
            contactPerson: data.customerContactPerson,
            phone: data.customerPhone,
            email: data.customerEmail,
            address: data.customerAddress,
            iban: '',
            notes: `Teklif / Proforma (${data.quoteNumber}) ile otomatik oluşturuldu`,
          },
          activeMemberIds,
          actor
        );
      }
    }

    const payload: SalesQuoteInput = {
      ...data,
      customerId: resolvedCustomerId,
    };

    if (editingQuote) {
      await updateSalesQuote(editingQuote.id, payload);
    } else {
      const createdId = await createSalesQuote(
        workspaceOwnerId,
        payload,
        activeMemberIds,
        actor
      );
      setDetailQuoteId(createdId);
    }
  };

  const handleUpdateQuoteStatus = async (
    quote: SalesQuote,
    nextStatus: SalesQuoteStatus
  ) => {
    if (!canManageQuotes) return;
    await updateSalesQuoteStatus(
      quote.id,
      nextStatus,
      nextStatus === 'siparis_onaylandi'
        ? quote.orderConfirmedDate || getTodayDateStr()
        : quote.orderConfirmedDate || ''
    );
  };

  const handleDeleteQuote = async (quote: SalesQuote) => {
    if (!canManageQuotes && !isAdmin) return;
    await deleteSalesQuote(user.uid, workspaceOwnerId, quote, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleConvertQuoteToProject = (quote: SalesQuote) => {
    if (!canViewProjects) return;
    setEditingProject(null);
    setProjectDefaultTenderId('');
    setProjectDefaultQuoteId(quote.id);
    setProjectFormOpen(true);
  };

  const handleOpenProjectFromQuote = (projectId: string) => {
    if (!canViewProjects) return;
    setDetailQuoteId(null);
    setActiveView('projects');
    setDetailProjectId(projectId);
  };

  // Proje Yönetimi & Maliyet Muhasebesi Handlers
  const getActiveAdminUids = () => {
    const admins = workspaceUsers
      .filter((u) => u.role === 'admin' && u.status === 'active')
      .map((u) => u.uid);
    return Array.from(new Set([workspaceOwnerId, user.uid, ...admins].filter(Boolean)));
  };

  const handleOpenNewProject = (defaultTenderId = '') => {
    if (!canViewProjects) return;
    setEditingProject(null);
    setProjectDefaultTenderId(defaultTenderId);
    setProjectDefaultQuoteId('');
    setProjectFormOpen(true);
  };

  const handleOpenNewProjectFromQuote = (quoteId: string) => {
    if (!canViewProjects) return;
    setEditingProject(null);
    setProjectDefaultTenderId('');
    setProjectDefaultQuoteId(quoteId);
    setProjectFormOpen(true);
  };

  const handleOpenEditProject = (project: Project) => {
    if (!canViewProjects || (!isAdmin && !isProjectManager(project, user.uid))) return;
    setEditingProject(project);
    setProjectDefaultTenderId(project.tenderId || '');
    setProjectDefaultQuoteId(project.quoteId || '');
    setProjectFormOpen(true);
  };

  const handleSaveProject = async (
    data: ProjectInput,
    options?: { grantProjectViewToManagers?: UserAuthorization[] }
  ) => {
    if (!canViewProjects) return;
    const isCurrentAdmin = isAdmin;
    if (editingProject) {
      if (!isCurrentAdmin && !isProjectManager(editingProject, user.uid)) {
        throw new Error('Bu projeyi yalnızca atanmış proje yöneticisi düzenleyebilir.');
      }
      const existingManagerUids = getProjectManagers(editingProject).map((m) => m.uid);
      const nextManagerUids = isCurrentAdmin
        ? data.managerUids || existingManagerUids
        : existingManagerUids;
      await updateProject(editingProject.id, data, {
        workspaceOwnerId,
        preservedMemberIds: Array.from(
          new Set([
            ...nextManagerUids,
            ...(editingProject.memberIds || []),
            ...activeMemberIds,
          ])
        ),
        managerUids: nextManagerUids,
        includeManagers: isCurrentAdmin,
      });
      if (data.quoteId && editingProject.quoteId !== data.quoteId) {
        await linkProjectToSalesQuote(
          data.quoteId,
          editingProject.id,
          data.projectCode,
          getTodayDateStr()
        );
      }
      if (
        options?.grantProjectViewToManagers &&
        options.grantProjectViewToManagers.length > 0 &&
        isCurrentAdmin
      ) {
        const adminUids = getActiveAdminUids();
        for (const target of options.grantProjectViewToManagers) {
          if (hasProjectsAccess(target.permissions, target.role)) continue;
          await updateUserAuthorization(
            user.uid,
            workspaceOwnerId,
            target,
            {
              displayName: target.displayName,
              department: target.department,
              role: target.role,
              status: target.status,
              permissions: {
                ...target.permissions,
                canViewProjects: true,
              },
            },
            adminUids
          );
        }
      }
    } else {
      const createdId = await createProject(
        workspaceOwnerId,
        data,
        activeMemberIds,
        actor
      );
      if (data.quoteId) {
        await linkProjectToSalesQuote(
          data.quoteId,
          createdId,
          data.projectCode,
          getTodayDateStr()
        );
      }
      if (
        options?.grantProjectViewToManagers &&
        options.grantProjectViewToManagers.length > 0 &&
        isAdmin
      ) {
        const adminUids = getActiveAdminUids();
        for (const target of options.grantProjectViewToManagers) {
          if (hasProjectsAccess(target.permissions, target.role)) continue;
          await updateUserAuthorization(
            user.uid,
            workspaceOwnerId,
            target,
            {
              displayName: target.displayName,
              department: target.department,
              role: target.role,
              status: target.status,
              permissions: {
                ...target.permissions,
                canViewProjects: true,
              },
            },
            adminUids
          );
        }
      }
      setDetailQuoteId(null);
      setActiveView('projects');
      setDetailProjectId(createdId);
    }
  };

  const handleReassignProjectManagers = async (
    project: Project,
    nextManagers: UserAuthorization[]
  ) => {
    if (!user?.uid || !auth.currentUser) {
      throw new Error('Yönetici atama işlemi için oturum açmanız gerekir.');
    }
    if (!user.emailVerified) {
      throw new Error('Yönetici atama işlemi için e-posta adresinizin doğrulanmış olması gerekir.');
    }
    if (userAuth.status !== 'active' || !isAdmin) {
      throw new Error('Proje yöneticisi atama yetkisi yalnızca aktif sistem yöneticilerine aittir.');
    }
    if (nextManagers.length === 0) {
      throw new Error('En az bir proje yöneticisi seçilmelidir.');
    }
    const mergedMembers = Array.from(
      new Set([
        ...nextManagers.map((m) => m.uid),
        project.ownerId,
        workspaceOwnerId,
        ...activeMemberIds,
        ...(project.memberIds || []),
      ].filter(Boolean))
    );
    await reassignProjectManagers(
      project.id,
      nextManagers.map((m) => ({
        uid: m.uid,
        email: m.email,
        displayName: m.displayName || m.email,
      })),
      mergedMembers
    );
    const adminUids = getActiveAdminUids();
    for (const nextManager of nextManagers) {
      const realUser = workspaceUsers.find((u) => u.uid === nextManager.uid);
      if (realUser && !hasProjectsAccess(realUser.permissions, realUser.role)) {
        try {
          await updateUserAuthorization(
            user.uid,
            workspaceOwnerId,
            realUser,
            {
              displayName: realUser.displayName,
              department: realUser.department,
              role: realUser.role,
              status: realUser.status,
              permissions: {
                ...realUser.permissions,
                canViewProjects: true,
              },
            },
            adminUids
          );
        } catch (err) {
          console.error('[App] Yönetici proje ekranı yetkisi güncellenemedi:', {
            projectId: project.id,
            targetUid: realUser.uid,
            actorUid: user.uid,
            error: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      }
    }
  };

  const handleDeleteProject = async (project: Project) => {
    if (!isAdmin && (!canViewProjects || !isProjectManager(project, user.uid))) return;
    await deleteProject(user.uid, workspaceOwnerId, project, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleOpenNewProjectTx = (
    projectId: string,
    txType?: ProjectTransactionType
  ) => {
    if (!canViewProjects) return;
    const targetProject = projects.find((p) => p.id === projectId);
    if (!targetProject || (!isAdmin && !isProjectManager(targetProject, user.uid))) return;
    setEditingProjectTx(null);
    setProjectTxPrefill({ projectId, txType });
    setProjectTxModalOpen(true);
  };

  const handleOpenEditProjectTx = (tx: ProjectTransaction) => {
    if (!canViewProjects) return;
    const targetProject = projects.find((p) => p.id === tx.projectId);
    if (!targetProject || (!isAdmin && !isProjectManager(targetProject, user.uid))) return;
    setEditingProjectTx(tx);
    setProjectTxPrefill(null);
    setProjectTxModalOpen(true);
  };

  const handleSaveProjectTx = async (
    data: ProjectTransactionInput,
    options?: { alsoCreateAccountingEntry?: boolean }
  ) => {
    if (!canViewProjects) return;
    const targetProject = projects.find((p) => p.id === data.projectId);
    if (!targetProject || (!isAdmin && !isProjectManager(targetProject, user.uid))) {
      throw new Error(
        'Bu projenin fatura ve gider kayıtlarını yalnızca atanmış proje yöneticisi yönetebilir.'
      );
    }
    if (editingProjectTx) {
      await updateProjectTransaction(editingProjectTx.id, data);
    } else {
      await createProjectTransaction(
        workspaceOwnerId,
        data,
        activeMemberIds,
        actor
      );
      if (options?.alsoCreateAccountingEntry && canManageAccounting) {
        const mappedEntryType =
          data.txType === 'kesilen_fatura'
            ? 'satis_faturasi'
            : data.txType === 'diger_gelir'
            ? 'tahsilat'
            : data.txType === 'gelen_fatura'
            ? 'alis_faturasi'
            : 'gider';
        await createAccountingEntry(
          workspaceOwnerId,
          {
            entryType: mappedEntryType,
            companyId: data.companyId,
            companyName: data.companyName,
            invoiceNo: data.invoiceNo,
            title: `[${data.projectCode}] ${data.title}`,
            stockNumber: '',
            partNumber: '',
            quantity: 1,
            unit: 'Adet',
            unitPrice: data.subtotalAmount,
            vatRate: data.vatRate,
            subtotalAmount: data.subtotalAmount,
            vatAmount: data.vatAmount,
            totalAmount: data.totalAmount,
            paidAmount: data.paidAmount,
            currency: data.currency,
            entryDate: data.txDate,
            dueDate: data.dueDate,
            paymentMethod: data.paymentMethod,
            paymentStatus: data.paymentStatus,
            tenderId: data.tenderId,
            tenderTrackingCode: data.tenderTrackingCode,
            notes: data.notes,
          },
          activeMemberIds,
          actor
        );
      }
    }
  };

  const handleMarkProjectTxPaid = async (tx: ProjectTransaction) => {
    if (!canViewProjects) return;
    const targetProject = projects.find((p) => p.id === tx.projectId);
    if (!targetProject || (!isAdmin && !isProjectManager(targetProject, user.uid))) return;
    await updateProjectTransactionPayment(
      tx.id,
      'odendi',
      tx.totalAmount,
      tx.paymentMethod
    );
  };

  const handleDeleteProjectTx = async (
    project: Project,
    tx: ProjectTransaction
  ) => {
    if (!isAdmin && (!canViewProjects || !isProjectManager(project, user.uid))) return;
    await deleteProjectTransaction(user.uid, workspaceOwnerId, project, tx, {
      actor,
      memberIds: activeMemberIds,
      isAdmin,
    });
  };

  const handleDeleteTender = async (
    tender: Tender,
    options?: { permanent?: boolean }
  ) => {
    if (!isAdmin && !permissions.canDeleteTender) return;
    await deleteTender(user.uid, workspaceOwnerId, tender, {
      canManageProducts: isAdmin || permissions.canManageProducts,
      actor,
      memberIds: activeMemberIds,
      isAdmin,
      permanent: options?.permanent,
    });
    if (detailTenderId === tender.id) setDetailTenderId(null);
    if (tenderDayTargetId === tender.id) setTenderDayTargetId(null);
    if (pricingTargetTenderId === tender.id) setPricingTargetTenderId(null);
    setMorningAlerts((prev) => prev.filter((item) => item.id !== tender.id));
  };

  const handlePurgeAllTenders = async (
    onProgress?: (msg: string) => void
  ): Promise<BulkPurgeResult> => {
    if (!isAdmin) {
      throw new Error('Bu işlem yalnızca sistem yöneticisi tarafından yapılabilir.');
    }
    const res = await purgeAllTenders({
      currentUid: user.uid,
      workspaceOwnerId,
      knownTenders: tenders,
      isAdmin: true,
      includeTrashTenders: true,
      onProgress,
    });
    setDetailTenderId(null);
    setTenderDayTargetId(null);
    setPricingTargetTenderId(null);
    setMorningAlerts([]);
    return res;
  };

  const handlePurgeEntireDatabase = async (
    onProgress?: (msg: string) => void
  ): Promise<BulkPurgeResult> => {
    if (!isAdmin) {
      throw new Error('Bu işlem yalnızca sistem yöneticisi tarafından yapılabilir.');
    }
    const res = await purgeEntireWorkspaceDatabase({
      currentUid: user.uid,
      workspaceOwnerId,
      knownTenders: tenders,
      isAdmin: true,
      onProgress,
    });
    setDetailTenderId(null);
    setDetailProductId(null);
    setDetailQuoteId(null);
    setDetailProjectId(null);
    setDetailAccountingEntryId(null);
    setDetailAccountingChequeId(null);
    setTenderDayTargetId(null);
    setPricingTargetTenderId(null);
    setMorningAlerts([]);
    return res;
  };

  const handleSubmitDeleteRequest = async (
    target: DeleteRequestTarget,
    reason: string
  ) => {
    await createDeleteRequest({
      workspaceOwnerId,
      entityType: target.entityType,
      entityId: target.entityId,
      parentTenderId: target.parentTenderId,
      parentTenderCode: target.parentTenderCode,
      entityTitle: target.entityTitle,
      entitySubtitle: target.entitySubtitle,
      reason,
      actor,
      memberIds: activeMemberIds,
    });
  };

  const handleApproveDeleteRequest = async (
    req: DeleteRequest,
    reviewNote = ''
  ) => {
    if (!isAdmin) return;
    await approveDeleteRequest({
      currentUid: user.uid,
      workspaceOwnerId,
      request: req,
      targetTender:
        req.entityType === 'tender'
          ? tenders.find((t) => t.id === req.entityId) || null
          : null,
      targetVaultDoc:
        req.entityType === 'company_vault'
          ? companyVault.find((v) => v.id === req.entityId) || null
          : null,
      actor,
      canManageProducts: permissions.canManageProducts,
      reviewNote,
      memberIds: activeMemberIds,
    });
  };

  const handleRejectDeleteRequest = async (
    req: DeleteRequest,
    reviewNote = ''
  ) => {
    if (!isAdmin) return;
    await rejectDeleteRequest({
      workspaceOwnerId,
      request: req,
      actor,
      reviewNote,
      memberIds: activeMemberIds,
    });
  };

  const handleOpenProjectFromTender = (
    tenderId: string,
    existingProject?: Project | null
  ) => {
    if (!canViewProjects) return;
    setActiveView('projects');
    if (existingProject) {
      setDetailProjectId(existingProject.id);
    } else {
      handleOpenNewProject(tenderId);
    }
  };

  const handleUpdateNotificationPrefs = (next: NotificationPrefs) => {
    setNotificationPrefs(next);
    saveNotificationPrefs(user.uid, next);
  };

  const handleEnableNotifications = async () => {
    const perm = await requestBrowserNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      checkAndTriggerMorningAlerts();
    }
  };

  return (
    <AppShell
      user={user}
      userAuth={userAuth}
      permissions={permissions}
      pendingUsersCount={pendingUsersCount}
      pendingDeleteRequestsCount={isAdmin ? pendingDeleteRequestsCount : 0}
      trashCount={recycleBinItems.length}
      companyProfile={companyProfile}
      activeView={activeView}
      onChangeView={setActiveView}
      onNewTender={() => handleOpenNewTender()}
      onSignOut={() => signOut(auth)}
      todayTendersCount={todayTendersCount}
    >
      {quotaExceededMessage && (
        <div
          role="alert"
          className="mb-6 bg-red-50 border border-red-200 border-l-4 border-l-red-600 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1 text-xs text-red-900">
              <div className="font-display text-sm font-bold text-red-950">
                Firestore Günlük Ücretsiz Yazma/Okuma Kotası Doldu
              </div>
              <p className="leading-relaxed">
                Veritabanınızın ücretsiz katman günlük işlem limiti aşıldığı için yeni kayıt veya güncelleme işlemleri geçici olarak reddediliyor. Kota ertesi gün (Pasifik saatiyle gece yarısı) otomatik olarak sıfırlanır.
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-4">
                <a
                  href={FIRESTORE_QUOTA_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#0066B3] underline hover:text-[#00508E]"
                >
                  Firebase Veritabanı Konsolunu Aç →
                </a>
                <a
                  href={FIRESTORE_PRICING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-red-800 underline hover:text-red-950"
                >
                  Kota ve Spark Plan Detayları
                </a>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setQuotaExceededMessage(null)}
            aria-label="Kota Uyarısını Kapat"
            className="self-start lg:self-center min-h-[36px] min-w-[36px] inline-flex items-center justify-center border border-red-200 bg-white hover:bg-red-100 text-red-800 rounded-lg cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {morningAlerts.length > 0 && activeView !== 'home' && (
        <div
          role="alert"
          className="mb-6 bg-[#0B2239] text-white border border-[#143252] border-b-2 border-b-[#F59E0B] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3 min-w-0">
            <BellRing className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <div className="font-display text-sm font-bold text-white">
                İhale Günü Sabah Hatırlatması ({morningAlerts.length} İhale)
              </div>
              <div className="space-y-1">
                {morningAlerts.map((t) => (
                  <div key={t.id} className="text-xs text-slate-300">
                    <span className="font-mono font-semibold text-[#FBBF24] tabular-nums">
                      {t.trackingCode}
                    </span>{' '}
                    ·{' '}
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {t.tenderTime}
                    </span>{' '}
                    · <span className="font-medium text-white">{t.title}</span> ({t.authority})
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                handleOpenTenderDay(morningAlerts[0].id);
                setMorningAlerts([]);
              }}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 bg-[#007A53] hover:bg-[#006344] text-white text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap transition-colors"
            >
              <span>İhale Günü Modu</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMorningAlerts([])}
              aria-label="Uyarıyı Kapat"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center border border-[#1E4063] bg-[#143252] hover:bg-[#1B4168] text-slate-200 rounded-lg cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {dataLoading ? (
        <div className="space-y-4">
          <div className="h-28 bg-white border border-[#DCE3EC] rounded-xl animate-pulse" />
          <div className="h-64 bg-white border border-[#DCE3EC] rounded-xl animate-pulse" />
        </div>
      ) : (
        <>
          {activeView === 'home' && (
            <HomeView
              user={user}
              userAuth={userAuth}
              permissions={permissions}
              companyProfile={companyProfile}
              todayTendersCount={todayTendersCount}
              activeTendersCount={activeTendersCount}
              overdueTendersCount={overdueTendersCount}
              expiringVaultCount={expiringVaultCount}
              teamCount={activeTeamCount}
              totalTendersCount={tenders.length}
              pricingCount={pricingSheets.length}
              quotesCount={salesQuotes.length}
              projectsCount={projects.length}
              productsCount={bidProducts.length}
              accountingCount={accountingEntries.length}
              vaultCount={companyVault.length}
              trashCount={recycleBinItems.length}
              pendingUsersCount={pendingUsersCount}
              onNavigate={setActiveView}
              onOpenTenderDay={() => handleOpenTenderDay()}
            />
          )}

          {activeView === 'overview' && (
            <OverviewView
              tenders={tenders}
              companyVault={companyVault}
              companyProfile={companyProfile}
              notificationPermission={notificationPermission}
              morningTime={notificationPrefs.morningTime}
              onEnableNotifications={handleEnableNotifications}
              onNewTender={() => handleOpenNewTender()}
              onSelectTender={(t) => setDetailTenderId(t.id)}
              onOpenCalendar={() => setActiveView('calendar')}
              onOpenTenderDay={handleOpenTenderDay}
              onOpenVault={() => setActiveView('vault')}
              onOpenOutcomeModal={handleOpenOutcomeModal}
              onQuickOutcome={handleQuickOutcome}
              canCreateTender={isAdmin || permissions.canCreateTender}
              canEditTender={isAdmin || permissions.canEditTender}
              onLoadSampleData={() =>
                loadSampleTenderScenario(
                  workspaceOwnerId,
                  tenders,
                  user.email || '',
                  activeMemberIds
                )
              }
            />
          )}

          {activeView === 'calendar' && (
            <CalendarView
              tenders={tenders}
              companyProfile={companyProfile}
              canCreateTender={isAdmin || permissions.canCreateTender}
              currentUid={user.uid}
              isAdmin={isAdmin}
              canDeleteTender={isAdmin || permissions.canDeleteTender}
              deleteRequests={deleteRequests}
              onSelectTender={(t) => setDetailTenderId(t.id)}
              onNewTenderOnDate={(dateStr) => handleOpenNewTender(dateStr)}
              onOpenTenderDay={handleOpenTenderDay}
              onDeleteTender={handleDeleteTender}
              onRequestDelete={(target) => setDeleteRequestTarget(target)}
            />
          )}

          {activeView === 'tender-day' && (
            <TenderDayView
              uid={user.uid}
              workspaceOwnerId={workspaceOwnerId}
              actor={actor}
              memberIds={activeMemberIds}
              tenders={tenders}
              companyVault={companyVault}
              initialTenderId={tenderDayTargetId}
              canEditTender={isAdmin || permissions.canEditTender}
              canManageVault={isAdmin || permissions.canManageVault}
              isAdmin={isAdmin}
              deleteRequests={deleteRequests}
              onPreview={setPreviewTarget}
              onSelectTenderDetail={(t) => setDetailTenderId(t.id)}
              onRequestDelete={(target) => setDeleteRequestTarget(target)}
            />
          )}

          {activeView === 'tenders' && (
            <TendersListView
              tenders={tenders}
              companyProfile={companyProfile}
              currentUid={user.uid}
              isAdmin={isAdmin}
              canCreateTender={isAdmin || permissions.canCreateTender}
              canEditTender={isAdmin || permissions.canEditTender}
              canDeleteTender={isAdmin || permissions.canDeleteTender}
              deleteRequests={deleteRequests}
              pendingDeleteRequestsCount={isAdmin ? pendingDeleteRequestsCount : 0}
              onOpenDeleteRequests={() => setActiveView('trash')}
              onNewTender={() => handleOpenNewTender()}
              onSelectTender={(t) => setDetailTenderId(t.id)}
              onEditTender={handleOpenEditTender}
              onQuickStatusChange={handleQuickTenderStatus}
              onDeleteTender={handleDeleteTender}
              onPurgeAllTenders={isAdmin ? handlePurgeAllTenders : undefined}
              onPurgeEntireDatabase={isAdmin ? handlePurgeEntireDatabase : undefined}
              onRequestDelete={(target) => setDeleteRequestTarget(target)}
              onOpenTenderDay={handleOpenTenderDay}
              onOpenOutcomeModal={handleOpenOutcomeModal}
              onOpenAuditLogs={() => setAuditModalOpen(true)}
              auditLogCount={workspaceAuditLogs.length}
            />
          )}

          {activeView === 'pricing' && (
            <TenderPricingView
              tenders={tenders}
              bidProducts={bidProducts}
              pricingSheets={pricingSheets}
              companyProfile={companyProfile}
              canManagePricing={canManagePricing}
              canManageProducts={isAdmin || permissions.canManageProducts}
              initialTenderId={pricingTargetTenderId}
              onSaveSheet={handleSavePricingSheet}
              onOpenTenderDetail={(id) => setDetailTenderId(id)}
              onNewBidProductForTender={(tenderId) => handleOpenNewProduct(tenderId)}
            />
          )}

          {activeView === 'quotes' && (
            <SalesQuotesView
              quotes={salesQuotes}
              companyProfile={companyProfile}
              canManageQuotes={canManageQuotes}
              canViewProjects={canViewProjects}
              onNewQuote={handleOpenNewQuote}
              onViewQuote={(q) => setDetailQuoteId(q.id)}
              onEditQuote={handleOpenEditQuote}
              onUpdateStatus={handleUpdateQuoteStatus}
              onConvertToProject={handleConvertQuoteToProject}
              onOpenLinkedProject={handleOpenProjectFromQuote}
            />
          )}

          {activeView === 'projects' && canViewProjects && (
            <ProjectsView
              currentUid={user.uid}
              isAdmin={isAdmin}
              projects={projects}
              transactions={projectTransactions}
              tenders={tenders}
              salesQuotes={salesQuotes}
              canCreateProject={canViewProjects}
              onNewProject={(defaultTenderId) => handleOpenNewProject(defaultTenderId || '')}
              onNewProjectFromQuote={handleOpenNewProjectFromQuote}
              onViewProject={(project) => setDetailProjectId(project.id)}
              onEditProject={handleOpenEditProject}
              onNewTransaction={handleOpenNewProjectTx}
              onEditTransaction={handleOpenEditProjectTx}
              onMarkTransactionPaid={handleMarkProjectTxPaid}
              onDeleteTransaction={handleDeleteProjectTx}
              onSelectTenderId={(id) => setDetailTenderId(id)}
              onSelectQuoteId={(id) => setDetailQuoteId(id)}
            />
          )}

          {activeView === 'products' && (
            <BidProductsView
              currentUid={user.uid}
              isAdmin={isAdmin}
              products={bidProducts}
              tenders={tenders}
              canManageProducts={permissions.canManageProducts}
              canManageAccounting={canManageAccounting}
              onNewProduct={() => handleOpenNewProduct()}
              onViewProduct={(product) => setDetailProductId(product.id)}
              onEditProduct={handleOpenEditProduct}
              onDeleteProduct={handleDeleteProduct}
              onSelectTenderId={(id) => setDetailTenderId(id)}
              onDuplicateForNewCompany={handleDuplicateProductForNewCompany}
              onCreateAccountingEntry={handleCreateAccountingFromProduct}
            />
          )}

          {activeView === 'accounting' && (
            <AccountingView
              currentUid={user.uid}
              isAdmin={isAdmin}
              companyName={companyProfile?.companyName}
              ownTaxNumber={companyProfile?.taxNumber}
              accounts={accountingAccounts}
              transfers={accountingTransfers}
              recurring={accountingRecurring}
              goals={accountingGoals}
              companies={accountingCompanies}
              entries={accountingEntries}
              cheques={accountingCheques}
              bidProducts={bidProducts}
              tenders={tenders}
              canManageAccounting={canManageAccounting}
              canManageProducts={permissions.canManageProducts}
              onNewEntry={(prefill) => handleOpenNewAccountingEntry(prefill || null)}
              onImportInvoicePdf={handleImportInvoicePdf}
              onViewEntry={(entry) => setDetailAccountingEntryId(entry.id)}
              onEditEntry={handleOpenEditAccountingEntry}
              onQuickPayEntry={(entry) => setQuickPayEntry(entry)}
              onMarkEntryPaid={handleMarkAccountingEntryPaid}
              onDeleteEntry={handleDeleteAccountingEntry}
              onNewCheque={(prefill) => handleOpenNewAccountingCheque(prefill || null)}
              onViewCheque={(cheque) => setDetailAccountingChequeId(cheque.id)}
              onEditCheque={handleOpenEditAccountingCheque}
              onUpdateChequeStatus={handleUpdateAccountingChequeStatus}
              onDeleteCheque={handleDeleteAccountingCheque}
              onNewCompany={(initialName) => handleOpenNewAccountingCompany(initialName || '')}
              onEditCompany={handleOpenEditAccountingCompany}
              onDeleteCompany={handleDeleteAccountingCompany}
              onImportCompaniesFromProducts={handleImportCompaniesFromProducts}
              onAddProductForAnotherCompany={(tId, prefill) =>
                handleOpenNewProduct(tId, prefill)
              }
              onSelectTenderId={(id) => setDetailTenderId(id)}
              onViewProduct={(p) => setDetailProductId(p.id)}
              onSaveAccount={handleSaveAccountingAccount}
              onReconcileAccount={handleReconcileAccountingAccount}
              onDeleteAccount={handleDeleteAccountingAccount}
              onCreateTransfer={handleCreateAccountingTransfer}
              onDeleteTransfer={handleDeleteAccountingTransfer}
              onSaveRecurring={handleSaveAccountingRecurring}
              onProcessRecurring={handleProcessAccountingRecurring}
              onDeleteRecurring={handleDeleteAccountingRecurring}
              onSaveGoal={handleSaveAccountingGoal}
              onAdjustGoalAmount={handleAdjustAccountingGoalAmount}
              onDeleteGoal={handleDeleteAccountingGoal}
            />
          )}

          {activeView === 'vault' && (
            <VaultView
              uid={user.uid}
              workspaceOwnerId={workspaceOwnerId}
              actor={actor}
              memberIds={activeMemberIds}
              tenders={tenders}
              companyVault={companyVault}
              canManageVault={permissions.canManageVault}
              isAdmin={isAdmin}
              deleteRequests={deleteRequests}
              onPreview={setPreviewTarget}
              onRequestDelete={(target) => setDeleteRequestTarget(target)}
            />
          )}

          {activeView === 'trash' && (
            <RecycleBinView
              uid={user.uid}
              workspaceOwnerId={workspaceOwnerId}
              actor={actor}
              memberIds={activeMemberIds}
              items={recycleBinItems}
              tenders={tenders}
              isAdmin={isAdmin}
              deleteRequests={deleteRequests}
              onApproveDeleteRequest={handleApproveDeleteRequest}
              onRejectDeleteRequest={handleRejectDeleteRequest}
              onPreview={setPreviewTarget}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              uid={user.uid}
              workspaceOwnerId={workspaceOwnerId}
              memberIds={activeMemberIds}
              canManageSettings={permissions.canManageSettings}
              userEmail={user.email || ''}
              profile={companyProfile}
              tenders={tenders}
              companyVault={companyVault}
              notificationPrefs={notificationPrefs}
              notificationPermission={notificationPermission}
              onUpdateNotificationPrefs={handleUpdateNotificationPrefs}
              onUpdatePermission={setNotificationPermission}
              onTriggerImmediateCheck={checkAndTriggerMorningAlerts}
            />
          )}

          {activeView === 'team' && (
            <TeamDirectoryView
              members={
                workspaceMembers.length > 0 || !isAdmin
                  ? workspaceMembers
                  : workspaceUsers
                      .filter(
                        (u) =>
                          u.workspaceOwnerId === workspaceOwnerId ||
                          u.uid === workspaceOwnerId
                      )
                      .map((u) => ({
                        uid: u.uid,
                        ownerId: workspaceOwnerId,
                        displayName: u.displayName || 'Kullanıcı',
                        department: u.department || '',
                        role: u.role,
                        status: u.status,
                      }))
              }
              currentUid={user.uid}
              isAdmin={isAdmin}
              onOpenUsersAdmin={() => setActiveView('users')}
            />
          )}

          {activeView === 'users' && isAdmin && (
            <UserManagementView
              currentUser={userAuth}
              workspaceOwnerId={workspaceOwnerId}
              users={workspaceUsers}
              invites={userInvites}
              onSyncWorkspace={handleSyncWorkspace}
            />
          )}
        </>
      )}

      <TenderFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        existingTenders={tenders}
        editingTender={editingTender}
        initialDate={formInitialDate}
        onSubmit={handleSaveTender}
      />

      <BidProductFormModal
        open={productFormOpen}
        onClose={() => {
          setProductFormOpen(false);
          setProductPrefill(null);
        }}
        tenders={tenders}
        accountingCompanies={accountingCompanies}
        existingProducts={bidProducts}
        editingProduct={editingProduct}
        defaultTenderId={productDefaultTenderId}
        prefillValues={productPrefill}
        onSubmit={handleSaveProduct}
      />

      <AccountingCompanyModal
        open={accountingCompanyModalOpen}
        onClose={() => {
          setAccountingCompanyModalOpen(false);
          setEditingAccountingCompany(null);
          setAccountingCompanyInitialName('');
        }}
        editingCompany={editingAccountingCompany}
        initialName={accountingCompanyInitialName}
        onSubmit={handleSaveAccountingCompany}
      />

      <AccountingEntryModal
        open={accountingEntryModalOpen}
        onClose={() => {
          setAccountingEntryModalOpen(false);
          setEditingAccountingEntry(null);
          setAccountingEntryPrefill(null);
        }}
        companies={accountingCompanies}
        accounts={accountingAccounts}
        bidProducts={bidProducts}
        tenders={tenders}
        editingEntry={editingAccountingEntry}
        prefillValues={accountingEntryPrefill}
        canAlsoCreateProduct={permissions.canManageProducts}
        onSubmit={handleSaveAccountingEntry}
      />

      <AccountingChequeModal
        open={accountingChequeModalOpen}
        onClose={() => {
          setAccountingChequeModalOpen(false);
          setEditingAccountingCheque(null);
          setAccountingChequePrefill(null);
        }}
        companies={accountingCompanies}
        bidProducts={bidProducts}
        tenders={tenders}
        editingCheque={editingAccountingCheque}
        prefillValues={accountingChequePrefill}
        onSubmit={handleSaveAccountingCheque}
      />

      <TenderDetailDrawer
        uid={user.uid}
        workspaceOwnerId={workspaceOwnerId}
        actor={actor}
        memberIds={activeMemberIds}
        permissions={permissions}
        tender={selectedDetailTender}
        companyName={companyProfile?.companyName}
        companyVault={companyVault}
        bidProducts={bidProducts}
        canManageAccounting={canManageAccounting}
        canViewProjects={canViewProjects}
        isAdmin={isAdmin}
        deleteRequests={deleteRequests}
        onRequestDelete={(target) => setDeleteRequestTarget(target)}
        linkedProject={
          selectedDetailTender && canViewProjects
            ? projects.find((p) => p.tenderId === selectedDetailTender.id) || null
            : null
        }
        onOpenProject={handleOpenProjectFromTender}
        onOpenPricing={handleOpenPricing}
        onOpenOutcomeModal={handleOpenOutcomeModal}
        onOpenVault={() => {
          setDetailTenderId(null);
          setActiveView('vault');
        }}
        disableEscClose={Boolean(
          detailProductId ||
            detailProjectId ||
            detailQuoteId ||
            detailAccountingEntryId ||
            detailAccountingChequeId ||
            quickPayEntry ||
            previewTarget ||
            formOpen ||
            outcomeModalState.open ||
            auditModalOpen ||
            deleteRequestTarget ||
            quoteFormOpen ||
            productFormOpen ||
            projectFormOpen ||
            projectTxModalOpen ||
            accountingCompanyModalOpen ||
            accountingEntryModalOpen ||
            accountingChequeModalOpen
        )}
        onClose={() => {
          setDetailTenderId(null);
          clearDetailUrlParamIfMatching('tender');
        }}
        onEdit={handleOpenEditTender}
        onDelete={handleDeleteTender}
        onOpenTenderDay={handleOpenTenderDay}
        onPreview={setPreviewTarget}
        onNewBidProduct={(tenderId, prefill) => handleOpenNewProduct(tenderId, prefill)}
        onViewBidProduct={(product) => setDetailProductId(product.id)}
        onEditBidProduct={handleOpenEditProduct}
        onDeleteBidProduct={handleDeleteProduct}
        onDuplicateBidProductForNewCompany={handleDuplicateProductForNewCompany}
        onCreateAccountingFromProduct={handleCreateAccountingFromProduct}
      />

      <TenderOutcomeModal
        open={outcomeModalState.open}
        tender={outcomeModalState.tender}
        presetStatus={outcomeModalState.presetStatus}
        onClose={() =>
          setOutcomeModalState({ open: false, tender: null, presetStatus: null })
        }
        onSubmit={handleSaveTenderOutcome}
      />

      <AuditLogModal
        open={auditModalOpen}
        logs={workspaceAuditLogs}
        onClose={() => setAuditModalOpen(false)}
        onOpenTender={(tenderId) => {
          setAuditModalOpen(false);
          setDetailTenderId(tenderId);
        }}
      />

      <DeleteRequestModal
        open={Boolean(deleteRequestTarget)}
        target={deleteRequestTarget}
        onClose={() => setDeleteRequestTarget(null)}
        onSubmit={handleSubmitDeleteRequest}
      />

      <BidProductDetailModal
        product={selectedDetailProduct}
        allProducts={bidProducts}
        tenders={tenders}
        currentUid={user.uid}
        isAdmin={isAdmin}
        canManage={permissions.canManageProducts}
        canManageAccounting={canManageAccounting}
        onClose={() => {
          setDetailProductId(null);
          clearDetailUrlParamIfMatching('product');
        }}
        onEdit={handleOpenEditProduct}
        onDelete={handleDeleteProduct}
        onSelectTenderId={(id) => setDetailTenderId(id)}
        onSelectProduct={(p) => setDetailProductId(p.id)}
        onDuplicateForNewCompany={handleDuplicateProductForNewCompany}
        onCreateAccountingEntry={handleCreateAccountingFromProduct}
      />

      <AccountingEntryDetailModal
        entry={selectedDetailAccountingEntry}
        companies={accountingCompanies}
        tenders={tenders}
        currentUid={user.uid}
        isAdmin={isAdmin}
        canManage={canManageAccounting}
        onClose={() => {
          setDetailAccountingEntryId(null);
          clearDetailUrlParamIfMatching('accounting');
        }}
        onEdit={handleOpenEditAccountingEntry}
        onQuickPay={(entry) => setQuickPayEntry(entry)}
        onMarkPaid={handleMarkAccountingEntryPaid}
        onDelete={handleDeleteAccountingEntry}
        onSelectTenderId={(id) => setDetailTenderId(id)}
      />

      <AccountingQuickPayModal
        entry={quickPayEntry}
        accounts={accountingAccounts}
        onClose={() => setQuickPayEntry(null)}
        onSubmit={handleQuickPayAccountingEntrySubmit}
      />

      <AccountingChequeDetailModal
        cheque={selectedDetailAccountingCheque}
        companies={accountingCompanies}
        tenders={tenders}
        currentUid={user.uid}
        isAdmin={isAdmin}
        canManage={canManageAccounting}
        onClose={() => {
          setDetailAccountingChequeId(null);
          clearDetailUrlParamIfMatching('cheque');
        }}
        onEdit={handleOpenEditAccountingCheque}
        onUpdateStatus={handleUpdateAccountingChequeStatus}
        onDelete={handleDeleteAccountingCheque}
        onSelectTenderId={(id) => setDetailTenderId(id)}
      />

      <SalesQuoteFormModal
        open={quoteFormOpen}
        onClose={() => {
          setQuoteFormOpen(false);
          setEditingQuote(null);
        }}
        existingQuotes={salesQuotes}
        editingQuote={editingQuote}
        defaultDocType={quoteDefaultDocType}
        companies={accountingCompanies}
        bidProducts={bidProducts}
        onSubmit={handleSaveQuote}
      />

      <SalesQuoteDetailModal
        quote={selectedDetailQuote}
        companyProfile={companyProfile}
        currentUid={user.uid}
        isAdmin={isAdmin}
        canManageQuotes={canManageQuotes}
        canViewProjects={canViewProjects}
        disableEscClose={Boolean(quoteFormOpen || projectFormOpen || detailProjectId)}
        onClose={() => {
          setDetailQuoteId(null);
          clearDetailUrlParamIfMatching('quote');
        }}
        onEdit={handleOpenEditQuote}
        onUpdateStatus={handleUpdateQuoteStatus}
        onDelete={handleDeleteQuote}
        onConvertToProject={handleConvertQuoteToProject}
        onOpenLinkedProject={handleOpenProjectFromQuote}
      />

      <ProjectFormModal
        open={canViewProjects && projectFormOpen}
        onClose={() => {
          setProjectFormOpen(false);
          setEditingProject(null);
          setProjectDefaultTenderId('');
          setProjectDefaultQuoteId('');
        }}
        tenders={tenders}
        salesQuotes={salesQuotes}
        existingProjects={projects}
        editingProject={editingProject}
        defaultTenderId={projectDefaultTenderId}
        defaultQuoteId={projectDefaultQuoteId}
        currentUid={user.uid}
        currentEmail={actor.email}
        currentDisplayName={actor.displayName}
        isAdmin={isAdmin}
        workspaceUsers={workspaceUsers}
        onSubmit={handleSaveProject}
      />

      <ProjectTransactionModal
        open={canViewProjects && projectTxModalOpen}
        onClose={() => {
          setProjectTxModalOpen(false);
          setEditingProjectTx(null);
          setProjectTxPrefill(null);
        }}
        projects={isAdmin ? projects : projects.filter((p) => isProjectManager(p, user.uid))}
        companies={accountingCompanies}
        bidProducts={bidProducts}
        editingTx={editingProjectTx}
        prefillValues={projectTxPrefill}
        canAlsoCreateAccountingEntry={canManageAccounting}
        onSubmit={handleSaveProjectTx}
      />

      <ProjectDetailModal
        project={selectedDetailProject}
        transactions={projectTransactions}
        tenders={tenders}
        salesQuotes={salesQuotes}
        currentUid={user.uid}
        isAdmin={isAdmin}
        workspaceUsers={workspaceUsers}
        disableEscClose={Boolean(
          projectFormOpen ||
            projectTxModalOpen ||
            detailTenderId ||
            detailQuoteId ||
            previewTarget
        )}
        onClose={() => {
          setDetailProjectId(null);
          clearDetailUrlParamIfMatching('project');
        }}
        onEditProject={handleOpenEditProject}
        onDeleteProject={handleDeleteProject}
        onReassignManagers={handleReassignProjectManagers}
        onNewTransaction={handleOpenNewProjectTx}
        onEditTransaction={handleOpenEditProjectTx}
        onMarkTransactionPaid={handleMarkProjectTxPaid}
        onDeleteTransaction={handleDeleteProjectTx}
        onSelectTenderId={(id) => setDetailTenderId(id)}
        onSelectQuoteId={(id) => setDetailQuoteId(id)}
      />

      <DocumentPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </AppShell>
  );
}
