import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/playfair-display/latin-600.css'
import '@fontsource/playfair-display/latin-600-italic.css'
import '@fontsource/playfair-display/latin-700.css'
import './style.css'
import { registerSW } from 'virtual:pwa-register'
import { createSupabaseApi } from './api-supabase.js'
import { createDemoApi } from './api-demo.js'
import { plateSvg } from './plate.js'
import {
  esc, minutesText, platformName, extractUrl, isSupportedUrl, ingredientsToText, textToIngredients, textToSteps,
  IMPORT_STEPS, importStep, timeAgo, matches,
} from './util.js'

registerSW({ immediate: true })

// ---------------------------------------------------------------------------
// Start: Server oder Demo
// ---------------------------------------------------------------------------
const cfg = window.REZEPTE_CONFIG || {}
const wantDemo = new URLSearchParams(location.search).has('demo') || !cfg.supabaseUrl || !cfg.supabaseAnonKey
const api = wantDemo ? createDemoApi() : createSupabaseApi(cfg)

const app = document.getElementById('app')
const printEl = document.getElementById('print')

const S = {
  session: null,
  me: null,
  names: {}, // profile id -> Anzeigename
  recipes: [],
  favs: new Set(),
  jobs: [],
  imgs: {}, // image_path -> url
  loaded: false,
  tab: sessionGet('tab') || 'kochen',
  q: '',
  favOnly: false,
  newCat: null,
  newUrl: '',
}

function sessionGet(k) {
  try { return sessionStorage.getItem(k) } catch { return null }
}
function sessionSet(k, v) {
  try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v) } catch { /* egal */ }
}

// ---------------------------------------------------------------------------
// Teilen aus Instagram/Facebook (Android): /teilen?text=...&url=...
// ---------------------------------------------------------------------------
if (location.pathname === '/teilen') {
  const p = new URLSearchParams(location.search)
  const shared = extractUrl(p.get('url'), p.get('text'), p.get('title'))
  sessionSet('pendingShare', shared || '__none__')
  history.replaceState(null, '', '/' + (wantDemo && p.has('demo') ? '?demo' : '') + '#/')
}

async function handlePendingShare() {
  const shared = sessionGet('pendingShare')
  if (!shared || !S.session) return false
  sessionSet('pendingShare', null)
  if (shared === '__none__' || !isSupportedUrl(shared)) {
    S.newUrl = shared === '__none__' ? '' : shared
    go('#/neu')
    toast('Im geteilten Inhalt war kein Instagram- oder Facebook-Link.')
    return true
  }
  try {
    const job = await api.createJob(shared, null)
    upsert(S.jobs, job)
    go(`#/import/${job.id}`)
  } catch (e) {
    S.newUrl = shared
    go('#/neu')
    toast('Import konnte nicht gestartet werden: ' + e.message)
  }
  return true
}

// ---------------------------------------------------------------------------
// Daten
// ---------------------------------------------------------------------------
const upsert = (arr, row) => {
  const i = arr.findIndex((x) => x.id === row.id)
  if (i >= 0) arr[i] = { ...arr[i], ...row }
  else arr.unshift(row)
}
const recipeById = (id) => S.recipes.find((r) => r.id === id)
const nameOf = (id) => S.names[id] || 'Unbekannt'

async function loadAll() {
  const [profiles, recipes, favs, jobs] = await Promise.all([api.profiles(), api.recipes(), api.favorites(), api.jobs()])
  S.names = Object.fromEntries(profiles.map((p) => [p.id, p.display_name]))
  S.recipes = recipes
  S.favs = favs
  S.jobs = jobs
  S.loaded = true
  loadImages(recipes)
}

async function loadImages(list) {
  const paths = list.map((r) => r.image_path).filter(Boolean)
  if (!paths.length) return
  const urls = await api.imageUrls(paths)
  Object.assign(S.imgs, urls)
  if (Object.keys(urls).length) refresh()
}

let unsubscribe = null
function live() {
  unsubscribe?.()
  unsubscribe = api.subscribe(async (kind, p) => {
    if (kind === 'job') {
      const row = p.new
      if (p.eventType === 'DELETE') {
        S.jobs = S.jobs.filter((j) => j.id !== (p.old?.id || row?.id))
      } else if (row.status === 'fertig') {
        S.jobs = S.jobs.filter((j) => j.id !== row.id)
        if (row.recipe_id) {
          if (!recipeById(row.recipe_id)) {
            const r = await api.recipe(row.recipe_id)
            if (r) { upsert(S.recipes, r); loadImages([r]) }
          }
          const r = recipeById(row.recipe_id)
          if (route().name === 'import' && route().id === row.id) return go(`#/rezept/${row.recipe_id}`)
          if (r && row.requested_by === S.me?.id) toast(`Fertig: ${r.title}`, 'Ansehen', () => go(`#/rezept/${r.id}`))
        }
      } else {
        upsert(S.jobs, row)
      }
    } else if (kind === 'recipe') {
      if (p.eventType === 'DELETE') S.recipes = S.recipes.filter((r) => r.id !== p.old?.id)
      else { upsert(S.recipes, p.new); loadImages([p.new]) }
    }
    refresh()
  })
}

// ---------------------------------------------------------------------------
// Router (#/..., damit der Server nur index.html ausliefern muss)
// ---------------------------------------------------------------------------
function route() {
  const h = location.hash.replace(/^#/, '') || '/'
  let m
  if ((m = h.match(/^\/rezept\/([^/]+)\/bearbeiten$/))) return { name: 'edit', id: m[1] }
  if ((m = h.match(/^\/rezept\/([^/]+)$/))) return { name: 'recipe', id: m[1] }
  if ((m = h.match(/^\/import\/([^/]+)$/))) return { name: 'import', id: m[1] }
  if (h === '/neu') return { name: 'new' }
  return { name: 'home' }
}
function go(hash) {
  if (location.hash === hash) render()
  else location.hash = hash
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0) })

// Neu zeichnen nach Live-Änderungen, aber keine Formulare überschreiben
function refresh() {
  const r = route().name
  if (r === 'home') renderHomeList()
  else if (r === 'import' || r === 'recipe') render()
}

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------
const ICON = {
  heart: (on) => `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" fill="${on ? '#f5a524' : 'none'}" stroke="${on ? '#f5a524' : '#e8e4dc'}" stroke-width="2"/></svg>`,
  search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#a19d95" stroke-width="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  grid: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/></svg>',
  plus: '<svg width="30" height="30" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  heartBar: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/></svg>',
  play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  pdf: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 12v6m-3-3 3 3 3-3"/></svg>',
  print: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/></svg>',
}

function pic(r) {
  const url = r.image_path && S.imgs[r.image_path]
  return `<div class="pic">${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : plateSvg(r)}</div>`
}

function jobCard(j) {
  const err = j.status === 'fehler'
  const step = importStep(j)
  const who = j.requested_by === S.me?.id ? '' : ` · von ${esc(nameOf(j.requested_by))}`
  return `<a class="job ${err ? 'err' : ''}" href="#/import/${esc(j.id)}">
    ${err ? '<span class="errdot">!</span>' : '<span class="ring"></span>'}
    <span><b>${err ? 'Import hat nicht geklappt' : 'Rezept wird angelegt …'}</b>
    <small>${err ? 'Antippen für Details' : esc(step ? IMPORT_STEPS[step - 1] : 'Wartet auf den Start')}${who}</small></span></a>`
}

function toast(text, action, onAction) {
  document.querySelector('.toast')?.remove()
  const t = document.createElement('div')
  t.className = 'toast'
  t.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action)}</button>` : ''}`
  if (action) t.querySelector('button').onclick = () => { t.remove(); onAction() }
  document.body.appendChild(t)
  setTimeout(() => t.remove(), action ? 9000 : 4500)
}

function sheet(html) {
  return new Promise((resolve) => {
    const s = document.createElement('div')
    s.className = 'sheet'
    s.innerHTML = `<div class="in"><div class="grab"></div>${html}</div>`
    s.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]')
      if (e.target === s || b) { s.remove(); resolve(b?.dataset.r ?? null) }
    })
    document.body.appendChild(s)
  })
}
const confirmSheet = (text, ok, danger) =>
  sheet(`<p>${esc(text)}</p><div class="stack"><button class="${danger ? 'btn2 danger' : 'btn'}" data-r="ok">${esc(ok)}</button><button class="btn2" data-r="">Abbrechen</button></div>`).then((r) => r === 'ok')

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------
function viewLogin(error) {
  app.innerHTML = `<form class="login" id="login" autocomplete="on">
    <img class="logo-big" src="/icons/logo.svg" alt="Logo">
    <h1>Unsere <em>Rezepte</em></h1>
    <p class="sub" style="text-align:center">Bitte melde dich an.</p>
    <label for="email">E-Mail</label>
    <input class="field" id="email" type="email" autocomplete="username" required>
    <label for="pw">Passwort</label>
    <input class="field" id="pw" type="password" autocomplete="current-password" required>
    ${error ? `<p class="msg">${esc(error)}</p>` : ''}
    <div style="height:22px"></div>
    <button class="btn" type="submit">Anmelden</button>
  </form>`
  app.querySelector('#login').onsubmit = async (e) => {
    e.preventDefault()
    const btn = e.target.querySelector('button')
    btn.disabled = true
    btn.textContent = 'Einen Moment …'
    try {
      await api.signIn(app.querySelector('#email').value.trim(), app.querySelector('#pw').value)
    } catch (err) {
      viewLogin(err.message)
    }
  }
}

function viewHome() {
  const counts = { kochen: 0, backen: 0 }
  for (const r of S.recipes) counts[r.category]++
  const myName = S.names[S.me?.id] || ''
  app.innerHTML = `
    <div class="head"><img class="logo-sm" src="/icons/logo.svg" alt=""><div>
      <h1>${S.favOnly ? 'Meine <em>Favoriten</em>' : 'Unsere <em>Rezepte</em>'}</h1>
      <p class="sub">${S.recipes.length} ${S.recipes.length === 1 ? 'Rezept' : 'Rezepte'} in der Sammlung</p>
    </div><button class="avatar" id="acct" aria-label="Konto">${esc((myName || '?').slice(0, 1).toUpperCase())}</button></div>
    <div class="search">${ICON.search}<input id="q" type="search" placeholder="Suchen, z. B. „Feta“" value="${esc(S.q)}" enterkeyhint="search" aria-label="Rezepte durchsuchen"></div>
    <div class="tabs" role="tablist">
      <button data-tab="kochen" class="${S.tab === 'kochen' ? 'on' : ''}">Kochen<span>${counts.kochen}</span></button>
      <button data-tab="backen" class="${S.tab === 'backen' ? 'on' : ''}">Backen<span>${counts.backen}</span></button>
    </div>
    <div id="list"></div>
    <nav class="bar">
      <button data-a="all" class="${S.favOnly ? '' : 'on'}">${ICON.grid}Alle</button>
      <button class="fab" data-a="new" aria-label="Rezept hinzufügen">${ICON.plus}</button>
      <button data-a="favs" class="${S.favOnly ? 'on' : ''}">${ICON.heartBar}Favoriten</button>
    </nav>`
  renderHomeList()
  const q = app.querySelector('#q')
  q.oninput = () => { S.q = q.value; renderHomeList() }
  app.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('[data-tab]')
    if (!b) return
    S.tab = b.dataset.tab
    sessionSet('tab', S.tab)
    app.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b))
    renderHomeList()
  }
  app.querySelector('.bar').onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a
    if (a === 'new') return go('#/neu')
    if (a === 'all' || a === 'favs') { S.favOnly = a === 'favs'; viewHome() }
  }
  app.querySelector('#acct').onclick = async () => {
    const r = await sheet(`<p>Angemeldet als <b>${esc(myName || S.me?.email || '')}</b>${api.demo ? ' (Demo)' : ''}</p>
      <div class="stack"><button class="btn2 danger" data-r="out">Abmelden</button><button class="btn2" data-r="">Schließen</button></div>`)
    if (r === 'out') await api.signOut()
  }
}

function renderHomeList() {
  const el = app.querySelector('#list')
  if (!el) return
  // Suche gilt für beide Reiter, damit man nichts übersieht
  const list = S.recipes.filter((r) => (S.q ? true : r.category === S.tab) && (!S.favOnly || S.favs.has(r.id)) && matches(r, S.q))
  const jobs = S.q || S.favOnly ? [] : S.jobs.filter((j) => j.status !== 'fertig')
  const fav = (r) => `<span class="heart">${ICON.heart(S.favs.has(r.id))}</span>`
  const flag = (r) => (r.needs_review ? '<span class="flag">Bitte prüfen</span>' : '')
  const by = (r) => `${r.total_minutes ? minutesText(r.total_minutes) + ' · ' : ''}von ${esc(nameOf(r.added_by))}`
  let html = jobs.map(jobCard).join('')
  if (!list.length) {
    html += `<div class="empty"><div class="pic">${plateSvg({ id: S.tab, category: S.tab })}</div>
      ${S.q ? `Nichts gefunden für „${esc(S.q)}“.` : S.favOnly ? 'Noch keine Favoriten. Tippe in einem Rezept auf das Herz.' : `Noch keine Rezepte zum ${S.tab === 'kochen' ? 'Kochen' : 'Backen'}. Tippe unten auf <b>+</b>.`}</div>`
  } else {
    const [f, ...rest] = list
    html += `<a class="feat" href="#/rezept/${esc(f.id)}">${pic(f)}${flag(f)}${fav(f)}<div class="tx"><b>${esc(f.title)}</b><small>${by(f)} · ${platformName(f.platform)}</small></div></a>`
    html += `<div class="grid">${rest.map((r) => `<a class="tile" href="#/rezept/${esc(r.id)}">${pic(r)}${flag(r)}${fav(r)}<b>${esc(r.title)}</b><small>${by(r)}</small></a>`).join('')}</div>`
  }
  el.innerHTML = html
}

async function viewRecipe(id) {
  let r = recipeById(id)
  if (!r) {
    r = await api.recipe(id)
    if (r) upsert(S.recipes, r)
  }
  if (!r) {
    app.innerHTML = `<a class="back" href="#/">‹ Zurück</a><div class="empty">Dieses Rezept gibt es nicht mehr.</div>`
    return
  }
  const on = S.favs.has(r.id)
  const meta = [r.total_minutes && minutesText(r.total_minutes), r.category === 'backen' ? 'Backen' : 'Kochen', r.servings].filter(Boolean)
  const groups = r.ingredient_groups || []
  app.innerHTML = `
    <div class="hero">${pic(r)}<div class="top2"><a class="hb" href="#/" aria-label="Zurück">‹</a><button class="hb" id="fav" aria-label="${on ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}">${ICON.heart(on)}</button></div></div>
    <h1>${esc(r.title)}</h1>
    <div class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}</div>
    <p class="muted" style="margin:6px 0 0">Hinzugefügt von ${esc(nameOf(r.added_by))}${r.source_author ? ` · Quelle: ${esc(r.source_author)}` : ''}</p>
    ${r.summary ? `<p style="margin:12px 0 0">${esc(r.summary)}</p>` : ''}
    ${r.needs_review ? `<div class="review"><b>Bitte prüfen</b>${(r.review_notes || []).map((n) => `<p>${esc(n)}</p>`).join('') || '<p>Einige Angaben fehlen oder sind geschätzt.</p>'}</div>` : '<div style="height:18px"></div>'}
    <a class="btn" href="${esc(r.source_url)}" target="_blank" rel="noopener">${ICON.play} Video auf ${platformName(r.platform)} ansehen</a>
    <h2>Zutaten${r.servings ? ` <span class="muted" style="font-family:Inter,sans-serif">· ${esc(r.servings)}</span>` : ''}</h2>
    <div class="box">${groups.length ? groups.map((g) => `${g.title ? `<h3>${esc(g.title)}</h3>` : ''}<ul class="ing">${(g.items || []).map((i) => `<li><span class="am">${esc([i.amount, i.unit].filter(Boolean).join(' '))}</span><span>${esc(i.name)}${i.note ? ` <small>(${esc(i.note)})</small>` : ''}</span></li>`).join('')}</ul>`).join('') : '<p class="muted">Keine Zutaten erkannt. Tippe auf „Bearbeiten“, um sie zu ergänzen.</p>'}</div>
    <h2>Zubereitung</h2>
    ${(r.steps || []).length ? `<ol class="st">${r.steps.map((s, i) => `<li data-n="${i + 1}">${esc(s)}</li>`).join('')}</ol>` : '<p class="muted">Keine Schritte erkannt.</p>'}
    ${(r.tags || []).length ? `<div class="tags">${r.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
    <div style="height:26px"></div>
    <div class="row2"><button class="btn2" id="pdf">${ICON.pdf} PDF</button><button class="btn2" id="printBtn">${ICON.print} Drucken</button></div>
    <div style="height:10px"></div>
    <a class="btn2" href="#/rezept/${esc(r.id)}/bearbeiten">Bearbeiten</a>`

  app.querySelector('#fav').onclick = async (e) => {
    const now = !S.favs.has(r.id)
    now ? S.favs.add(r.id) : S.favs.delete(r.id)
    e.currentTarget.innerHTML = ICON.heart(now)
    try { await api.setFavorite(r.id, now) } catch (err) {
      now ? S.favs.delete(r.id) : S.favs.add(r.id)
      e.currentTarget.innerHTML = ICON.heart(!now)
      toast('Favorit konnte nicht gespeichert werden.')
    }
  }
  app.querySelector('#pdf').onclick = async (e) => {
    const b = e.currentTarget
    b.disabled = true
    b.textContent = 'PDF wird erstellt …'
    try {
      const { recipePdf, imageToDataUrl, shareOrDownload, pdfFileName } = await import('./pdf.js')
      const img = await imageToDataUrl(r.image_path && S.imgs[r.image_path])
      const blob = await recipePdf(r, { imageDataUrl: img, addedBy: nameOf(r.added_by) })
      const res = await shareOrDownload(blob, pdfFileName(r), r.title)
      if (res === 'downloaded') toast('PDF wurde gespeichert (Ordner „Downloads“).')
    } catch (err) {
      toast('PDF konnte nicht erstellt werden: ' + err.message)
    } finally {
      b.disabled = false
      b.innerHTML = `${ICON.pdf} PDF`
    }
  }
  app.querySelector("#printBtn").onclick = async () => {
    const { printHtml } = await import('./pdf.js')
    printEl.innerHTML = printHtml(r, { imageUrl: r.image_path && S.imgs[r.image_path], addedBy: nameOf(r.added_by), esc })
    const img = printEl.querySelector('img')
    if (img && !img.complete) await new Promise((res) => { img.onload = img.onerror = res; setTimeout(res, 3000) })
    window.print()
  }
}

function viewNew() {
  const cat = S.newCat
  app.innerHTML = `
    <a class="back" href="#/">‹ Zurück</a>
    <h1 style="margin-top:16px">Neues <em>Rezept</em></h1>
    <p class="sub">Link vom Reel einfügen, den Rest macht die App.</p>
    <form id="nf">
      <label for="url">Link vom Reel</label>
      <textarea class="field" id="url" rows="3" placeholder="https://www.instagram.com/reel/…" inputmode="url">${esc(S.newUrl)}</textarea>
      <div style="height:10px"></div>
      <button class="btn2" type="button" id="paste">Aus Zwischenablage einfügen</button>
      <label>Kategorie</label>
      <div class="chips" id="cats">
        <button type="button" data-c="" class="${!cat ? 'on' : ''}">Automatisch</button>
        <button type="button" data-c="kochen" class="${cat === 'kochen' ? 'on' : ''}">Kochen</button>
        <button type="button" data-c="backen" class="${cat === 'backen' ? 'on' : ''}">Backen</button>
      </div>
      <p class="msg" id="err" hidden></p>
      <div style="height:22px"></div>
      <button class="btn" type="submit">Rezept anlegen</button>
      <p class="muted" style="margin:14px 2px 0">Dauert etwa 3 bis 10 Minuten. Du kannst die App solange schließen.</p>
    </form>
    <div class="tip"><b>Noch schneller</b>In Instagram oder Facebook beim Reel auf <b style="display:inline">Teilen</b> tippen und <b style="display:inline">Rezepte</b> auswählen. Der Import startet dann von selbst.</div>`
  const url = app.querySelector('#url')
  const err = app.querySelector('#err')
  url.oninput = () => { S.newUrl = url.value; err.hidden = true }
  app.querySelector('#cats').onclick = (e) => {
    const b = e.target.closest('[data-c]')
    if (!b) return
    S.newCat = b.dataset.c || null
    app.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('on', x === b))
  }
  app.querySelector('#paste').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText()
      url.value = extractUrl(t) || t
      S.newUrl = url.value
    } catch {
      err.textContent = 'Einfügen wurde nicht erlaubt. Halte stattdessen lange in das Feld und tippe auf „Einfügen“.'
      err.hidden = false
    }
  }
  app.querySelector('#nf').onsubmit = async (e) => {
    e.preventDefault()
    const link = extractUrl(url.value)
    if (!link || !isSupportedUrl(link)) {
      err.textContent = 'Bitte einen Link von Instagram oder Facebook einfügen.'
      err.hidden = false
      return
    }
    const btn = e.target.querySelector('[type=submit]')
    btn.disabled = true
    try {
      const job = await api.createJob(link, S.newCat)
      upsert(S.jobs, job)
      S.newUrl = ''
      S.newCat = null
      go(`#/import/${job.id}`)
    } catch (ex) {
      err.textContent = 'Das hat nicht geklappt: ' + ex.message
      err.hidden = false
      btn.disabled = false
    }
  }
}

async function viewImport(id) {
  let j = S.jobs.find((x) => x.id === id)
  if (!j) j = await api.job(id)
  if (j && j.status === 'fertig' && j.recipe_id) return go(`#/rezept/${j.recipe_id}`)
  if (!j) {
    app.innerHTML = `<a class="back" href="#/">‹ Zurück</a><div class="empty">Dieser Import ist nicht mehr da. Vielleicht ist das Rezept schon fertig.</div><a class="btn" href="#/">Zur Rezeptliste</a>`
    return
  }
  const step = importStep(j)
  const err = j.status === 'fehler'
  const mine = j.requested_by === S.me?.id
  const steps = IMPORT_STEPS.map((t, i) => {
    const n = i + 1
    const c = n < step ? 'd' : n === step && !err ? 'c' : ''
    return `<li class="${c}"><span class="dot">${c === 'd' ? '✓' : ''}</span>${t}${c === 'c' ? ' …' : ''}</li>`
  }).join('')
  app.innerHTML = `
    <a class="back" href="#/">‹ Zurück</a>
    <div class="pic impic">${plateSvg({ id: j.id, category: j.category_hint || 'kochen' })}</div>
    <h1 style="text-align:center">${err ? 'Hat nicht <em>geklappt</em>' : j.status === 'wartend' ? 'Gleich geht’s <em>los</em>' : 'Wird <em>angelegt</em>'}</h1>
    <p class="muted" style="text-align:center;overflow-wrap:anywhere">${esc(j.url.replace(/^https?:\/\/(www\.)?/, ''))}<br>Eingefügt von ${esc(nameOf(j.requested_by))} · ${timeAgo(j.created_at)}</p>
    ${err ? `<div class="review"><b>Was ist passiert?</b><p>${esc(j.error || 'Unbekannter Fehler')}</p></div>` : `<div class="box" style="margin-top:18px"><ul class="prog">${steps}</ul></div>`}
    <p class="muted" style="margin:16px 2px">${err ? 'Oft hilft es, es einfach nochmal zu versuchen. Private Reels kann die App nicht laden.' : j.status === 'wartend' ? 'Der Import wartet, bis der vorherige fertig ist.' : 'Meist fertig in 3 bis 10 Minuten. Du kannst die App schließen, das Rezept erscheint dann von selbst in der Liste.'}</p>
    <div class="stack">
      ${err && mine ? '<button class="btn" id="retry">Nochmal versuchen</button>' : ''}
      ${!err ? '<a class="btn" href="#/">Weiter stöbern</a>' : ''}
      ${mine ? `<button class="btn2 danger" id="del">${err ? 'Entfernen' : 'Import abbrechen'}</button>` : ''}
    </div>`
  app.querySelector('#retry')?.addEventListener('click', async () => {
    try {
      await api.retryJob(j.id)
      upsert(S.jobs, { id: j.id, status: 'wartend', error: null, progress: null })
      render()
    } catch (e) { toast('Ging nicht: ' + e.message) }
  })
  app.querySelector('#del')?.addEventListener('click', async () => {
    if (!(await confirmSheet(err ? 'Diesen Import entfernen?' : 'Import wirklich abbrechen?', err ? 'Entfernen' : 'Abbrechen', true))) return
    try {
      await api.deleteJob(j.id)
      S.jobs = S.jobs.filter((x) => x.id !== j.id)
      go('#/')
    } catch (e) { toast('Ging nicht: ' + e.message) }
  })
}

async function viewEdit(id) {
  const r = recipeById(id) || (await api.recipe(id))
  if (!r) return go('#/')
  let cat = r.category
  const mine = r.added_by === S.me?.id
  app.innerHTML = `
    <a class="back" href="#/rezept/${esc(r.id)}">‹ Abbrechen</a>
    <h1 style="margin-top:16px"><em>Bearbeiten</em></h1>
    ${r.needs_review && (r.review_notes || []).length ? `<div class="review"><b>Hinweis vom Import</b>${r.review_notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}
    <form id="ef">
      <label for="t">Titel</label>
      <input class="field" id="t" value="${esc(r.title)}" required>
      <label>Kategorie</label>
      <div class="chips" id="ec"><button type="button" data-c="kochen" class="${cat === 'kochen' ? 'on' : ''}">Kochen</button><button type="button" data-c="backen" class="${cat === 'backen' ? 'on' : ''}">Backen</button></div>
      <div class="row2">
        <div><label for="sv">Menge</label><input class="field" id="sv" value="${esc(r.servings || '')}" placeholder="4 Portionen"></div>
        <div><label for="tm">Gesamtzeit (Min)</label><input class="field" id="tm" type="number" inputmode="numeric" min="0" value="${r.total_minutes ?? ''}"></div>
      </div>
      <label for="ing">Zutaten, eine pro Zeile</label>
      <textarea class="field" id="ing" rows="9">${esc(ingredientsToText(r.ingredient_groups))}</textarea>
      <p class="muted" style="margin:6px 2px 0;font-size:14px">Gruppen wie „Teig:“ als eigene Zeile mit Doppelpunkt.</p>
      <label for="st">Zubereitung, ein Schritt pro Zeile</label>
      <textarea class="field" id="st" rows="9">${esc((r.steps || []).join('\n'))}</textarea>
      <label for="sm">Kurzbeschreibung</label>
      <textarea class="field" id="sm" rows="2">${esc(r.summary || '')}</textarea>
      ${r.needs_review ? '<label class="check"><input type="checkbox" id="ok" checked> Ich habe das Rezept geprüft</label>' : ''}
      <p class="msg" id="err" hidden></p>
      <div style="height:22px"></div>
      <button class="btn" type="submit">Speichern</button>
    </form>
    ${mine ? '<div style="height:28px"></div><button class="btn2 danger" id="del">Rezept löschen</button>' : ''}`
  app.querySelector('#ec').onclick = (e) => {
    const b = e.target.closest('[data-c]')
    if (!b) return
    cat = b.dataset.c
    app.querySelectorAll('#ec [data-c]').forEach((x) => x.classList.toggle('on', x === b))
  }
  app.querySelector('#ef').onsubmit = async (e) => {
    e.preventDefault()
    const v = (s) => app.querySelector(s).value
    const tm = parseInt(v('#tm'), 10)
    const patch = {
      title: v('#t').trim() || r.title,
      category: cat,
      servings: v('#sv').trim() || null,
      total_minutes: Number.isFinite(tm) && tm >= 0 ? tm : null,
      ingredient_groups: textToIngredients(v('#ing')),
      steps: textToSteps(v('#st')),
      summary: v('#sm').trim() || null,
    }
    const ok = app.querySelector('#ok')
    if (ok?.checked) { patch.needs_review = false; patch.review_notes = [] }
    const btn = e.target.querySelector('[type=submit]')
    btn.disabled = true
    try {
      const saved = await api.updateRecipe(r.id, patch)
      upsert(S.recipes, saved)
      toast('Gespeichert.')
      go(`#/rezept/${r.id}`)
    } catch (ex) {
      const err = app.querySelector('#err')
      err.textContent = 'Speichern hat nicht geklappt: ' + ex.message
      err.hidden = false
      btn.disabled = false
    }
  }
  app.querySelector('#del')?.addEventListener('click', async () => {
    if (!(await confirmSheet(`„${r.title}“ für alle löschen? Das lässt sich nicht rückgängig machen.`, 'Löschen', true))) return
    try {
      await api.deleteRecipe(r.id)
      S.recipes = S.recipes.filter((x) => x.id !== r.id)
      go('#/')
    } catch (ex) { toast('Löschen ging nicht: ' + ex.message) }
  })
}

// ---------------------------------------------------------------------------
async function render() {
  if (!S.session) return viewLogin()
  if (!S.loaded) {
    app.innerHTML = '<div class="ring spinner"></div>'
    return
  }
  const r = route()
  if (r.name === 'recipe') return viewRecipe(r.id)
  if (r.name === 'edit') return viewEdit(r.id)
  if (r.name === 'new') return viewNew()
  if (r.name === 'import') return viewImport(r.id)
  return viewHome()
}

async function onSession(session) {
  const was = S.session?.user?.id
  S.session = session
  if (!session) {
    S.loaded = false
    unsubscribe?.()
    return render()
  }
  if (was === session.user.id) return // z. B. Token erneuert
  S.me = session.user
  render()
  try {
    await loadAll()
  } catch (e) {
    app.innerHTML = `<div class="empty">Der Server ist gerade nicht erreichbar.<br><small>${esc(e.message)}</small></div><button class="btn" onclick="location.reload()">Nochmal versuchen</button>`
    return
  }
  live()
  if (!(await handlePendingShare())) render()
}

if (api.demo) {
  const n = document.createElement('div')
  n.className = 'demo-note'
  n.textContent = 'Demo'
  document.body.appendChild(n)
}
api.onAuthChange((s) => onSession(s))
api.session().then(onSession)
