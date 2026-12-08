import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import {
  CompanyProfile,
  SalesQuote,
  SalesQuoteDocType,
} from '../types/tender';
import { formatCurrency, formatTurkishDate } from './trackingAndCalendar';
import { getTiniatechLogoDataUrl } from './logoAsset';

interface PdfMakeModule {
  createPdf: (docDefinition: TDocumentDefinitions) => {
    getBlob: () => Promise<Blob>;
  };
  addVirtualFileSystem: (vfs: Record<string, string>) => void;
}

const A4_CONTENT_WIDTH = 539.28; // 595.28 - (28 * 2)
const HEADER_LOGO_COL_WIDTH = 108;
const HEADER_TITLE_COL_WIDTH = A4_CONTENT_WIDTH - HEADER_LOGO_COL_WIDTH;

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
  return (raw || 'Belge')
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
    .slice(0, 72);
}

export async function downloadSalesQuotePdf(params: {
  quote: SalesQuote;
  companyProfile: CompanyProfile | null;
  mode?: SalesQuoteDocType;
}): Promise<void> {
  const { quote, companyProfile } = params;
  const docMode: SalesQuoteDocType = params.mode || quote.docType || 'teklif';
  const isProforma = docMode === 'proforma';

  const [pdfMake, logoDataUrl] = await Promise.all([
    getPdfMake(),
    getTiniatechLogoDataUrl(),
  ]);

  const sellerName = (companyProfile?.companyName || 'TINIATECH').trim();
  const sellerTax = [
    companyProfile?.taxOffice ? `${companyProfile.taxOffice} V.D.` : '',
    companyProfile?.taxNumber ? `VKN: ${companyProfile.taxNumber}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const sellerContact = [
    companyProfile?.authorizedPerson ? `Yetkili: ${companyProfile.authorizedPerson}` : '',
    companyProfile?.phone ? `Tel: ${companyProfile.phone}` : '',
    companyProfile?.email || '',
  ]
    .filter(Boolean)
    .join(' · ');

  const content: Content[] = [];

  // 1. Kurumsal Antet Başlık Bandı (Tam yatay & dikey ortalı logo + 3pt alt vurgu şeridi)
  const sellerHeaderUpper = sellerName.toUpperCase();
  const sellerHeaderFontSize = sellerHeaderUpper.length > 52 ? 7.5 : 8.5;
  const metaLineText = `Belge No: ${quote.quoteNumber}   ·   Tarih: ${formatTurkishDate(
    quote.issueDate
  )}   ·   Para Birimi: ${quote.currency}`;
  const metaLineFontSize = metaLineText.length > 68 ? 7.8 : 8.5;
  const estimatedExtraWrapLines = sellerHeaderUpper.length > 74 ? 1 : 0;
  const logoVerticalMargin = 11 + estimatedExtraWrapLines * 5;

  const headerCells: TableCell[] = [];
  if (logoDataUrl) {
    headerCells.push({
      stack: [
        {
          image: logoDataUrl,
          fit: [78, 50],
          alignment: 'center',
        },
      ],
      fillColor: '#FFFFFF',
      margin: [0, logoVerticalMargin, 0, logoVerticalMargin],
    });
  }
  headerCells.push({
    stack: [
      {
        text: sellerHeaderUpper,
        fontSize: sellerHeaderFontSize,
        bold: true,
        color: '#7DD3FC',
        margin: [0, 0, 0, 3],
      },
      {
        text: isProforma ? 'PROFORMA FATURA' : 'TEKLİF MEKTUBU',
        fontSize: 16,
        bold: true,
        color: '#FFFFFF',
        margin: [0, 0, 0, 4],
      },
      {
        text: metaLineText,
        fontSize: metaLineFontSize,
        color: '#CBD5E1',
      },
    ],
    fillColor: '#0B2239',
    margin: [16, 13, 16, 13],
  });

  content.push({
    table: {
      widths: logoDataUrl ? [HEADER_LOGO_COL_WIDTH, '*'] : ['*'],
      body: [headerCells],
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingTop: () => 0,
      paddingBottom: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 0,
    },
    margin: [0, 0, 0, 0],
  });

  const headerBorderHeight = 72 + estimatedExtraWrapLines * 10;

  content.push({
    canvas: logoDataUrl
      ? [
          {
            type: 'line',
            x1: 0,
            y1: -headerBorderHeight,
            x2: HEADER_LOGO_COL_WIDTH,
            y2: -headerBorderHeight,
            lineWidth: 0.6,
            lineColor: '#DCE3EC',
          },
          {
            type: 'line',
            x1: 0,
            y1: -headerBorderHeight,
            x2: 0,
            y2: 0,
            lineWidth: 0.6,
            lineColor: '#DCE3EC',
          },
          {
            type: 'rect',
            x: 0,
            y: 0,
            w: HEADER_LOGO_COL_WIDTH,
            h: 3,
            color: '#00AEEF',
          },
          {
            type: 'rect',
            x: HEADER_LOGO_COL_WIDTH,
            y: 0,
            w: HEADER_TITLE_COL_WIDTH,
            h: 3,
            color: '#007A53',
          },
        ]
      : [
          {
            type: 'rect',
            x: 0,
            y: 0,
            w: A4_CONTENT_WIDTH,
            h: 3,
            color: '#007A53',
          },
        ],
    margin: [0, 0, 0, 12],
  });

  // 2. Satıcı & Müşteri Bilgileri İki Kolon Kutusu
  const buyerLines: string[] = [
    quote.customerName,
    [
      quote.customerTaxOffice ? `${quote.customerTaxOffice} V.D.` : '',
      quote.customerTaxNumber ? `VKN/TCKN: ${quote.customerTaxNumber}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    quote.customerAddress || '',
    [
      quote.customerContactPerson ? `İlgili: ${quote.customerContactPerson}` : '',
      quote.customerPhone ? `Tel: ${quote.customerPhone}` : '',
      quote.customerEmail || '',
    ]
      .filter(Boolean)
      .join(' · '),
  ].filter(Boolean);

  const sellerLines: string[] = [
    sellerName,
    sellerTax,
    sellerContact,
    [
      `Düzenleme: ${formatTurkishDate(quote.issueDate)}`,
      quote.validUntilDate ? `Geçerlilik: ${formatTurkishDate(quote.validUntilDate)}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  ].filter(Boolean);

  content.push({
    table: {
      dontBreakRows: true,
      widths: ['*', '*'],
      body: [
        [
          {
            stack: [
              {
                text: isProforma ? 'SATICI / DÜZENLEYEN FİRMA' : 'TEKLİF VEREN FİRMA',
                fontSize: 7.5,
                bold: true,
                color: '#0066B3',
                margin: [0, 0, 0, 4],
              },
              ...sellerLines.map((line, i) => ({
                text: line,
                fontSize: i === 0 ? 9.5 : 8,
                bold: i === 0,
                color: i === 0 ? '#0B2239' : '#334155',
                lineHeight: 1.25,
                margin: [0, 0, 0, 2] as [number, number, number, number],
              })),
            ],
            fillColor: '#F8FAFC',
            margin: [11, 9, 11, 9],
          },
          {
            stack: [
              {
                text: isProforma ? 'ALICI / MÜŞTERİ CARİ BİLGİLERİ' : 'SAYIN / MÜŞTERİ FİRMA',
                fontSize: 7.5,
                bold: true,
                color: '#007A53',
                margin: [0, 0, 0, 4],
              },
              ...buyerLines.map((line, i) => ({
                text: line,
                fontSize: i === 0 ? 9.5 : 8,
                bold: i === 0,
                color: i === 0 ? '#0B2239' : '#334155',
                lineHeight: 1.25,
                margin: [0, 0, 0, 2] as [number, number, number, number],
              })),
            ],
            fillColor: '#F8FAFC',
            margin: [11, 9, 11, 9],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.7,
      vLineWidth: () => 0.7,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
    },
    margin: [0, 0, 0, 12],
  });

  // 3. Teklif Konusu & Mektup Metni / Proforma Açıklaması
  content.push({
    text: `Konu: ${quote.title}`,
    fontSize: 10,
    bold: true,
    color: '#0B2239',
    margin: [0, 0, 0, 5],
  });

  if (isProforma) {
    content.push({
      text: `Sayın ${
        quote.customerContactPerson || quote.customerName
      }, aşağıda detayları belirtilen ürün ve/veya hizmet kalemlerine ilişkin proforma fatura bilgilerinize sunulmuştur.${
        quote.exchangeNote ? ` (${quote.exchangeNote})` : ''
      }`,
      fontSize: 8.5,
      color: '#334155',
      lineHeight: 1.35,
      margin: [0, 0, 0, 10],
    });
  } else {
    content.push({
      text: `Sayın ${
        quote.customerContactPerson || quote.customerName
      }, talebiniz üzerine hazırlanan fiyat teklifimiz aşağıda bilginize sunulmuştur. Teklifimizin olumlu değerlendirilmesini temenni eder, çalışmalarınızda başarılar dileriz.${
        quote.exchangeNote ? ` (${quote.exchangeNote})` : ''
      }`,
      fontSize: 8.5,
      color: '#334155',
      lineHeight: 1.35,
      margin: [0, 0, 0, 10],
    });
  }

  // 4. Kalemler Tablosu (Tek satır hizalı başlıklar ve dengeli sütun ölçüleri)
  const itemHeader: TableCell[] = [
    { text: '#', style: 'tableHeader', alignment: 'center' },
    { text: 'Stok / Parça No', style: 'tableHeader', alignment: 'left' },
    { text: 'Ürün / Malzeme & Açıklama', style: 'tableHeader', alignment: 'left' },
    { text: 'Miktar', style: 'tableHeader', alignment: 'right' },
    { text: `Birim Fiyat (${quote.currency})`, style: 'tableHeader', alignment: 'right' },
    { text: 'İsk. %', style: 'tableHeader', alignment: 'right' },
    { text: 'KDV %', style: 'tableHeader', alignment: 'right' },
    { text: 'Tutar (KDV Hariç)', style: 'tableHeader', alignment: 'right' },
  ];

  const itemRows: TableCell[][] = quote.items.map((item, idx) => {
    const codeText = [item.stockNumber, item.partNumber].filter(Boolean).join(' / ') || '-';
    const descStack: Content[] = [
      { text: item.materialName, fontSize: 8, bold: true, color: '#0B2239' },
    ];
    if (item.description) {
      descStack.push({
        text: item.description,
        fontSize: 7.2,
        color: '#4E5D6C',
        margin: [0, 1.5, 0, 0],
      });
    }
    const rowBg = idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
    return [
      { text: String(idx + 1), fontSize: 8, alignment: 'center', fillColor: rowBg },
      { text: codeText, fontSize: 7.5, color: '#334155', fillColor: rowBg },
      { stack: descStack, fillColor: rowBg },
      {
        text: `${item.quantity} ${item.unit}`,
        fontSize: 8,
        alignment: 'right',
        fillColor: rowBg,
      },
      {
        text: formatCurrency(item.unitPrice, quote.currency),
        fontSize: 8,
        alignment: 'right',
        fillColor: rowBg,
      },
      {
        text: item.discountRate > 0 ? `%${item.discountRate}` : '-',
        fontSize: 7.8,
        alignment: 'right',
        fillColor: rowBg,
      },
      {
        text: `%${item.vatRate}`,
        fontSize: 7.8,
        alignment: 'right',
        fillColor: rowBg,
      },
      {
        text: formatCurrency(item.subtotal, quote.currency),
        fontSize: 8,
        bold: true,
        alignment: 'right',
        fillColor: rowBg,
      },
    ];
  });

  if (itemRows.length === 0) {
    itemRows.push([
      {
        text: 'Kalem detayı girilmedi.',
        colSpan: 8,
        alignment: 'center',
        fontSize: 8,
        color: '#4E5D6C',
        margin: [0, 6, 0, 6],
      },
      {},
      {},
      {},
      {},
      {},
      {},
      {},
    ]);
  }

  content.push({
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: [18, 58, '*', 44, 68, 28, 30, 74],
      body: [itemHeader, ...itemRows],
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 || i === 1 ? 0.9 : 0.5),
      vLineWidth: () => 0.4,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#E5E7EB',
      paddingLeft: () => 4,
      paddingRight: () => 4,
      paddingTop: (i: number) => (i === 0 ? 6 : 5.5),
      paddingBottom: (i: number) => (i === 0 ? 6 : 5.5),
    },
    margin: [0, 0, 0, 14],
  });

  // 5. Toplamlar Kutusu + Ticari Şartlar
  const totalsRows: TableCell[][] = [
    [
      { text: 'Ara Toplam (KDV Hariç)', fontSize: 8, color: '#4E5D6C', margin: [9, 5, 8, 5] },
      {
        text: formatCurrency(quote.subtotalAmount, quote.currency),
        fontSize: 8.5,
        bold: true,
        alignment: 'right',
        margin: [8, 5, 9, 5],
      },
    ],
  ];

  if (quote.discountTotal > 0) {
    totalsRows.push([
      { text: 'Toplam İskonto', fontSize: 8, color: '#4E5D6C', margin: [9, 5, 8, 5] },
      {
        text: `-${formatCurrency(quote.discountTotal, quote.currency)}`,
        fontSize: 8.5,
        color: '#B91C1C',
        alignment: 'right',
        margin: [8, 5, 9, 5],
      },
    ]);
  }

  totalsRows.push([
    { text: 'Toplam KDV', fontSize: 8, color: '#4E5D6C', margin: [9, 5, 8, 5] },
    {
      text: formatCurrency(quote.vatTotal, quote.currency),
      fontSize: 8.5,
      bold: true,
      alignment: 'right',
      margin: [8, 5, 9, 5],
    },
  ]);

  totalsRows.push([
    {
      text: `GENEL TOPLAM (${quote.currency})`,
      fontSize: 9,
      bold: true,
      color: '#FFFFFF',
      fillColor: '#0B2239',
      margin: [9, 6.5, 8, 6.5],
    },
    {
      text: formatCurrency(quote.grandTotal, quote.currency),
      fontSize: 9.5,
      bold: true,
      color: '#FFFFFF',
      fillColor: '#0B2239',
      alignment: 'right',
      margin: [8, 6.5, 9, 6.5],
    },
  ]);

  const termsStack: Content[] = [
    {
      text: 'TİCARİ KOŞULLAR & BANKA BİLGİLERİ',
      fontSize: 8,
      bold: true,
      color: '#0B2239',
      margin: [0, 0, 0, 5],
    },
  ];
  const pushTerm = (label: string, val: string) => {
    if (!val.trim()) return;
    termsStack.push({
      text: [
        { text: `${label}: `, bold: true, color: '#0B2239' },
        { text: val.trim(), color: '#334155' },
      ],
      fontSize: 7.8,
      lineHeight: 1.3,
      margin: [0, 0, 0, 3],
    });
  };
  pushTerm('Teslimat Süresi / Yeri', quote.deliveryTerms);
  pushTerm('Ödeme Koşulları', quote.paymentTerms);
  pushTerm('Garanti & Servis', quote.warrantyTerms);
  pushTerm('Geçerlilik Tarihi', quote.validUntilDate ? formatTurkishDate(quote.validUntilDate) : '');
  pushTerm('Banka & IBAN', quote.bankInfo);
  pushTerm('Özel Notlar', quote.notes);

  if (termsStack.length === 1) {
    termsStack.push({
      text: 'Standart satış ve teslimat koşulları geçerlidir.',
      fontSize: 7.8,
      color: '#4E5D6C',
    });
  }

  content.push({
    unbreakable: true,
    columns: [
      {
        width: '*',
        table: {
          widths: ['*'],
          body: [
            [
              {
                stack: termsStack,
                fillColor: '#F8FAFC',
                margin: [10, 8, 10, 8],
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0.6,
          vLineWidth: () => 0.6,
          hLineColor: () => '#DCE3EC',
          vLineColor: () => '#DCE3EC',
        },
      },
      {
        width: 224,
        table: {
          widths: ['*', 92],
          body: totalsRows,
        },
        layout: {
          hLineWidth: () => 0.6,
          vLineWidth: () => 0.6,
          hLineColor: () => '#DCE3EC',
          vLineColor: () => '#DCE3EC',
        },
      },
    ],
    columnGap: 14,
    margin: [0, 0, 0, 14],
  });

  // 6. Proforma Bilgilendirme Notu & İmza Bloğu
  if (isProforma) {
    content.push({
      table: {
        widths: ['*'],
        body: [
          [
            {
              text: 'BİLGİLENDİRME: İşbu Proforma Fatura bilgi ve sipariş teyidi amacıyla düzenlenmiş olup mali belge (resmi e-Fatura / e-Arşiv Fatura) yerine geçmez.',
              fontSize: 7.5,
              italics: true,
              color: '#334155',
              fillColor: '#F8FAFC',
              margin: [10, 6, 10, 6],
            },
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0.6,
        vLineWidth: (i: number) => (i === 0 ? 2.5 : 0.6),
        hLineColor: () => '#DCE3EC',
        vLineColor: (i: number) => (i === 0 ? '#00AEEF' : '#DCE3EC'),
      },
      margin: [0, 0, 0, 14],
    });
  }

  content.push({
    table: {
      dontBreakRows: true,
      widths: ['*', '*'],
      body: [
        [
          {
            stack: [
              {
                text: 'MÜŞTERİ SİPARİŞ ONAYI (KAŞE / İMZA)',
                fontSize: 7.5,
                bold: true,
                color: '#4E5D6C',
                alignment: 'center',
              },
              {
                text: quote.customerName,
                fontSize: 8.2,
                bold: true,
                color: '#0B2239',
                alignment: 'center',
                margin: [0, 3, 0, 26],
              },
              {
                text: '______________________________',
                fontSize: 7.5,
                color: '#94A3B8',
                alignment: 'center',
                margin: [0, 0, 0, 4],
              },
              {
                text: 'Tarih: ____ / ____ / 20____',
                fontSize: 7.5,
                color: '#4E5D6C',
                alignment: 'center',
              },
            ],
            fillColor: '#FFFFFF',
            margin: [10, 9, 10, 9],
          },
          {
            stack: [
              {
                text: `${sellerName.toUpperCase()} YETKİLİ İMZA`,
                fontSize: 7.5,
                bold: true,
                color: '#4E5D6C',
                alignment: 'center',
              },
              {
                text: companyProfile?.authorizedPerson || 'Satış & Teklif Birimi',
                fontSize: 8.2,
                bold: true,
                color: '#0B2239',
                alignment: 'center',
                margin: [0, 3, 0, 26],
              },
              {
                text: '______________________________',
                fontSize: 7.5,
                color: '#94A3B8',
                alignment: 'center',
                margin: [0, 0, 0, 4],
              },
              {
                text: `Belge Tarihi: ${formatTurkishDate(quote.issueDate)}`,
                fontSize: 7.5,
                color: '#4E5D6C',
                alignment: 'center',
              },
            ],
            fillColor: '#FFFFFF',
            margin: [10, 9, 10, 9],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.6,
      vLineWidth: () => 0.6,
      hLineColor: () => '#DCE3EC',
      vLineColor: () => '#DCE3EC',
    },
  });

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [28, 28, 28, 40],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 8.5,
      color: '#0B2239',
    },
    styles: {
      tableHeader: {
        fontSize: 7.5,
        bold: true,
        color: '#FFFFFF',
        fillColor: '#0B2239',
      },
    },
    footer: (currentPage: number, pageCount: number) => ({
      stack: [
        {
          canvas: [
            {
              type: 'line',
              x1: 28,
              y1: 0,
              x2: 567.28,
              y2: 0,
              lineWidth: 0.5,
              lineColor: '#DCE3EC',
            },
          ],
          margin: [0, 4, 0, 5],
        },
        {
          columns: [
            {
              width: '*',
              text: `${sellerName} · ${isProforma ? 'Proforma Fatura' : 'Teklif Mektubu'} (${quote.quoteNumber})`,
              fontSize: 7.5,
              color: '#4E5D6C',
              margin: [28, 0, 0, 0],
            },
            {
              width: 'auto',
              text: `Sayfa ${currentPage} / ${pageCount}`,
              fontSize: 7.5,
              color: '#4E5D6C',
              alignment: 'right',
              margin: [0, 0, 28, 0],
            },
          ],
        },
      ],
    }),
    content,
  };

  const createdPdf = pdfMake.createPdf(docDefinition);
  const blob = await createdPdf.getBlob();
  const prefix = isProforma ? 'Proforma' : 'Teklif_Mektubu';
  const filename = `${sanitizeFileName(`${prefix}_${quote.quoteNumber}_${quote.customerName}`)}.pdf`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
