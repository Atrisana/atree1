import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import type { DatabaseSync } from 'node:sqlite';
import { getReportsDir } from '../db.ts';

export interface ReportPayload {
  title: string;
  category: string;
  instrumentKey?: string | null;
  researchResultId?: string | null;
  summaryText?: string;
  sections?: Array<{ heading: string; body: string }>;
  marketSnapshots?: Array<Record<string, unknown>>;
  indicators?: Record<string, unknown> | null;
  optionsSummary?: Record<string, unknown> | null;
  riskMetrics?: Record<string, unknown> | null;
  sources?: string[];
}

function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'af_report';
}

export function resolveSafeReportPath(filePath: string): string | null {
  const baseDir = getReportsDir();
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export async function generatePdfReport(db: DatabaseSync, payload: ReportPayload): Promise<{
  id: string;
  fileName: string;
  filePath: string;
  fileSizeBytes: number;
}> {
  const reportsDir = getReportsDir();
  const reportId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const fileName = `${sanitizeSlug(payload.title)}_${reportId.slice(0, 8)}.pdf`;
  const filePath = path.join(reportsDir, fileName);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 64, bottom: 56, left: 48, right: 48 },
      bufferPages: true,
      info: {
        Title: payload.title,
        Author: 'AF Intelligence',
        Subject: payload.category,
      },
    });

    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);

    // Title Banner
    doc
      .rect(48, 48, doc.page.width - 96, 68)
      .fill('#0B1120');

    doc
      .fillColor('#60A5FA')
      .font('Helvetica-Bold')
      .fontSize(10)
      .text('AF INTELLIGENCE  ·  PRIVATE FINANCIAL RESEARCH & MARKET INTELLIGENCE', 64, 62);

    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(16)
      .text(payload.title, 64, 80, { width: doc.page.width - 128 });

    doc.moveDown(2.5);
    doc.y = 132;

    // Metadata Row
    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Category: ${payload.category}   |   Instrument: ${payload.instrumentKey || 'Multi-Asset'}   |   Generated: ${timestamp}`,
        48
      );

    doc.moveTo(48, doc.y + 6).lineTo(doc.page.width - 48, doc.y + 6).strokeColor('#CBD5E1').stroke();
    doc.moveDown(1.2);

    // Executive Summary
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text('Executive Summary');
    doc.moveDown(0.4);
    doc
      .fillColor('#1E293B')
      .font('Helvetica')
      .fontSize(10)
      .text(payload.summaryText || 'No summary text supplied.', { lineGap: 3 });
    doc.moveDown(1);

    // Technical / Market Indicators Table (if provided)
    if (payload.indicators && Object.keys(payload.indicators).length > 0) {
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text('Deterministic Quantitative Indicators');
      doc.moveDown(0.4);
      const entries = Object.entries(payload.indicators).filter(([, v]) => v !== null && typeof v !== 'object');
      for (const [k, v] of entries.slice(0, 20)) {
        if (doc.y > doc.page.height - 90) doc.addPage();
        doc
          .fillColor('#334155')
          .font('Helvetica-Bold')
          .fontSize(9)
          .text(`${k}:`, 56, doc.y, { continued: true, width: 180 });
        doc.font('Helvetica').fillColor('#0F172A').text(` ${String(v)}`);
      }
      doc.moveDown(0.8);
    }

    // Risk Metrics (if provided)
    if (payload.riskMetrics && Object.keys(payload.riskMetrics).length > 0) {
      if (doc.y > doc.page.height - 120) doc.addPage();
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text('Risk Analytics Summary');
      doc.moveDown(0.4);
      for (const [k, v] of Object.entries(payload.riskMetrics)) {
        if (v !== null && typeof v !== 'object') {
          doc
            .fillColor('#334155')
            .font('Helvetica-Bold')
            .fontSize(9)
            .text(`${k}:`, 56, doc.y, { continued: true });
          doc.font('Helvetica').fillColor('#0F172A').text(` ${String(v)}`);
        }
      }
      doc.moveDown(0.8);
    }

    // Narrative Sections
    if (Array.isArray(payload.sections)) {
      for (const sec of payload.sections) {
        if (doc.y > doc.page.height - 110) doc.addPage();
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11).text(sec.heading);
        doc.moveDown(0.3);
        doc.fillColor('#1E293B').font('Helvetica').fontSize(9.5).text(sec.body || 'Data unavailable.', { lineGap: 2.5 });
        doc.moveDown(0.8);
      }
    }

    // Sources & Disclaimer
    if (doc.y > doc.page.height - 120) doc.addPage();
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text('Data Sources & Compliance Disclaimer');
    doc.moveDown(0.3);
    const sourcesText =
      payload.sources && payload.sources.length > 0
        ? payload.sources.join(' | ')
        : 'AF Intelligence Internal Repository & Configured Market Integrations';
    doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(`Sources: ${sourcesText}`);
    doc.moveDown(0.4);
    doc
      .fillColor('#64748B')
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text(
        'Disclaimer: This report is generated for private financial research and analytical intelligence only. It does not constitute SEBI-registered investment advice, solicitation, or a guarantee of future performance.'
      );

    // Page headers & footers across all buffered pages
    const pageCount = doc.bufferedPageRange().count;
    for (let i = 0; i < pageCount; i++) {
      doc.switchToPage(i);
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(8)
        .text(`AF Intelligence · Private Research Terminal`, 48, doc.page.height - 36, { align: 'left' });
      doc.text(`Page ${i + 1} of ${pageCount}`, 48, doc.page.height - 36, {
        align: 'right',
        width: doc.page.width - 96,
      });
    }

    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });

  const stat = fs.statSync(filePath);
  db.prepare(`
    INSERT INTO reports (id, title, format, category, instrument_key, file_name, file_path, file_size_bytes, research_result_id)
    VALUES (?, ?, 'pdf', ?, ?, ?, ?, ?, ?)
  `).run(
    reportId,
    payload.title,
    payload.category,
    payload.instrumentKey || null,
    fileName,
    filePath,
    stat.size,
    payload.researchResultId || null
  );

  return { id: reportId, fileName, filePath, fileSizeBytes: stat.size };
}

export async function generateExcelReport(db: DatabaseSync, payload: ReportPayload): Promise<{
  id: string;
  fileName: string;
  filePath: string;
  fileSizeBytes: number;
}> {
  const reportsDir = getReportsDir();
  const reportId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const fileName = `${sanitizeSlug(payload.title)}_${reportId.slice(0, 8)}.xlsx`;
  const filePath = path.join(reportsDir, fileName);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'AF Intelligence';
  wb.created = new Date();

  const headerStyle: Partial<ExcelJS.Style> = {
    font: { bold: true, color: { argb: 'FFF8FAFC' }, size: 11 },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } },
    alignment: { vertical: 'middle', horizontal: 'left' },
  };

  // Worksheet 1: Executive Summary
  const summarySheet = wb.addWorksheet('Executive Summary', {
    views: [{ state: 'frozen', ySplit: 3 }],
  });
  summarySheet.mergeCells('A1:C1');
  summarySheet.getCell('A1').value = `AF INTELLIGENCE — ${payload.title}`;
  summarySheet.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF1E3A8A' } };
  summarySheet.getCell('A2').value = `Generated: ${timestamp} | Category: ${payload.category}`;
  summarySheet.getCell('A2').font = { italic: true, size: 10, color: { argb: 'FF475569' } };

  summarySheet.getRow(3).values = ['Section', 'Detail', 'Notes'];
  summarySheet.getRow(3).eachCell((cell) => {
    cell.style = headerStyle;
  });

  summarySheet.addRow(['Executive Summary', payload.summaryText || 'N/A', 'Verified synthesis']);
  if (Array.isArray(payload.sections)) {
    for (const sec of payload.sections) {
      summarySheet.addRow([sec.heading, sec.body, '']);
    }
  }
  summarySheet.addRow([
    'Sources & Disclaimer',
    (payload.sources || ['AF Intelligence Repository']).join('; '),
    'Research use only; not investment advice.',
  ]);
  summarySheet.columns = [
    { width: 28 },
    { width: 80 },
    { width: 32 },
  ];
  summarySheet.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: 'top' };
  });

  // Worksheet 2: Market Data
  const marketSheet = wb.addWorksheet('Market Data', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  marketSheet.columns = [
    { header: 'Instrument Key', key: 'instrumentKey', width: 28 },
    { header: 'Last Price', key: 'lastPrice', width: 14 },
    { header: 'Prev Close', key: 'prevClose', width: 14 },
    { header: 'Change', key: 'changeAbs', width: 12 },
    { header: 'Change %', key: 'changePct', width: 12 },
    { header: 'Volume', key: 'volume', width: 16 },
    { header: 'Status', key: 'dataStatus', width: 14 },
    { header: 'Source', key: 'source', width: 22 },
    { header: 'Fetched At', key: 'fetchedAt', width: 24 },
  ];
  marketSheet.getRow(1).eachCell((c) => {
    c.style = headerStyle;
  });
  marketSheet.autoFilter = 'A1:I1';

  const snapshots = payload.marketSnapshots || [];
  for (const s of snapshots) {
    const row = marketSheet.addRow({
      instrumentKey: s.instrumentKey ?? s.instrument_key ?? '',
      lastPrice: typeof s.lastPrice === 'number' ? s.lastPrice : null,
      prevClose: typeof s.prevClose === 'number' ? s.prevClose : null,
      changeAbs: typeof s.changeAbs === 'number' ? s.changeAbs : null,
      changePct: typeof s.changePct === 'number' ? s.changePct / 100 : null,
      volume: typeof s.volume === 'number' ? s.volume : null,
      dataStatus: String(s.dataStatus ?? 'UNAVAILABLE'),
      source: String(s.source ?? 'none'),
      fetchedAt: String(s.fetchedAt ?? timestamp),
    });
    row.getCell('lastPrice').numFmt = '#,##0.00';
    row.getCell('prevClose').numFmt = '#,##0.00';
    row.getCell('changeAbs').numFmt = '+0.00;-0.00;0.00';
    row.getCell('changePct').numFmt = '+0.00%;-0.00%;0.00%';
    row.getCell('volume').numFmt = '#,##0';

    const pctVal = typeof s.changePct === 'number' ? s.changePct : 0;
    if (pctVal > 0) {
      row.getCell('changePct').font = { color: { argb: 'FF15803D' }, bold: true };
    } else if (pctVal < 0) {
      row.getCell('changePct').font = { color: { argb: 'FFB91C1C' }, bold: true };
    }
  }

  // Worksheet 3: Technical Indicators
  const techSheet = wb.addWorksheet('Technical Indicators', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  techSheet.columns = [
    { header: 'Indicator Metric', key: 'metric', width: 32 },
    { header: 'Computed Value', key: 'value', width: 24 },
    { header: 'Methodology', key: 'method', width: 36 },
  ];
  techSheet.getRow(1).eachCell((c) => {
    c.style = headerStyle;
  });
  if (payload.indicators) {
    for (const [k, v] of Object.entries(payload.indicators)) {
      techSheet.addRow({
        metric: k,
        value: v === null || v === undefined ? 'Data unavailable' : Array.isArray(v) ? v.join(', ') : String(v),
        method: 'Deterministic Python/TS Engine',
      });
    }
  }

  // Worksheet 4: Options & Risk Analytics
  const riskSheet = wb.addWorksheet('Options & Risk Metrics', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  riskSheet.columns = [
    { header: 'Domain', key: 'domain', width: 18 },
    { header: 'Metric', key: 'metric', width: 30 },
    { header: 'Value', key: 'value', width: 26 },
  ];
  riskSheet.getRow(1).eachCell((c) => {
    c.style = headerStyle;
  });
  if (payload.optionsSummary) {
    for (const [k, v] of Object.entries(payload.optionsSummary)) {
      if (typeof v !== 'object' || v === null) {
        riskSheet.addRow({ domain: 'Options', metric: k, value: v === null ? 'Data unavailable' : String(v) });
      }
    }
  }
  if (payload.riskMetrics) {
    for (const [k, v] of Object.entries(payload.riskMetrics)) {
      if (typeof v !== 'object' || v === null) {
        riskSheet.addRow({ domain: 'Risk', metric: k, value: v === null ? 'Data unavailable' : String(v) });
      }
    }
  }

  await wb.xlsx.writeFile(filePath);
  const stat = fs.statSync(filePath);

  db.prepare(`
    INSERT INTO reports (id, title, format, category, instrument_key, file_name, file_path, file_size_bytes, research_result_id)
    VALUES (?, ?, 'xlsx', ?, ?, ?, ?, ?, ?)
  `).run(
    reportId,
    payload.title,
    payload.category,
    payload.instrumentKey || null,
    fileName,
    filePath,
    stat.size,
    payload.researchResultId || null
  );

  return { id: reportId, fileName, filePath, fileSizeBytes: stat.size };
}
