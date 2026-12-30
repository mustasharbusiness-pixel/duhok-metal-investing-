export type PdfSection = {
  title?: string
  columns?: string[]
  rows?: (string | number)[][]
  notes?: string[]
}

export type PdfDocument = {
  filename: string
  title: string
  subtitle?: string
  meta?: [string, string][]
  sections: PdfSection[]
}

const GOLD: [number, number, number] = [212, 180, 106]
const NAVY: [number, number, number] = [7, 20, 38]
const PANEL: [number, number, number] = [16, 36, 59]
const MUTED: [number, number, number] = [100, 116, 139]

function safeText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2190-\u21ff]/g, '->')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00d7/g, 'x')
    .replace(/[\u00b7\u2022]/g, '-')
    .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '?')
}

async function loadPdfLibs() {
  const load = () => Promise.all([import('jspdf'), import('jspdf-autotable')])
  try {
    return await load()
  } catch {
    // A transient network hiccup can break the dynamic chunk import ("Failed to
    // fetch"); retry once before giving up.
    await new Promise((resolve) => setTimeout(resolve, 300))
    return await load()
  }
}

export async function downloadPdf(doc: PdfDocument): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await loadPdfLibs()

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const width = pdf.internal.pageSize.getWidth()
  const height = pdf.internal.pageSize.getHeight()
  const margin = 14

  pdf.setFillColor(...NAVY)
  pdf.rect(0, 0, width, 34, 'F')
  pdf.setFillColor(...GOLD)
  pdf.rect(0, 34, width, 1.5, 'F')
  pdf.setTextColor(...GOLD)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(18)
  pdf.text(safeText(doc.title), margin, 15)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.setTextColor(220, 226, 236)
  pdf.text(safeText(doc.subtitle || 'DMEX - Digital Metals Exchange'), margin, 23)
  pdf.text(
    `Generated: ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' })}`,
    margin,
    29,
  )

  let y = 42

  if (doc.meta?.length) {
    autoTable(pdf, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.2, textColor: NAVY },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 50, fillColor: PANEL, textColor: GOLD } },
      body: doc.meta.map(([k, v]) => [safeText(k), safeText(v)]),
    })
    y = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y
    y += 8
  }

  for (const section of doc.sections) {
    if (y > height - 35) {
      pdf.addPage()
      y = 18
    }
    if (section.title) {
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(11)
      pdf.setTextColor(...NAVY)
      pdf.text(safeText(section.title), margin, y)
      y += 4
    }
    if (section.columns?.length && section.rows?.length) {
      autoTable(pdf, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [section.columns.map(safeText)],
        body: section.rows.map((row) => row.map(safeText)),
        theme: 'striped',
        headStyles: { fillColor: PANEL, textColor: GOLD, fontStyle: 'bold', fontSize: 8.5 },
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2, textColor: NAVY },
        alternateRowStyles: { fillColor: [245, 247, 250] },
      })
      y = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y
      y += 8
    }
    if (section.notes?.length) {
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8.5)
      pdf.setTextColor(...MUTED)
      for (const note of section.notes) {
        const lines = pdf.splitTextToSize(safeText(note), width - margin * 2) as string[]
        for (const line of lines) {
          if (y > height - 20) {
            pdf.addPage()
            y = 18
          }
          pdf.text(line, margin, y)
          y += 4.5
        }
      }
      y += 5
    }
  }

  const pages = pdf.getNumberOfPages()
  for (let i = 1; i <= pages; i += 1) {
    pdf.setPage(i)
    pdf.setDrawColor(...GOLD)
    pdf.line(margin, height - 12, width - margin, height - 12)
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(8)
    pdf.setTextColor(...MUTED)
    pdf.text('DMEX - Confidential transaction document', margin, height - 7)
    pdf.text(`Page ${i} of ${pages}`, width - margin, height - 7, { align: 'right' })
  }

  pdf.save(doc.filename)
}
