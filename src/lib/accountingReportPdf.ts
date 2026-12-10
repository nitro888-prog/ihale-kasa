import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { formatCurrency, formatTurkishDate, getTodayDateStr } from './trackingAndCalendar';
import {
  ACCOUNTING_CHEQUE_DIRECTION_LABELS,
  ACCOUNTING_CHEQUE_STATUS_LABELS,
  ACCOUNTING_COMPANY_TYPE_LABELS,
  ACCOUNTING_ENTRY_TYPE_LABELS,
  ACCOUNTING_PAYMENT_STATUS_LABELS,
  AccountingCheque,
  AccountingCompany,
  AccountingEntry,
  CurrencyCode,
} from '../types/tender';
import { getTiniatechLogoDataUrl } from './logoAsset';
import { buildFilteredStatementBucket, computeCompanyStatement } from './accountingUtils';
import { trEquals } from './turkishSearch';

interface PdfMakeModule {
  createPdf: (docDefinition: TDocumentDefinitions) => {
    getBlob: () => Promise<Blob>;
  };
  addVirtualFileSystem: (vfs: Record<string, string>) => void;
}

let pdfMakeReadyPromise: Promise<PdfMakeModule> | null = null;

async function getPdfMake(): Promise<PdfMakeModule> {
  if (!pdfMakeReadyPromise) {
    pdfMakeReadyPromise = (async () => {
      const [pdfMakeMod, vfsFontsMod] = await Promise.all([
        import('pdfmake/build/pdfmake'),
        import('pdfmake/build/vfs_fonts'),
      ]);

      let pdfMakeCandidate: unknown =
        (pdfMakeMod as unknown as { default?: unknown }).default ?? pdfMakeMod;
      if (
        pdfMakeCandidate &&
        typeof (pdfMakeCandidate as PdfMakeModule).createPdf !== 'function' &&
        (pdfMakeCandidate as { default?: unknown }).default
      ) {
        pdfMakeCandidate = (pdfMakeCandidate as { default?: unknown }).default;
      }

      const pdfMakeInstance = pdfMakeCandidate as PdfMakeModule;
      if (!pdfMakeInstance || typeof pdfMakeInstance.createPdf !== 'function') {
        throw new Error('PDF oluşturma motoru başlatılamadı.');
      }

      let vfsCandidate: unknown =
        (vfsFontsMod as unknown as { default?: unknown }).default ?? vfsFontsMod;
      if (
        vfsCandidate &&
        typeof vfsCandidate === 'object' &&
        !('Roboto-Regular.ttf' in (vfsCandidate as Record<string, unknown>))
      ) {
        const nested = vfsCandidate as {
          default?: unknown;
          vfs?: unknown;
          pdfMake?: { vfs?: unknown };
        };
        vfsCandidate = nested.default ?? nested.vfs ?? nested.pdfMake?.vfs ?? vfsCandidate;
      }

      const vfsData = vfsCandidate as Record<string, string> | undefined;
      if (typeof pdfMakeInstance.addVirtualFileSystem === 'function' && vfsData) {
        pdfMakeInstance.addVirtualFileSystem(vfsData);
      }

      return pdfMakeInstance;
    })().catch((err) => {
      pdfMakeReadyPromise = null;
      throw err;
    });
  }
  return pdfMakeReadyPromise;
}

function sanitizeFileName(raw: string): string {
  return (raw || 'Rapor')
    .replace(/İ/g, 'I')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'G')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'U')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 'S')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'O')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'C')
    .replace(/ç/g, 'c')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

export interface AccountingPdfSummaryItem {
  label: string;
  value: string;
  accentColor?: string;
}

export interface AccountingPdfColumn {
  header: string;
  width: string | number;
  align?: 'left' | 'right' | 'center';
}

export async function downloadAccountingReportPdf(params: {
  companyName?: string;
  reportTitle: string;
  reportSubtitle: string;
  filterSummary: string[];
  summaryItems: AccountingPdfSummaryItem[];
  columns: AccountingPdfColumn[];
  rows: (string | { text: string; bold?: boolean; color?: string })[][];
  filePrefix: string;
}): Promise<void> {
  const {
    companyName,
    reportTitle,
    reportSubtitle,
    filterSummary,
    summaryItems,
    columns,
    rows,
    filePrefix,
  } = params;

  const [pdfMake, logoDataUrl] = await Promise.all([
    getPdfMake(),
    getTiniatechLogoDataUrl(),
  ]);
  const todayStr = getTodayDateStr();
  const orgTitle = (companyName || 'Tiniatech İhale Yönetim Sistemi').trim();

  const content: Content[] = [];

  // Kurumsal Başlık Bandı (TINIATECH Logolu Antet)
  const headerCells: TableCell[] = [];
  if (logoDataUrl) {
    headerCells.push({
      image: logoDataUrl,
      width: 72,
      alignment: 'center',
      fillColor: '#FFFFFF',
      margin: [10, 8, 10, 8],
    });
  }
  headerCells.push({
    stack: [
      {
        text: orgTitle.toUpperCase(),
        fontSize: 8.5,
        bold: true,
        color: '#7DD3FC',
        margin: [0, 0, 0, 2],
      },
      {
        text: reportTitle,
        fontSize: 15,
        bold: true,
        color: '#FFFFFF',
        margin: [0, 0, 0, 2],
      },
      {
        text: reportSubtitle,
        fontSize: 8.5,
        color: '#CBD5E1',
      },
    ],
    fillColor: '#0B2239',
    margin: [14, 10, 14, 10],
  });

  const accentRow: TableCell[] =
    headerCells.length === 2
      ? [
          { text: '', fillColor: '#00AEEF', margin: [0, 0, 0, 0] },
          { text: '', fillColor: '#007A53', margin: [0, 0, 0, 0] },
        ]
      : [{ text: '', fillColor: '#007A53', margin: [0, 0, 0, 0] }];

  content.push({
    table: {
      widths: logoDataUrl ? [96, '*'] : ['*'],
      body: [headerCells, accentRow],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 0.6 : 0),
      vLineWidth: (i: number) => (logoDataUrl && i === 0 ? 0.6 : 0),
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
      paddingTop: (i: number) => (i === 1 ? 1.5 : 0),
      paddingBottom: (i: number) => (i === 1 ? 1.5 : 0),
      paddingLeft: () => 0,
      paddingRight: () => 0,
    },
    margin: [0, 0, 0, 10],
  });

  // Filtre Bilgisi & Tarih
  content.push({
    columns: [
      {
        text:
          filterSummary.length > 0
            ? `Uygulanan Filtreler: ${filterSummary.join(' · ')}`
            : 'Uygulanan Filtreler: Tüm Kayıtlar',
        fontSize: 8,
        color: '#4E5D6C',
      },
      {
        text: `Rapor Tarihi: ${formatTurkishDate(todayStr)}`,
        fontSize: 8,
        bold: true,
        color: '#0B2239',
        alignment: 'right',
        width: 130,
      },
    ],
    margin: [0, 0, 0, 10],
  });

  // Özet Kart Şeridi
  if (summaryItems.length > 0) {
    content.push({
      table: {
        widths: summaryItems.map(() => '*'),
        body: [
          summaryItems.map((item) => ({
            stack: [
              { text: item.label, fontSize: 7.5, color: '#4E5D6C', margin: [0, 0, 0, 2] },
              {
                text: item.value,
                fontSize: 9.5,
                bold: true,
                color: item.accentColor || '#0B2239',
              },
            ],
            fillColor: '#F8FAFC',
            margin: [8, 6, 8, 6],
          })),
        ],
      },
      layout: {
        hLineWidth: () => 0.75,
        vLineWidth: () => 0.75,
        hLineColor: () => '#DCE3EC',
        vLineColor: () => '#DCE3EC',
      },
      margin: [0, 0, 0, 12],
    });
  }

  // Ana Tablo
  const headerRow: TableCell[] = columns.map((col) => ({
    text: col.header,
    style: 'tableHeader',
    alignment: col.align || 'left',
    margin: [5, 5, 5, 5],
  }));

  const bodyRows: TableCell[][] = rows.map((row, idx) =>
    row.map((cell, colIdx) => {
      const colAlign = columns[colIdx]?.align || 'left';
      const cellObj = typeof cell === 'string' ? { text: cell } : cell;
      return {
        text: cellObj.text,
        fontSize: 7.8,
        bold: Boolean(cellObj.bold),
        color: cellObj.color || '#0B2239',
        alignment: colAlign,
        fillColor: idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF',
        margin: [5, 4, 5, 4],
      };
    })
  );

  content.push({
    table: {
      headerRows: 1,
      widths: columns.map((c) => c.width),
      body: [headerRow, ...bodyRows],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 || i === 1 ? 1 : 0.5),
      vLineWidth: () => 0.4,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#E5E7EB',
    },
  });

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [24, 24, 24, 34],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 8.5,
      color: '#0B2239',
    },
    styles: {
      tableHeader: {
        fontSize: 7.8,
        bold: true,
        color: '#FFFFFF',
        fillColor: '#0B2239',
      },
    },
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        {
          text: `${orgTitle} · Tiniatech Ön Muhasebe Raporu`,
          fontSize: 7.5,
          color: '#4E5D6C',
          margin: [24, 10, 0, 0],
        },
        {
          text: `Sayfa ${currentPage} / ${pageCount}`,
          fontSize: 7.5,
          color: '#4E5D6C',
          alignment: 'right',
          margin: [0, 10, 24, 0],
        },
      ],
    }),
    content,
  };

  const createdPdf = pdfMake.createPdf(docDefinition);
  const blob = await createdPdf.getBlob();
  const safePrefix = sanitizeFileName(filePrefix);
  const filename = `${safePrefix}_${todayStr}.pdf`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatCurrencyBucketsCompact(
  buckets: Record<CurrencyCode, number>
): string {
  const curs: CurrencyCode[] = ['TRY', 'USD', 'EUR'];
  const active = curs.filter((c) => Math.abs(buckets[c]) > 0.001);
  if (active.length === 0) return formatCurrency(0, 'TRY');
  return active.map((c) => formatCurrency(buckets[c], c)).join(' | ');
}

export async function downloadCompanyStatementPdf(params: {
  ownCompanyName?: string;
  company: Partial<AccountingCompany> & { name: string };
  entries: AccountingEntry[];
  cheques: AccountingCheque[];
  currency: CurrencyCode;
  dateFrom?: string;
  dateTo?: string;
}): Promise<void> {
  const {
    ownCompanyName,
    company,
    entries,
    cheques,
    currency,
    dateFrom = '',
    dateTo = '',
  } = params;

  const [pdfMake, logoDataUrl] = await Promise.all([
    getPdfMake(),
    getTiniatechLogoDataUrl(),
  ]);

  const todayStr = getTodayDateStr();
  const orgTitle = (ownCompanyName || 'Tiniatech İhale Yönetim Sistemi').trim();
  const companyId = company.id || '';

  const statement = computeCompanyStatement(companyId, company.name, entries, cheques);
  const bucket = buildFilteredStatementBucket(statement, currency, dateFrom, dateTo);

  const relatedCheques = cheques
    .filter(
      (ch) =>
        ch.currency === currency &&
        ((companyId && ch.companyId === companyId) || trEquals(ch.companyName, company.name))
    )
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const periodLabel =
    dateFrom || dateTo
      ? `${dateFrom ? formatTurkishDate(dateFrom) : 'Başlangıç'} – ${
          dateTo ? formatTurkishDate(dateTo) : formatTurkishDate(todayStr)
        }`
      : 'Tüm Tarihler';

  const balanceDirectionText =
    bucket.closingBalance > 0.005
      ? 'Alacağımız'
      : bucket.closingBalance < -0.005
      ? 'Borcumuz'
      : 'Bakiyesiz / Kapalı';

  const balanceColor =
    bucket.closingBalance > 0.005
      ? '#007A53'
      : bucket.closingBalance < -0.005
      ? '#B91C1C'
      : '#0B2239';

  const content: Content[] = [];

  // Kurumsal Antet
  const headerCells: TableCell[] = [];
  if (logoDataUrl) {
    headerCells.push({
      image: logoDataUrl,
      width: 68,
      alignment: 'center',
      fillColor: '#FFFFFF',
      margin: [8, 8, 8, 8],
    });
  }
  headerCells.push({
    stack: [
      {
        text: orgTitle.toUpperCase(),
        fontSize: 8.5,
        bold: true,
        color: '#7DD3FC',
        margin: [0, 0, 0, 2],
      },
      {
        text: 'CARİ HESAP EKSTRESİ',
        fontSize: 15,
        bold: true,
        color: '#FFFFFF',
        margin: [0, 0, 0, 2],
      },
      {
        text: `${company.name} · ${currency} Hesap Hareketleri ve Bakiye Mutabakatı`,
        fontSize: 8.5,
        color: '#CBD5E1',
      },
    ],
    fillColor: '#0B2239',
    margin: [14, 10, 14, 10],
  });

  const accentRow: TableCell[] =
    headerCells.length === 2
      ? [
          { text: '', fillColor: '#00AEEF', margin: [0, 0, 0, 0] },
          { text: '', fillColor: '#007A53', margin: [0, 0, 0, 0] },
        ]
      : [{ text: '', fillColor: '#007A53', margin: [0, 0, 0, 0] }];

  content.push({
    table: {
      widths: logoDataUrl ? [88, '*'] : ['*'],
      body: [headerCells, accentRow],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 0.6 : 0),
      vLineWidth: (i: number) => (logoDataUrl && i === 0 ? 0.6 : 0),
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
      paddingTop: (i: number) => (i === 1 ? 1.5 : 0),
      paddingBottom: (i: number) => (i === 1 ? 1.5 : 0),
      paddingLeft: () => 0,
      paddingRight: () => 0,
    },
    margin: [0, 0, 0, 10],
  });

  // Cari Firma Kimlik & Ekstre Meta Bloğu
  const taxInfo = [
    company.taxOffice ? `V.D.: ${company.taxOffice}` : '',
    company.taxNumber ? `VKN/TCKN: ${company.taxNumber}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const contactInfo = [
    company.contactPerson ? `Yetkili: ${company.contactPerson}` : '',
    company.phone ? `Tel: ${company.phone}` : '',
    company.email ? company.email : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const leftInfoLines: Content[] = [
    {
      text: 'CARİ FİRMA BİLGİLERİ',
      fontSize: 7,
      bold: true,
      color: '#4E5D6C',
      margin: [0, 0, 0, 2],
    },
    { text: company.name, fontSize: 10.5, bold: true, color: '#0B2239' },
    {
      text: company.companyType
        ? ACCOUNTING_COMPANY_TYPE_LABELS[company.companyType]
        : 'Cari Hesap',
      fontSize: 8,
      color: '#0066B3',
      bold: true,
      margin: [0, 1, 0, 2],
    },
  ];
  if (taxInfo) {
    leftInfoLines.push({ text: taxInfo, fontSize: 8, color: '#4E5D6C' });
  }
  if (contactInfo) {
    leftInfoLines.push({ text: contactInfo, fontSize: 8, color: '#4E5D6C' });
  }
  if (company.iban) {
    leftInfoLines.push({
      text: `IBAN: ${company.iban}`,
      fontSize: 8,
      color: '#0B2239',
      margin: [0, 1, 0, 0],
    });
  }
  if (company.address) {
    leftInfoLines.push({
      text: company.address,
      fontSize: 7.5,
      color: '#4E5D6C',
      margin: [0, 1, 0, 0],
    });
  }

  content.push({
    table: {
      widths: ['*', 190],
      body: [
        [
          {
            stack: leftInfoLines,
            fillColor: '#F8FAFC',
            margin: [10, 8, 10, 8],
          },
          {
            stack: [
              {
                text: 'EKSTRE BİLGİLERİ',
                fontSize: 7,
                bold: true,
                color: '#4E5D6C',
                margin: [0, 0, 0, 4],
              },
              { text: `Dönem: ${periodLabel}`, fontSize: 8, color: '#0B2239', margin: [0, 0, 0, 2] },
              {
                text: `Para Birimi: ${currency}`,
                fontSize: 8,
                bold: true,
                color: '#0B2239',
                margin: [0, 0, 0, 2],
              },
              {
                text: `Düzenleme Tarihi: ${formatTurkishDate(todayStr)}`,
                fontSize: 8,
                color: '#0B2239',
                margin: [0, 0, 0, 2],
              },
              {
                text: `Hareket / Açık Belge: ${bucket.lines.length} satır · ${bucket.openInvoicesCount} açık fatura`,
                fontSize: 7.8,
                color: '#4E5D6C',
              },
            ],
            fillColor: '#F8FAFC',
            margin: [10, 8, 10, 8],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
    },
    margin: [0, 0, 0, 10],
  });

  // 4'lü Özet Kart Şeridi
  const summaryItems: AccountingPdfSummaryItem[] = [
    {
      label: 'Dönem Borç Toplamı',
      value: formatCurrency(bucket.totalDebit, currency),
      accentColor: '#0B2239',
    },
    {
      label: 'Dönem Alacak Toplamı',
      value: formatCurrency(bucket.totalCredit, currency),
      accentColor: '#007A53',
    },
    {
      label: `Net Bakiye (${balanceDirectionText})`,
      value: formatCurrency(Math.abs(bucket.closingBalance), currency),
      accentColor: balanceColor,
    },
    {
      label: 'Açık Çek Riski',
      value:
        bucket.openChequesCount > 0
          ? `${bucket.openChequesCount} adet · ${formatCurrency(bucket.openChequesAmount, currency)}`
          : 'Yok',
      accentColor: bucket.openChequesCount > 0 ? '#0066B3' : '#4E5D6C',
    },
  ];

  content.push({
    table: {
      widths: summaryItems.map(() => '*'),
      body: [
        summaryItems.map((item) => ({
          stack: [
            { text: item.label, fontSize: 7.3, color: '#4E5D6C', margin: [0, 0, 0, 2] },
            {
              text: item.value,
              fontSize: 9.5,
              bold: true,
              color: item.accentColor || '#0B2239',
            },
          ],
          fillColor: '#FFFFFF',
          margin: [8, 6, 8, 6],
        })),
      ],
    },
    layout: {
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
    },
    margin: [0, 0, 0, 12],
  });

  // Hesap Hareketleri Tablosu
  content.push({
    text: `HESAP HAREKETLERİ (${currency})`,
    fontSize: 9,
    bold: true,
    color: '#0B2239',
    margin: [0, 0, 0, 5],
  });

  const ledgerHeader: TableCell[] = [
    { text: 'Tarih', style: 'tableHeader', margin: [4, 5, 4, 5] },
    { text: 'İşlem Türü & Durum', style: 'tableHeader', margin: [4, 5, 4, 5] },
    { text: 'Belge No', style: 'tableHeader', margin: [4, 5, 4, 5] },
    { text: 'Açıklama', style: 'tableHeader', margin: [4, 5, 4, 5] },
    { text: 'Borç', style: 'tableHeader', alignment: 'right', margin: [4, 5, 4, 5] },
    { text: 'Alacak', style: 'tableHeader', alignment: 'right', margin: [4, 5, 4, 5] },
    { text: 'Bakiye', style: 'tableHeader', alignment: 'right', margin: [4, 5, 4, 5] },
  ];

  const ledgerRows: TableCell[][] = [];

  if (bucket.hasPriorActivity) {
    ledgerRows.push([
      {
        text: dateFrom ? formatTurkishDate(dateFrom) : '—',
        fontSize: 7.8,
        bold: true,
        color: '#4E5D6C',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
      {
        text: 'Dönem Öncesi Devir',
        fontSize: 7.8,
        bold: true,
        color: '#0B2239',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
      { text: '—', fontSize: 7.8, color: '#4E5D6C', fillColor: '#F3F6FA', margin: [4, 4, 4, 4] },
      {
        text: 'Seçilen başlangıç tarihinden önceki net devir bakiyesi',
        fontSize: 7.8,
        color: '#4E5D6C',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
      {
        text: bucket.openingBalance > 0 ? formatCurrency(bucket.openingBalance, currency) : '—',
        fontSize: 7.8,
        alignment: 'right',
        color: '#0B2239',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
      {
        text:
          bucket.openingBalance < 0
            ? formatCurrency(Math.abs(bucket.openingBalance), currency)
            : '—',
        fontSize: 7.8,
        alignment: 'right',
        color: '#007A53',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
      {
        text: formatCurrency(bucket.openingBalance, currency),
        fontSize: 7.8,
        bold: true,
        alignment: 'right',
        color:
          bucket.openingBalance > 0
            ? '#007A53'
            : bucket.openingBalance < 0
            ? '#B91C1C'
            : '#0B2239',
        fillColor: '#F3F6FA',
        margin: [4, 4, 4, 4],
      },
    ]);
  }

  if (bucket.lines.length === 0) {
    ledgerRows.push([
      {
        text: `Seçilen tarih aralığında ${currency} para biriminde cari hareket bulunmamaktadır.`,
        colSpan: 7,
        alignment: 'center',
        fontSize: 8,
        color: '#4E5D6C',
        fillColor: '#FFFFFF',
        margin: [6, 12, 6, 12],
      },
      {},
      {},
      {},
      {},
      {},
      {},
    ]);
  } else {
    bucket.lines.forEach((line, idx) => {
      const bg = idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      const entry = line.entry;
      const typeLabel = ACCOUNTING_ENTRY_TYPE_LABELS[entry.entryType];
      const statusLabel = ACCOUNTING_PAYMENT_STATUS_LABELS[entry.paymentStatus];
      const extraTitle = entry.tenderTrackingCode
        ? `${entry.title} (${entry.tenderTrackingCode})`
        : entry.title;

      ledgerRows.push([
        {
          text: entry.entryDate ? formatTurkishDate(entry.entryDate) : '—',
          fontSize: 7.6,
          color: '#4E5D6C',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: `${typeLabel}\n${statusLabel}`,
          fontSize: 7.4,
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: entry.invoiceNo || '—',
          fontSize: 7.4,
          color: '#4E5D6C',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: extraTitle || '—',
          fontSize: 7.6,
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: line.debit > 0 ? formatCurrency(line.debit, currency) : '—',
          fontSize: 7.6,
          alignment: 'right',
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: line.credit > 0 ? formatCurrency(line.credit, currency) : '—',
          fontSize: 7.6,
          alignment: 'right',
          color: '#007A53',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: formatCurrency(line.runningBalance, currency),
          fontSize: 7.6,
          bold: true,
          alignment: 'right',
          color:
            line.runningBalance > 0
              ? '#007A53'
              : line.runningBalance < 0
              ? '#B91C1C'
              : '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
      ]);
    });
  }

  // Toplam / Kapanış Satırı
  ledgerRows.push([
    {
      text: 'DÖNEM TOPLAMI & KAPANIŞ BAKİYESİ',
      colSpan: 4,
      fontSize: 8,
      bold: true,
      color: '#0B2239',
      fillColor: '#EEF2F7',
      margin: [4, 5, 4, 5],
    },
    {},
    {},
    {},
    {
      text: formatCurrency(bucket.totalDebit, currency),
      fontSize: 8,
      bold: true,
      alignment: 'right',
      color: '#0B2239',
      fillColor: '#EEF2F7',
      margin: [4, 5, 4, 5],
    },
    {
      text: formatCurrency(bucket.totalCredit, currency),
      fontSize: 8,
      bold: true,
      alignment: 'right',
      color: '#007A53',
      fillColor: '#EEF2F7',
      margin: [4, 5, 4, 5],
    },
    {
      text: `${formatCurrency(Math.abs(bucket.closingBalance), currency)}\n(${balanceDirectionText})`,
      fontSize: 8,
      bold: true,
      alignment: 'right',
      color: balanceColor,
      fillColor: '#EEF2F7',
      margin: [4, 5, 4, 5],
    },
  ]);

  content.push({
    table: {
      headerRows: 1,
      widths: [54, 82, 56, '*', 64, 64, 70],
      body: [ledgerHeader, ...ledgerRows],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 || i === 1 ? 1 : 0.5),
      vLineWidth: () => 0.4,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#E5E7EB',
    },
  });

  // Çek Hareketleri (varsa)
  if (relatedCheques.length > 0) {
    content.push({
      text: `FİRMA ÇEK KAYITLARI (${currency} · ${relatedCheques.length} adet)`,
      fontSize: 9,
      bold: true,
      color: '#0B2239',
      margin: [0, 14, 0, 5],
    });

    const chequeHeader: TableCell[] = [
      { text: 'Vade Tarihi', style: 'tableHeader', margin: [4, 5, 4, 5] },
      { text: 'Yön', style: 'tableHeader', margin: [4, 5, 4, 5] },
      { text: 'Çek No', style: 'tableHeader', margin: [4, 5, 4, 5] },
      { text: 'Banka / Şube', style: 'tableHeader', margin: [4, 5, 4, 5] },
      { text: 'Durum', style: 'tableHeader', margin: [4, 5, 4, 5] },
      { text: 'Tutar', style: 'tableHeader', alignment: 'right', margin: [4, 5, 4, 5] },
    ];

    const chequeRows: TableCell[][] = relatedCheques.map((ch, idx) => {
      const bg = idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      return [
        {
          text: ch.dueDate ? formatTurkishDate(ch.dueDate) : '—',
          fontSize: 7.6,
          color: '#4E5D6C',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: ACCOUNTING_CHEQUE_DIRECTION_LABELS[ch.direction],
          fontSize: 7.6,
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: ch.chequeNo || '—',
          fontSize: 7.6,
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: [ch.bankName, ch.branchName].filter(Boolean).join(' / ') || '—',
          fontSize: 7.6,
          color: '#4E5D6C',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: ACCOUNTING_CHEQUE_STATUS_LABELS[ch.status],
          fontSize: 7.6,
          bold: true,
          color: '#0066B3',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
        {
          text: formatCurrency(ch.amount || 0, currency),
          fontSize: 7.6,
          bold: true,
          alignment: 'right',
          color: '#0B2239',
          fillColor: bg,
          margin: [4, 4, 4, 4],
        },
      ];
    });

    content.push({
      table: {
        headerRows: 1,
        widths: [60, 72, 68, '*', 86, 72],
        body: [chequeHeader, ...chequeRows],
      },
      layout: {
        hLineWidth: (i: number) => (i === 0 || i === 1 ? 1 : 0.5),
        vLineWidth: () => 0.4,
        hLineColor: () => '#DCE3EC',
        vLineColor: () => '#E5E7EB',
      },
    });
  }

  // Mutabakat Dipnotu
  content.push({
    text: 'Not: Bu cari hesap ekstresi sistem kayıtlarına göre bilgi ve mutabakat amaçlı oluşturulmuştur. Farklılık görülmesi halinde muhasebe birimiyle iletişime geçiniz.',
    fontSize: 7.5,
    color: '#4E5D6C',
    margin: [0, 12, 0, 0],
  });

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [26, 26, 26, 34],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 8.5,
      color: '#0B2239',
    },
    styles: {
      tableHeader: {
        fontSize: 7.6,
        bold: true,
        color: '#FFFFFF',
        fillColor: '#0B2239',
      },
    },
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        {
          text: `${orgTitle} · ${company.name} Cari Hesap Ekstresi (${currency})`,
          fontSize: 7.5,
          color: '#4E5D6C',
          margin: [26, 10, 0, 0],
        },
        {
          text: `Sayfa ${currentPage} / ${pageCount}`,
          fontSize: 7.5,
          color: '#4E5D6C',
          alignment: 'right',
          margin: [0, 10, 26, 0],
        },
      ],
    }),
    content,
  };

  const createdPdf = pdfMake.createPdf(docDefinition);
  const blob = await createdPdf.getBlob();
  const safeName = sanitizeFileName(company.name);
  const filename = `Cari_Ekstre_${safeName}_${currency}_${todayStr}.pdf`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

