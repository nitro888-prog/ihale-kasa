import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const firebaseTargetInfo = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
} as const;
export const FIRESTORE_QUOTA_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
export const FIRESTORE_PRICING_URL = 'https://firebase.google.com/pricing#cloud-firestore';

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const haystack = `${code} ${msg}`.toLowerCase();
  return (
    haystack.includes('resource-exhausted') ||
    haystack.includes('resource_exhausted') ||
    haystack.includes('quota exceeded') ||
    haystack.includes('quota limit exceeded') ||
    haystack.includes('free daily write units') ||
    haystack.includes('free daily read units') ||
    haystack.includes('free tier database')
  );
}

type QuotaListener = (detail: { message: string }) => void;
const quotaListeners = new Set<QuotaListener>();
let lastQuotaMessage: string | null = null;

export function subscribeFirestoreQuotaExceeded(listener: QuotaListener): () => void {
  quotaListeners.add(listener);
  if (lastQuotaMessage) {
    listener({ message: lastQuotaMessage });
  }
  return () => {
    quotaListeners.delete(listener);
  };
}

function notifyQuotaExceeded(message: string) {
  lastQuotaMessage = message;
  for (const listener of quotaListeners) {
    try {
      listener({ message });
    } catch {
      // Ignore listener failure
    }
  }
}

export async function getAuthBearerHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Bu işlem için aktif kullanıcı oturumu gereklidir. Lütfen yeniden giriş yapın.');
  }
  const token = await currentUser.getIdToken(forceRefresh);
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  diagnostics?: Record<string, unknown>;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  diagnostics?: Record<string, unknown>
): never {
  const errorMsg = error instanceof Error ? error.message : String(error);
  if (isQuotaExceededError(error)) {
    notifyQuotaExceeded(errorMsg);
  }
  const errInfo: FirestoreErrorInfo = {
    error: errorMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
    ...(diagnostics ? { diagnostics } : {}),
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      notifyQuotaExceeded(error instanceof Error ? error.message : String(error));
    } else if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase bağlantısı kurulamadı. Lütfen yapılandırmayı kontrol edin.');
    }
  }
}

testConnection();
