// Zugriff auf Supabase (self-hosted). Alle Seiten sprechen nur über diese Funktionen mit dem Server,
// damit der Demo-Modus (api-demo.js) dieselbe Schnittstelle anbieten kann.
import { createClient } from '@supabase/supabase-js'

const RECIPE_COLS =
  'id,source_url,platform,source_author,title,summary,category,servings,prep_minutes,total_minutes,' +
  'ingredient_groups,steps,tags,needs_review,review_notes,image_path,added_by,created_at,updated_at'

export function createSupabaseApi({ supabaseUrl, supabaseAnonKey }) {
  const sb = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  })
  const signedCache = new Map() // image_path -> { url, until }

  const must = ({ data, error }) => {
    if (error) throw new Error(error.message)
    return data
  }

  return {
    demo: false,

    async session() {
      const { data } = await sb.auth.getSession()
      return data.session
    },
    onAuthChange(cb) {
      sb.auth.onAuthStateChange((_event, session) => cb(session))
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) {
        if (/invalid/i.test(error.message)) throw new Error('E-Mail oder Passwort stimmt nicht.')
        throw new Error(error.message)
      }
    },
    async signOut() {
      await sb.auth.signOut()
    },
    async me() {
      const { data } = await sb.auth.getUser()
      return data.user
    },

    async profiles() {
      return must(await sb.from('profiles').select('id,display_name'))
    },
    async recipes() {
      return must(await sb.from('recipes').select(RECIPE_COLS).order('created_at', { ascending: false }))
    },
    async recipe(id) {
      return must(await sb.from('recipes').select(RECIPE_COLS).eq('id', id).maybeSingle())
    },
    async updateRecipe(id, patch) {
      return must(await sb.from('recipes').update(patch).eq('id', id).select(RECIPE_COLS).single())
    },
    async deleteRecipe(id) {
      must(await sb.from('recipes').delete().eq('id', id))
    },

    async favorites() {
      const rows = must(await sb.from('favorites').select('recipe_id'))
      return new Set(rows.map((r) => r.recipe_id))
    },
    async setFavorite(recipeId, on) {
      if (on) must(await sb.from('favorites').upsert({ recipe_id: recipeId }))
      else must(await sb.from('favorites').delete().eq('recipe_id', recipeId))
    },

    async jobs() {
      return must(
        await sb
          .from('import_jobs')
          .select('id,url,status,progress,error,recipe_id,category_hint,requested_by,created_at,started_at,finished_at')
          .neq('status', 'fertig')
          .order('created_at', { ascending: false }),
      )
    },
    async job(id) {
      return must(await sb.from('import_jobs').select('*').eq('id', id).maybeSingle())
    },
    async createJob(url, categoryHint) {
      return must(
        await sb
          .from('import_jobs')
          .insert({ url, category_hint: categoryHint || null })
          .select('*')
          .single(),
      )
    },
    async retryJob(id) {
      must(await sb.rpc('retry_import_job', { job_id: id }))
    },
    async deleteJob(id) {
      must(await sb.from('import_jobs').delete().eq('id', id))
    },

    // Bilder liegen im privaten Bucket; signierte Links gelten eine Stunde.
    async imageUrls(paths) {
      const now = Date.now()
      const missing = [...new Set(paths.filter((p) => p && !(signedCache.get(p)?.until > now)))]
      if (missing.length) {
        const { data, error } = await sb.storage.from('rezept-bilder').createSignedUrls(missing, 3600)
        if (!error && data) {
          for (const d of data) if (d.signedUrl) signedCache.set(d.path, { url: d.signedUrl, until: now + 3500_000 })
        }
      }
      const out = {}
      for (const p of paths) if (p && signedCache.has(p)) out[p] = signedCache.get(p).url
      return out
    },

    // Änderungen an Aufträgen und Rezepten live mitbekommen
    subscribe(onChange) {
      const ch = sb
        .channel('rezepte-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'import_jobs' }, (p) => onChange('job', p))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'recipes' }, (p) => onChange('recipe', p))
        .subscribe()
      return () => sb.removeChannel(ch)
    },
  }
}
