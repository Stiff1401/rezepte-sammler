// Demo-Modus: läuft ohne Server mit Beispielrezepten im Speicher.
// Aktiv, wenn config.js keine Supabase-Daten enthält oder die Adresse ?demo hat.

const ME = { id: 'u-stiff', email: 'stiff@example.org' }
const PROFILES = [
  { id: 'u-stiff', display_name: 'Stiff' },
  { id: 'u-mama', display_name: 'Mama' },
]

const g = (title, ...items) => ({
  title,
  items: items.map(([amount, unit, name, note]) => ({ amount, unit, name, note: note || null })),
})

const now = Date.now()
const ago = (min) => new Date(now - min * 60000).toISOString()

let recipes = [
  {
    id: 'r1', category: 'kochen', title: 'Cremige Tomaten-Feta-Pasta', platform: 'instagram', source_author: '@pastaliebe',
    source_url: 'https://www.instagram.com/reel/DgfD9F2si79/', added_by: 'u-mama', total_minutes: 25, prep_minutes: 10,
    servings: '4 Portionen', summary: 'Ofen-Feta mit Kirschtomaten, zu einer cremigen Soße zerdrückt.', tags: ['pasta', 'vegetarisch', 'ofengericht'],
    ingredient_groups: [g(null, ['400', 'g', 'Spaghetti'], ['1', 'Block', 'Feta', '200 g'], ['500', 'g', 'Kirschtomaten'], ['3', null, 'Knoblauchzehen'], ['4', 'EL', 'Olivenöl'], ['1', 'Handvoll', 'Basilikum'])],
    steps: ['Tomaten, Knoblauch und Öl in eine Auflaufform geben, den Feta in die Mitte legen.', 'Bei 200 °C etwa 25 Minuten backen.', 'Nudeln kochen. Feta und Tomaten zerdrücken und mit den Nudeln mischen.', 'Mit Basilikum bestreuen.'],
    needs_review: false, review_notes: [], image_path: null, created_at: ago(60 * 26),
  },
  {
    id: 'r2', category: 'kochen', title: 'Hähnchen-Curry mit Kokosmilch', platform: 'facebook', source_author: 'Schnell & Lecker',
    source_url: 'https://www.facebook.com/reel/1139122425207343', added_by: 'u-stiff', total_minutes: 35, servings: '4 Portionen',
    summary: 'Mildes rotes Curry, in einer Pfanne gekocht.', tags: ['hähnchen', 'curry'],
    ingredient_groups: [g(null, ['600', 'g', 'Hähnchenbrust'], ['400', 'ml', 'Kokosmilch'], ['2', 'EL', 'rote Currypaste'], ['1', null, 'Paprika'], ['1', null, 'Zwiebel'], ['200', 'g', 'Reis'])],
    steps: ['Reis nach Packung kochen.', 'Hähnchen würfeln und scharf anbraten.', 'Zwiebel, Paprika und Currypaste dazugeben und kurz mitbraten.', 'Mit Kokosmilch ablöschen und 15 Minuten köcheln lassen.'],
    needs_review: false, review_notes: [], image_path: null, created_at: ago(60 * 50),
  },
  {
    id: 'r3', category: 'kochen', title: 'Ofengemüse mit Halloumi', platform: 'instagram', source_author: '@gruenkochen',
    source_url: 'https://www.instagram.com/reel/DghLQcCtwWr/', added_by: 'u-stiff', total_minutes: 40, servings: '2 Portionen',
    summary: 'Buntes Blechgemüse, zum Schluss mit gebräuntem Halloumi.', tags: ['vegetarisch', 'blech'],
    ingredient_groups: [g(null, ['1–2', null, 'Zucchini', 'im Video: 1'], ['250', 'g', 'Halloumi'], ['2', null, 'Paprika'], ['1', null, 'rote Zwiebel'], ['3', 'EL', 'Olivenöl'])],
    steps: ['Gemüse grob schneiden und mit Öl mischen.', 'Bei 220 °C 25 Minuten rösten.', 'Halloumi in Scheiben dazulegen und 10 Minuten weiterbacken.'],
    needs_review: true, review_notes: ['Im Video wird 1 Zucchini verwendet, in der Beschreibung 2. Bitte Menge prüfen.'], image_path: null, created_at: ago(60 * 70),
  },
  {
    id: 'r5', category: 'backen', title: 'Zimtschnecken vom Blech', platform: 'instagram', source_author: '@backhaus.anna',
    source_url: 'https://www.instagram.com/reel/Dxyz123/', added_by: 'u-mama', total_minutes: 110, prep_minutes: 30, servings: '1 Blech',
    summary: 'Weiche Hefeschnecken dicht an dicht gebacken.', tags: ['hefeteig', 'zimt'],
    ingredient_groups: [
      g('Teig', ['500', 'g', 'Mehl'], ['250', 'ml', 'Milch', 'lauwarm'], ['1', 'Würfel', 'Hefe'], ['80', 'g', 'Butter'], ['50', 'g', 'Zucker']),
      g('Füllung', ['80', 'g', 'Butter', 'weich'], ['100', 'g', 'brauner Zucker'], ['2', 'EL', 'Zimt']),
    ],
    steps: ['Hefe in der Milch auflösen, mit Mehl, Butter und Zucker zu einem glatten Teig kneten. 1 Stunde gehen lassen.', 'Teig ausrollen, mit Butter bestreichen, mit Zucker und Zimt bestreuen.', 'Aufrollen, in 12 Scheiben schneiden und aufs Blech setzen.', 'Bei 180 °C 20 Minuten backen.'],
    needs_review: false, review_notes: [], image_path: null, created_at: ago(60 * 30),
  },
  {
    id: 'r6', category: 'backen', title: 'Saftiger Apfelkuchen', platform: 'facebook', source_author: 'Omas Rezepte',
    source_url: 'https://www.facebook.com/reel/1916881339720726', added_by: 'u-stiff', total_minutes: 70, servings: '1 Springform (26 cm)',
    summary: 'Rührteig mit dicht gelegten Apfelspalten.', tags: ['kuchen', 'äpfel'],
    ingredient_groups: [g(null, ['4', null, 'Äpfel'], ['200', 'g', 'Mehl'], ['150', 'g', 'Zucker'], ['150', 'g', 'Butter'], ['3', null, 'Eier'], ['1', 'Pck.', 'Backpulver'])],
    steps: ['Butter, Zucker und Eier schaumig schlagen.', 'Mehl und Backpulver unterheben.', 'Teig in die Form geben, Apfelspalten darauflegen.', 'Bei 175 °C etwa 45 Minuten backen.'],
    needs_review: false, review_notes: [], image_path: null, created_at: ago(60 * 80),
  },
  {
    id: 'r7', category: 'backen', title: 'Bananenbrot ohne Zucker', platform: 'instagram', source_author: '@fitbacken',
    source_url: 'https://www.instagram.com/reel/Dbanana1/', added_by: 'u-mama', total_minutes: 60, servings: '1 Kastenform',
    summary: null, tags: ['ohne zucker'],
    ingredient_groups: [g(null, ['3', null, 'reife Bananen'], ['2', null, 'Eier'], ['200', 'g', 'Dinkelmehl'], ['1', 'TL', 'Backpulver'], ['50', 'g', 'Walnüsse'])],
    steps: ['Bananen zerdrücken und mit den Eiern verrühren.', 'Mehl, Backpulver und Nüsse unterheben.', 'In die Kastenform füllen und bei 180 °C etwa 50 Minuten backen.'],
    needs_review: true, review_notes: ['Die Backzeit wurde nur gesprochen und war schwer zu verstehen. Bitte im Video nachhören.'], image_path: null, created_at: ago(60 * 100),
  },
]

let favs = new Set(['r1', 'r6'])
let jobs = [
  { id: 'j1', url: 'https://www.instagram.com/reel/DhNeu42/', status: 'laeuft', progress: 'Ton wird transkribiert', error: null, recipe_id: null, category_hint: null, requested_by: 'u-stiff', created_at: ago(3), started_at: ago(3) },
]
const listeners = new Set()
const emit = (kind, eventType, row) => listeners.forEach((cb) => cb(kind, { eventType, new: row, old: row }))
const clone = (x) => structuredClone(x)
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms))

// Demo-Import: läuft in ca. 20 Sekunden durch
function simulate(job) {
  const steps = ['Reel wird geladen', 'Ton wird transkribiert', 'Standbilder werden erstellt', 'Rezept wird erstellt']
  let i = 0
  job.status = 'laeuft'
  const tick = () => {
    if (!jobs.includes(job)) return
    if (i < steps.length) {
      job.progress = steps[i++]
      emit('job', 'UPDATE', clone(job))
      setTimeout(tick, 5000)
      return
    }
    const r = {
      id: 'r' + Math.random().toString(36).slice(2, 8), category: job.category_hint || 'kochen', title: 'Gnocchi aus der Pfanne',
      platform: job.url.includes('facebook') ? 'facebook' : 'instagram', source_author: '@pfannenglueck', source_url: job.url,
      added_by: job.requested_by, total_minutes: 20, servings: '2 Portionen', summary: 'Knusprige Gnocchi mit Spinat und Parmesan.', tags: ['schnell'],
      ingredient_groups: [g(null, ['400', 'g', 'Gnocchi', 'Beschreibung: 500 g'], ['150', 'g', 'Spinat'], ['100', 'ml', 'Sahne'], ['50', 'g', 'Parmesan'])],
      steps: ['Gnocchi in Butter goldbraun braten.', 'Spinat dazugeben und zusammenfallen lassen.', 'Sahne und Parmesan unterrühren.'],
      needs_review: true, review_notes: ['In der Beschreibung stehen 500 g Gnocchi, im Video werden 400 g gesagt. Bitte Menge prüfen.'],
      image_path: null, created_at: new Date().toISOString(),
    }
    recipes.unshift(r)
    emit('recipe', 'INSERT', clone(r))
    job.status = 'fertig'
    job.recipe_id = r.id
    job.progress = 'Fertig'
    emit('job', 'UPDATE', clone(job))
    jobs = jobs.filter((j) => j !== job)
  }
  setTimeout(tick, 800)
}

export function createDemoApi() {
  let session = { user: ME }
  const authCbs = new Set()
  return {
    demo: true,
    async session() { return session },
    onAuthChange(cb) { authCbs.add(cb) },
    async signIn() { session = { user: ME }; authCbs.forEach((cb) => cb(session)) },
    async signOut() { session = null; authCbs.forEach((cb) => cb(null)) },
    async me() { return ME },
    async profiles() { return clone(PROFILES) },
    async recipes() { await wait(); return clone(recipes) },
    async recipe(id) { await wait(60); return clone(recipes.find((r) => r.id === id) || null) },
    async updateRecipe(id, patch) {
      const r = recipes.find((x) => x.id === id)
      Object.assign(r, patch, { updated_at: new Date().toISOString() })
      emit('recipe', 'UPDATE', clone(r))
      return clone(r)
    },
    async deleteRecipe(id) {
      recipes = recipes.filter((r) => r.id !== id)
      emit('recipe', 'DELETE', { id })
    },
    async favorites() { return new Set(favs) },
    async setFavorite(id, on) { on ? favs.add(id) : favs.delete(id) },
    async jobs() { return clone(jobs.filter((j) => j.status !== 'fertig')) },
    async job(id) { return clone(jobs.find((j) => j.id === id) || null) },
    async createJob(url, category_hint) {
      const j = { id: 'j' + Date.now(), url, status: 'wartend', progress: null, error: null, recipe_id: null, category_hint: category_hint || null, requested_by: ME.id, created_at: new Date().toISOString(), started_at: null }
      jobs.unshift(j)
      emit('job', 'INSERT', clone(j))
      simulate(j)
      return clone(j)
    },
    async retryJob(id) { const j = jobs.find((x) => x.id === id); if (j) { j.error = null; simulate(j) } },
    async deleteJob(id) { jobs = jobs.filter((j) => j.id !== id); emit('job', 'DELETE', { id }) },
    async imageUrls() { return {} },
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb) },
  }
}
