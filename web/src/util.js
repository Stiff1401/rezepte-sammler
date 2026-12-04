// Kleine Helfer ohne Abhängigkeiten (auch in den Tests genutzt).

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export function minutesText(m) {
  if (!m && m !== 0) return ''
  if (m < 60) return `${m} Min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} Std ${r} Min` : `${h} Std`
}

export const platformName = (p) => ({ instagram: 'Instagram', facebook: 'Facebook' })[p] || 'Web'

// Holt den ersten Link aus geteiltem Text. Instagram schickt z. B.
// "Schau dir diesen Beitrag an https://www.instagram.com/reel/ABC/?igsh=..."
export function extractUrl(...parts) {
  for (const p of parts) {
    if (!p) continue
    const m = String(p).match(/https?:\/\/[^\s<>"']+/i)
    if (m) return m[0].replace(/[.,;:!?)\]]+$/, '')
  }
  return ''
}

export function isSupportedUrl(u) {
  try {
    const h = new URL(u).hostname.replace(/^www\.|^m\.|^web\./, '')
    return /(^|\.)instagram\.com$|(^|\.)facebook\.com$|^fb\.watch$|^instagr\.am$/.test(h)
  } catch {
    return false
  }
}

// ---- Zutaten: zwischen JSON (Datenbank) und Text (Bearbeiten) umwandeln ----
// JSON: [{ title: 'Teig' | null, items: [{ amount, unit, name, note }] }]
// Text: eine Zutat pro Zeile, "500 g Mehl (gesiebt)"; Gruppen als Zeile "Teig:"

const UNITS = [
  'g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl', 'EL', 'TL', 'Msp.', 'Msp', 'Prise', 'Prisen', 'Stück', 'Stk.', 'Pck.', 'Päckchen',
  'Packung', 'Dose', 'Dosen', 'Bund', 'Becher', 'Tasse', 'Tassen', 'Scheibe', 'Scheiben', 'Zehe', 'Zehen', 'Handvoll',
  'Würfel', 'Block', 'Glas', 'Schuss', 'Spritzer', 'cm',
]
const unitRe = UNITS.map((u) => u.replace('.', '\\.')).join('|')
const LINE_RE = new RegExp(
  `^((?:ca\\.\\s*)?[\\d½¼¾⅓⅔][\\d½¼¾⅓⅔.,/\\s–-]*)?\\s*(?:(${unitRe})(?=\\s|$))?\\s*(.*?)\\s*(?:\\(([^()]*)\\))?$`,
)

export function ingredientLine(i) {
  return [i.amount, i.unit, i.name].filter(Boolean).join(' ') + (i.note ? ` (${i.note})` : '')
}

export function ingredientsToText(groups) {
  const out = []
  for (const g of groups || []) {
    if (g.title) {
      if (out.length) out.push('')
      out.push(`${g.title}:`)
    }
    for (const i of g.items || []) out.push(ingredientLine(i))
  }
  return out.join('\n')
}

export function parseIngredient(line) {
  const m = line.trim().match(LINE_RE)
  const amount = m?.[1]?.trim() || null
  const unit = m?.[2] || null
  let name = (m?.[3] || '').trim()
  const note = m?.[4]?.trim() || null
  if (!name) {
    // z. B. "Salz" ohne Menge oder eine Zeile, die nur aus einer Einheit besteht
    return { amount: null, unit: null, name: line.trim(), note: null }
  }
  return { amount, unit, name, note }
}

export function textToIngredients(text) {
  const groups = []
  let cur = { title: null, items: [] }
  for (const raw of String(text).split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const head = line.match(/^(.{1,40}):$/)
    if (head) {
      if (cur.items.length || cur.title) groups.push(cur)
      cur = { title: head[1].trim(), items: [] }
      continue
    }
    cur.items.push(parseIngredient(line.replace(/^[-•*]\s*/, '')))
  }
  if (cur.items.length || cur.title) groups.push(cur)
  return groups.filter((g) => g.items.length)
}

export function textToSteps(text) {
  return String(text)
    .split('\n')
    .map((s) => s.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').trim())
    .filter(Boolean)
}

// Fortschrittstext des Workers → Schritt 1..4
export const IMPORT_STEPS = ['Video wird geladen', 'Ton wird abgehört', 'Bilder werden angesehen', 'Rezept wird geschrieben']
export function importStep(job) {
  if (!job || job.status === 'wartend') return 0
  const p = (job.progress || '').toLowerCase()
  if (p.includes('rezept')) return 4
  if (p.includes('standbild') || p.includes('bild')) return 3
  if (p.includes('ton') || p.includes('transkri')) return 2
  return 1
}

export function timeAgo(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'gerade eben'
  const m = Math.round(s / 60)
  if (m < 60) return `vor ${m} Min`
  const h = Math.round(m / 60)
  if (h < 24) return `vor ${h} Std`
  return new Date(iso).toLocaleDateString('de-DE')
}

export function matches(recipe, q) {
  if (!q) return true
  const hay = [
    recipe.title,
    recipe.summary,
    ...(recipe.tags || []),
    ...(recipe.ingredient_groups || []).flatMap((g) => (g.items || []).map((i) => i.name)),
  ]
    .join(' ')
    .toLowerCase()
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w))
}
