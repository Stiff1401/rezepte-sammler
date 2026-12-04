// Rezept als A4-PDF zum Ausdrucken (hell, ohne dunklen Hintergrund, damit es Tinte spart).
import { ingredientLine, minutesText, platformName } from './util.js'

// Die Standardschriften im PDF kennen nur westeuropäische Zeichen; alles andere wird ersetzt.
const MAP = { '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '…': '...', '•': '-', '→': '->', '×': 'x', '≈': 'ca. ', '‑': '-' }
function clean(s) {
  return String(s ?? '')
    .replace(/[⅓⅔⅛…•→×≈‑]/g, (c) => MAP[c])
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}️]/gu, '')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF€–—„“”‚‘’]/g, '')
    .trim()
}

export function pdfFileName(recipe) {
  const slug = clean(recipe.title)
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${slug || 'rezept'}.pdf`
}

export async function recipePdf(recipe, { imageDataUrl, addedBy } = {}) {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const W = 210, M = 18, CW = W - 2 * M, BOTTOM = 297 - 18
  const AMBER = [196, 122, 10], INK = [25, 25, 28], MUTE = [110, 110, 115]
  let y = M

  const need = (h) => {
    if (y + h > BOTTOM) {
      doc.addPage()
      y = M
    }
  }
  const text = (str, { size = 11, font = 'helvetica', style = 'normal', color = INK, x = M, width = CW, gap = 0.45 } = {}) => {
    doc.setFont(font, style)
    doc.setFontSize(size)
    doc.setTextColor(...color)
    const lines = doc.splitTextToSize(clean(str), width)
    const lh = size * gap
    for (const line of lines) {
      need(lh)
      doc.text(line, x, y + lh * 0.8)
      y += lh
    }
    return lines.length
  }

  // Kopf: Bild rechts, Titel links
  const imgW = 58, imgH = 58
  let titleWidth = CW
  if (imageDataUrl) {
    try {
      const fmt = imageDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG'
      doc.addImage(imageDataUrl, fmt, W - M - imgW, y, imgW, imgH, undefined, 'MEDIUM')
      titleWidth = CW - imgW - 8
    } catch {
      /* Bild ist optional */
    }
  }
  const topY = y
  text(recipe.category === 'backen' ? 'BACKEN' : 'KOCHEN', { size: 9, style: 'bold', color: AMBER, width: titleWidth })
  y += 1.5
  text(recipe.title, { size: 24, font: 'times', style: 'bold', width: titleWidth, gap: 0.42 })
  y += 2
  const meta = [
    recipe.total_minutes ? `Gesamt ${minutesText(recipe.total_minutes)}` : '',
    recipe.prep_minutes ? `Arbeitszeit ${minutesText(recipe.prep_minutes)}` : '',
    recipe.servings || '',
  ].filter(Boolean).join('   ·   ')
  if (meta) text(meta, { size: 10.5, color: MUTE, width: titleWidth })
  if (recipe.summary) {
    y += 2
    text(recipe.summary, { size: 11, font: 'times', style: 'italic', width: titleWidth })
  }
  if (imageDataUrl) y = Math.max(y, topY + imgH)
  y += 5

  if (recipe.needs_review && recipe.review_notes?.length) {
    const notes = recipe.review_notes.map(clean).join(' ')
    doc.setFontSize(10)
    const lines = doc.splitTextToSize(notes, CW - 10)
    const h = 8 + lines.length * 4.6
    need(h)
    doc.setDrawColor(...AMBER)
    doc.setLineWidth(0.4)
    doc.roundedRect(M, y, CW, h, 2, 2)
    y += 3
    text('Bitte prüfen', { size: 10, style: 'bold', color: AMBER, x: M + 5, width: CW - 10 })
    text(notes, { size: 10, x: M + 5, width: CW - 10, gap: 0.46 })
    y += 4
  }

  // Zutaten
  const heading = (t) => {
    need(14)
    y += 3
    text(t, { size: 16, font: 'times', style: 'bold' })
    doc.setDrawColor(...AMBER)
    doc.setLineWidth(0.6)
    doc.line(M, y + 1, M + 18, y + 1)
    y += 4
  }
  heading('Zutaten')
  for (const grp of recipe.ingredient_groups || []) {
    if (grp.title) {
      y += 1
      text(grp.title, { size: 11, style: 'bold', color: MUTE })
    }
    for (const it of grp.items || []) {
      const amount = clean([it.amount, it.unit].filter(Boolean).join(' '))
      const rest = clean(it.name + (it.note ? ` (${it.note})` : ''))
      need(6)
      // Checkbox zum Abhaken beim Einkaufen
      doc.setDrawColor(...MUTE)
      doc.setLineWidth(0.25)
      doc.rect(M, y + 1.3, 3.2, 3.2)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      doc.setTextColor(...INK)
      doc.text(amount, M + 6, y + 4.2)
      const startY = y
      text(rest, { size: 11, x: M + 34, width: CW - 34 })
      if (y === startY) y += 5
      y += 0.8
    }
  }
  if (!(recipe.ingredient_groups || []).length) text('Keine Zutaten erkannt.', { color: MUTE })

  // Zubereitung
  heading('Zubereitung')
  ;(recipe.steps || []).forEach((s, i) => {
    need(8)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(...AMBER)
    doc.text(`${i + 1}.`, M, y + 4.2)
    text(s, { size: 11.5, x: M + 8, width: CW - 8, gap: 0.5 })
    y += 2.5
  })

  // Quelle
  y += 4
  need(12)
  doc.setDrawColor(220, 220, 220)
  doc.setLineWidth(0.2)
  doc.line(M, y, W - M, y)
  y += 3
  const src = [platformName(recipe.platform), recipe.source_author].filter(Boolean).join(' · ')
  text(`Quelle: ${src}${addedBy ? `   ·   hinzugefügt von ${addedBy}` : ''}`, { size: 9, color: MUTE })
  if (recipe.source_url) text(recipe.source_url, { size: 8.5, color: MUTE })

  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.setTextColor(...MUTE)
    doc.text(clean(recipe.title), M, 297 - 9)
    if (pages > 1) doc.text(`Seite ${p} von ${pages}`, W - M, 297 - 9, { align: 'right' })
  }
  return doc.output('blob')
}

// Bild aus Storage für das PDF laden (klein gerechnet, damit die Datei handlich bleibt)
export async function imageToDataUrl(url, max = 700) {
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const bmp = await createImageBitmap(await res.blob())
    const side = Math.min(bmp.width, bmp.height)
    const size = Math.min(max, side)
    const c = document.createElement('canvas')
    c.width = c.height = size
    // quadratischer Ausschnitt aus der Mitte
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size)
    return c.toDataURL('image/jpeg', 0.82)
  } catch {
    return null
  }
}

// PDF an Papa schicken (WhatsApp, E-Mail ...) oder, falls Teilen nicht geht, herunterladen
export async function shareOrDownload(blob, filename, title) {
  const file = new File([blob], filename, { type: 'application/pdf' })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title })
      return 'shared'
    } catch (e) {
      if (e?.name === 'AbortError') return 'aborted'
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  return 'downloaded'
}

// Druckansicht (HTML) für window.print(): gleicher Inhalt wie das PDF
export function printHtml(recipe, { imageUrl, addedBy, esc }) {
  const meta = [recipe.total_minutes ? `Gesamt ${minutesText(recipe.total_minutes)}` : '', recipe.servings || ''].filter(Boolean).join(' · ')
  return `<article class="pr">
    ${imageUrl ? `<img class="pr-img" src="${esc(imageUrl)}" alt="">` : ''}
    <p class="pr-cat">${recipe.category === 'backen' ? 'Backen' : 'Kochen'}</p>
    <h1>${esc(recipe.title)}</h1>
    ${meta ? `<p class="pr-meta">${esc(meta)}</p>` : ''}
    ${recipe.summary ? `<p class="pr-sum">${esc(recipe.summary)}</p>` : ''}
    ${recipe.needs_review && recipe.review_notes?.length ? `<p class="pr-rev"><b>Bitte prüfen:</b> ${esc(recipe.review_notes.join(' '))}</p>` : ''}
    <h2>Zutaten</h2>
    ${(recipe.ingredient_groups || []).map((g) => `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}<ul>${(g.items || []).map((i) => `<li>${esc(ingredientLine(i))}</li>`).join('')}</ul>`).join('')}
    <h2>Zubereitung</h2>
    <ol>${(recipe.steps || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <p class="pr-src">Quelle: ${esc([platformName(recipe.platform), recipe.source_author].filter(Boolean).join(' · '))}${addedBy ? ` · hinzugefügt von ${esc(addedBy)}` : ''}<br>${esc(recipe.source_url || '')}</p>
  </article>`
}
