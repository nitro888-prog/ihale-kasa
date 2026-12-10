import {
  COMPANY_VAULT_CATEGORY_LABELS,
  CompanyVaultDocument,
  STATUS_LABELS,
  Tender,
} from '../types/tender';
import {
  formatCurrency,
  formatTurkishDate,
  getDaysDifference,
  getTodayDateStr,
  isTenderActivelyUpcoming,
  isTenderOverdue,
} from './trackingAndCalendar';

export interface NotificationPrefs {
  enabled: boolean;
  morningTime: string; // HH:mm e.g. '08:00'
}

const DEFAULT_PREFS: NotificationPrefs = {
  enabled: true,
  morningTime: '08:00',
};

function getPrefsKey(uid: string): string {
  return `ihalekasa_notif_prefs_${uid}`;
}

function getNotifiedKey(uid: string, tenderId: string, tenderDate: string): string {
  return `ihalekasa_morning_alert_${uid}_${tenderId}_${tenderDate}`;
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const baseUrl = import.meta.env.BASE_URL || '/ihale/';
    const swUrl = `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}sw.js`;
    const reg = await navigator.serviceWorker.register(swUrl, {
      scope: baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
    });
    return reg;
  } catch {
    return null;
  }
}

export function loadNotificationPrefs(uid: string): NotificationPrefs {
  try {
    const raw = localStorage.getItem(getPrefsKey(uid));
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      morningTime:
        typeof parsed.morningTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.morningTime)
          ? parsed.morningTime
          : '08:00',
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(uid: string, prefs: NotificationPrefs): void {
  try {
    localStorage.setItem(getPrefsKey(uid), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function hasNotifiedTenderMorning(
  uid: string,
  tenderId: string,
  tenderDate: string
): boolean {
  try {
    return localStorage.getItem(getNotifiedKey(uid, tenderId, tenderDate)) === '1';
  } catch {
    return false;
  }
}

export function markNotifiedTenderMorning(
  uid: string,
  tenderId: string,
  tenderDate: string
): void {
  try {
    localStorage.setItem(getNotifiedKey(uid, tenderId, tenderDate), '1');
  } catch {
    // Ignore storage errors
  }
}

export function clearNotifiedTenderMorningForToday(uid: string, tenders: Tender[]): void {
  const today = getTodayDateStr();
  try {
    for (const t of tenders) {
      if (t.tenderDate === today) {
        localStorage.removeItem(getNotifiedKey(uid, t.id, t.tenderDate));
      }
    }
  } catch {
    // Ignore
  }
}

function parseMinutes(hhmm: string): number {
  const [hh, mm] = (hhmm || '08:00').split(':').map(Number);
  return (hh || 8) * 60 + (mm || 0);
}

function isClosedTenderStatus(status: Tender['status']): boolean {
  return (
    status === 'iptal' ||
    status === 'sonuclandi' ||
    status === 'kazanildi' ||
    status === 'kaybedildi'
  );
}

/**
 * Son teslim / ihale günü sabahı tetiklenmesi gereken ve henüz bildirilmemiş ihaleleri döndürür.
 */
export function getDueMorningAlerts(
  uid: string,
  tenders: Tender[],
  prefs: NotificationPrefs,
  now: Date = new Date()
): Tender[] {
  if (!prefs.enabled) return [];
  const todayStr = getTodayDateStr();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = parseMinutes(prefs.morningTime);

  if (nowMinutes < targetMinutes) {
    return [];
  }

  return tenders.filter(
    (t) =>
      t.tenderDate === todayStr &&
      !isClosedTenderStatus(t.status) &&
      !hasNotifiedTenderMorning(uid, t.id, t.tenderDate)
  );
}

/**
 * Bir sonraki yaklaşan ihalenin sabah bildirim zamanına kalan süreyi (ms) hesaplar.
 */
export function getNextMorningTriggerDelayMs(
  uid: string,
  tenders: Tender[],
  prefs: NotificationPrefs,
  now: Date = new Date()
): number | null {
  if (!prefs.enabled) return null;
  const todayStr = getTodayDateStr();
  const [hh, mm] = (prefs.morningTime || '08:00').split(':').map(Number);

  let earliestMs: number | null = null;
  for (const t of tenders) {
    if (isClosedTenderStatus(t.status)) continue;
    if (t.tenderDate < todayStr) continue;
    if (hasNotifiedTenderMorning(uid, t.id, t.tenderDate)) continue;

    const [y, m, d] = t.tenderDate.split('-').map(Number);
    const triggerAt = new Date(y, (m || 1) - 1, d || 1, hh || 8, mm || 0, 0, 0);
    const diff = Math.max(0, triggerAt.getTime() - now.getTime());
    if (earliestMs === null || diff < earliestMs) {
      earliestMs = diff;
    }
  }

  if (earliestMs === null) return null;
  // Cap setTimeout under 24h (86,400,000 ms) so long-future tenders re-check safely
  return Math.min(earliestMs, 12 * 60 * 60 * 1000);
}

function showViaServiceWorker(
  title: string,
  options: NotificationOptions & { data?: { url?: string } }
): boolean {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  navigator.serviceWorker.ready
    .then((reg) => reg.showNotification(title, options))
    .catch(() => {
      // Fallback handled on caller when needed
    });
  return true;
}

export function dispatchBrowserNotification(
  tender: Tender,
  onClick?: (tenderId: string) => void
): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }
  const title = `İhale Günü Hatırlatması · ${tender.trackingCode}`;
  const baseUrl = import.meta.env.BASE_URL || '/ihale/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const deepUrl = `${normalizedBase}?detail=tender&id=${encodeURIComponent(tender.id)}`;
  const body = `${tender.title} — ${tender.authority} (Saat ${tender.tenderTime})`;
  const tag = `ihalekasa-${tender.id}-${tender.tenderDate}`;

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
      showViaServiceWorker(title, {
        body,
        tag,
        requireInteraction: true,
        data: { url: deepUrl },
      });
      return true;
    }
    const notification = new Notification(title, {
      body,
      tag,
      requireInteraction: true,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      if (onClick) onClick(tender.id);
      notification.close();
    };
    return true;
  } catch {
    return showViaServiceWorker(title, {
      body,
      tag,
      requireInteraction: true,
      data: { url: deepUrl },
    });
  }
}

export function dispatchTestBrowserNotification(sampleTender?: Tender): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }
  const title = sampleTender
    ? `Test Bildirimi · ${sampleTender.trackingCode}`
    : 'İhaleKasa · Sabah Bildirimi Testi';
  const body = sampleTender
    ? `${sampleTender.title} ihalesi için sabah hatırlatması aktif.`
    : 'İhale günü sabah saatinde tarayıcı bildirimleriniz bu şekilde görüntülenecektir.';
  const baseUrl = import.meta.env.BASE_URL || '/ihale/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const deepUrl = sampleTender
    ? `${normalizedBase}?detail=tender&id=${encodeURIComponent(sampleTender.id)}`
    : normalizedBase;

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
      showViaServiceWorker(title, {
        body,
        tag: 'ihalekasa-test-notification',
        data: { url: deepUrl },
      });
      return true;
    }
    const notification = new Notification(title, {
      body,
      tag: 'ihalekasa-test-notification',
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      notification.close();
    };
    return true;
  } catch {
    return showViaServiceWorker(title, {
      body,
      tag: 'ihalekasa-test-notification',
      data: { url: deepUrl },
    });
  }
}

export interface ReminderDigest {
  upcomingTenders: Tender[];
  overdueTenders: Tender[];
  expiringDocs: Array<{ doc: CompanyVaultDocument; daysRemaining: number }>;
  subject: string;
  textBody: string;
  htmlBody: string;
  whatsappText: string;
}

function escapeHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildReminderDigest(
  tenders: Tender[],
  companyVault: CompanyVaultDocument[],
  companyName = 'Kurumsal Çalışma Alanı',
  leadDays = 3
): ReminderDigest {
  const safeLeadDays = Math.max(0, Math.min(30, Number.isFinite(leadDays) ? leadDays : 3));
  const todayStr = getTodayDateStr();

  const upcomingTenders = tenders
    .filter((t) => {
      if (!isTenderActivelyUpcoming(t, todayStr)) return false;
      const diff = getDaysDifference(t.tenderDate);
      return diff >= 0 && diff <= safeLeadDays;
    })
    .sort((a, b) => a.tenderDate.localeCompare(b.tenderDate));

  const overdueTenders = tenders
    .filter((t) => isTenderOverdue(t, todayStr))
    .sort((a, b) => a.tenderDate.localeCompare(b.tenderDate));

  const expiringDocs = companyVault
    .filter((doc) => Boolean(doc.expiryDate))
    .map((doc) => ({
      doc,
      daysRemaining: getDaysDifference(doc.expiryDate),
    }))
    .filter((item) => item.daysRemaining <= 30)
    .sort((a, b) => a.daysRemaining - b.daysRemaining);

  const firm = (companyName || 'İhaleKasa').trim();
  const subject = `[İhaleKasa · ${firm}] Günlük Hatırlatma: ${upcomingTenders.length} Yaklaşan İhale, ${overdueTenders.length} Sonuç Bekleyen, ${expiringDocs.length} Evrak Uyarısı`;

  const lines: string[] = [
    `${firm} — İhale ve Evrak Hatırlatma Özeti (${formatTurkishDate(todayStr)})`,
    '',
  ];

  lines.push(`1) YAKLAŞAN İHALELER (Önümüzdeki ${safeLeadDays} gün: ${upcomingTenders.length})`);
  if (upcomingTenders.length === 0) {
    lines.push('   - Önümüzdeki günlerde yaklaşan açık ihale bulunmuyor.');
  } else {
    for (const t of upcomingTenders) {
      const diff = getDaysDifference(t.tenderDate);
      const dayBadge = diff === 0 ? 'BUGÜN' : diff === 1 ? 'YARIN' : `${diff} gün kaldı`;
      lines.push(
        `   - [${t.trackingCode}] ${t.title} | ${t.authority} | ${formatTurkishDate(t.tenderDate)} ${t.tenderTime} (${dayBadge}) | Durum: ${STATUS_LABELS[t.status]} | Yaklaşık: ${formatCurrency(t.estimatedAmount, t.currency)}`
      );
    }
  }
  lines.push('');

  lines.push(`2) SÜRESİ GEÇEN · SONUÇ BEKLEYEN İHALELER (${overdueTenders.length})`);
  if (overdueTenders.length === 0) {
    lines.push('   - Sonuç girişi bekleyen geçmiş ihale yok.');
  } else {
    for (const t of overdueTenders) {
      lines.push(
        `   - [${t.trackingCode}] ${t.title} | ${t.authority} | İhale Tarihi: ${formatTurkishDate(t.tenderDate)}`
      );
    }
  }
  lines.push('');

  lines.push(`3) SÜRESİ DOLMUŞ / 30 GÜN İÇİNDE DOLACAK KURUMSAL EVRAKLAR (${expiringDocs.length})`);
  if (expiringDocs.length === 0) {
    lines.push('   - Süresi yaklaşan sabit firma evrakı bulunmuyor.');
  } else {
    for (const { doc, daysRemaining } of expiringDocs) {
      const statusText =
        daysRemaining < 0
          ? `${Math.abs(daysRemaining)} GÜN ÖNCE SÜRESİ DOLDU`
          : daysRemaining === 0
          ? 'BUGÜN SON GÜN'
          : `${daysRemaining} gün kaldı`;
      lines.push(
        `   - ${doc.name} (${COMPANY_VAULT_CATEGORY_LABELS[doc.category]}) | Bitiş: ${formatTurkishDate(doc.expiryDate)} (${statusText})`
      );
    }
  }

  const textBody = lines.join('\n');

  const waLines: string[] = [
    `*${firm} · İhaleKasa Hatırlatma* (${formatTurkishDate(todayStr)})`,
    `• Yaklaşan (${safeLeadDays} gün): *${upcomingTenders.length}*`,
    `• Sonuç Bekleyen: *${overdueTenders.length}*`,
    `• Süresi Kritik Evrak: *${expiringDocs.length}*`,
  ];
  if (upcomingTenders.length > 0) {
    waLines.push('', '*Yaklaşan İhaleler:*');
    for (const t of upcomingTenders.slice(0, 6)) {
      waLines.push(
        `- ${t.trackingCode} · ${t.title} (${formatTurkishDate(t.tenderDate)} ${t.tenderTime})`
      );
    }
  }
  if (overdueTenders.length > 0) {
    waLines.push('', '*Sonuç Bekleyenler:*');
    for (const t of overdueTenders.slice(0, 5)) {
      waLines.push(`- ${t.trackingCode} · ${t.title} (${formatTurkishDate(t.tenderDate)})`);
    }
  }
  if (expiringDocs.length > 0) {
    waLines.push('', '*Evrak Uyarıları:*');
    for (const { doc, daysRemaining } of expiringDocs.slice(0, 5)) {
      const msg = daysRemaining < 0 ? 'Süresi Doldu' : `${daysRemaining} gün kaldı`;
      waLines.push(`- ${doc.name}: ${formatTurkishDate(doc.expiryDate)} (${msg})`);
    }
  }
  const whatsappText = waLines.join('\n');

  const htmlBody = `
    <div style="font-family:Arial,Helvetica,sans-serif;color:#0B2239;max-width:680px;margin:0 auto;padding:20px;border:1px solid #DCE3EC;border-radius:10px;">
      <h2 style="margin:0 0 8px 0;font-size:18px;color:#0B2239;">${escapeHtml(firm)} — Günlük İhale ve Evrak Hatırlatması</h2>
      <p style="margin:0 0 18px 0;font-size:13px;color:#4E5D6C;">Tarih: ${escapeHtml(formatTurkishDate(todayStr))}</p>

      <h3 style="margin:16px 0 6px 0;font-size:14px;color:#0066B3;">Yaklaşan İhaleler (Önümüzdeki ${safeLeadDays} Gün: ${upcomingTenders.length})</h3>
      ${
        upcomingTenders.length === 0
          ? '<p style="font-size:13px;color:#4E5D6C;">Önümüzdeki günlerde yaklaşan açık ihale bulunmuyor.</p>'
          : `<ul style="padding-left:18px;font-size:13px;line-height:1.5;">${upcomingTenders
              .map(
                (t) =>
                  `<li><strong>${escapeHtml(t.trackingCode)}</strong> — ${escapeHtml(t.title)} (${escapeHtml(t.authority)}) · ${escapeHtml(formatTurkishDate(t.tenderDate))} ${escapeHtml(t.tenderTime)}</li>`
              )
              .join('')}</ul>`
      }

      <h3 style="margin:16px 0 6px 0;font-size:14px;color:#B45309;">Süresi Geçen · Sonuç Bekleyen İhaleler (${overdueTenders.length})</h3>
      ${
        overdueTenders.length === 0
          ? '<p style="font-size:13px;color:#4E5D6C;">Sonuç girişi bekleyen geçmiş ihale yok.</p>'
          : `<ul style="padding-left:18px;font-size:13px;line-height:1.5;">${overdueTenders
              .map(
                (t) =>
                  `<li><strong>${escapeHtml(t.trackingCode)}</strong> — ${escapeHtml(t.title)} (İhale Tarihi: ${escapeHtml(formatTurkishDate(t.tenderDate))})</li>`
              )
              .join('')}</ul>`
      }

      <h3 style="margin:16px 0 6px 0;font-size:14px;color:#B91C1C;">Kurumsal Evrak Geçerlilik Uyarıları (${expiringDocs.length})</h3>
      ${
        expiringDocs.length === 0
          ? '<p style="font-size:13px;color:#4E5D6C;">Süresi yaklaşan sabit firma evrakı bulunmuyor.</p>'
          : `<ul style="padding-left:18px;font-size:13px;line-height:1.5;">${expiringDocs
              .map(({ doc, daysRemaining }) => {
                const badge =
                  daysRemaining < 0
                    ? `${Math.abs(daysRemaining)} gün önce süresi doldu`
                    : daysRemaining === 0
                    ? 'Bugün son gün'
                    : `${daysRemaining} gün kaldı`;
                return `<li><strong>${escapeHtml(doc.name)}</strong> (${escapeHtml(COMPANY_VAULT_CATEGORY_LABELS[doc.category])}) — Bitiş: ${escapeHtml(formatTurkishDate(doc.expiryDate))} (${escapeHtml(badge)})</li>`;
              })
              .join('')}</ul>`
      }
    </div>
  `.trim();

  return {
    upcomingTenders,
    overdueTenders,
    expiringDocs,
    subject,
    textBody,
    htmlBody,
    whatsappText,
  };
}

export function buildGmailComposeUrl(
  emailsRaw: string,
  subject: string,
  body: string
): string {
  const recipients = (emailsRaw || '')
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter((e) => e.includes('@'))
    .join(',');
  return `mailto:${encodeURIComponent(recipients)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function buildWhatsAppShareUrl(phoneRaw: string, text: string): string {
  let digits = (phoneRaw || '').replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('05')) {
    digits = `9${digits}`;
  } else if (digits.length === 10 && digits.startsWith('5')) {
    digits = `90${digits}`;
  }
  const encoded = encodeURIComponent(text);
  return digits.length >= 10
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
}

