#!/usr/bin/env node
// Bulk-upload product photos. One folder per product (named with the product's slug), photos inside.
//   photos/himalayan-pashmina-shawl/burgundy-1.jpg      -> shown when the "Burgundy" colour is picked
//   photos/himalayan-pashmina-shawl/ivory-1.jpg
//   photos/himalayan-pashmina-shawl/all-1.jpg           -> shown for every colour
// Signs in as YOUR admin account with the public key (no secret keys), so the normal security rules apply.
import { createClient } from '@supabase/supabase-js'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import readline from 'node:readline'
import { MIME, checkFile, orderFiles, parseArgs, parsePhotoName } from './lib/photos.mjs'

function loadEnv() {
  const env = { ...process.env }
  for (const f of ['.env.local', '.env']) {
    if (!existsSync(f)) continue
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
  return env
}

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); else if (s.includes('\n')) process.stdout.write('\n') }
    rl.question(question, (a) => { rl.close(); resolve(a.trim()) })
  })
}

const fail = (msg) => { console.error(`\nERROR: ${msg}\n`); process.exit(1) }

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const env = loadEnv()
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) fail('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing. Fill in .env.local first.')
  if (!existsSync(opts.dir)) fail(`Folder "${opts.dir}" not found. Create it next to package.json and add one sub-folder per product.`)

  const folders = readdirSync(opts.dir).filter((n) => statSync(join(opts.dir, n)).isDirectory())
  if (!folders.length) fail(`No product folders inside "${opts.dir}". Make one folder per product, named with its slug.`)

  const db = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
  const email = env.ADMIN_EMAIL || await ask('Admin email: ')
  const password = env.ADMIN_PASSWORD || await ask('Admin password (hidden): ', true)
  const si = await db.auth.signInWithPassword({ email, password })
  if (si.error) fail(`Could not sign in: ${si.error.message}`)
  const adm = await db.rpc('is_admin')
  if (adm.error || adm.data !== true) fail('That account is not an admin. Run the admin SQL step first.')
  console.log(`Signed in as ${email} (admin).${opts.dryRun ? ' DRY RUN: nothing will be uploaded.' : ''}\n`)

  const manifestPath = join(opts.dir, '.uploaded.json')
  const done = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {}
  const totals = { uploaded: 0, skipped: 0, problems: 0 }

  for (const slug of folders) {
    const prod = await db.from('products').select('id,name,slug').eq('slug', slug).maybeSingle()
    if (prod.error) fail(prod.error.message)
    if (!prod.data) { console.log(`- ${slug}: NO PRODUCT with this slug. Check the folder name. Skipped.`); totals.problems++; continue }
    const product = prod.data
    const vr = await db.from('product_variants').select('color').eq('product_id', product.id)
    const colours = [...new Set((vr.data ?? []).map((v) => v.color).filter(Boolean))]
    const ex = await db.from('product_images').select('id,url,sort_order').eq('product_id', product.id)
    const existing = ex.data ?? []
    const keep = opts.replaceSample ? existing.filter((i) => !i.url.startsWith('/images/sample/')) : existing
    let next = keep.reduce((m, i) => Math.max(m, i.sort_order), -1) + 1

    const parsed = []
    for (const file of readdirSync(join(opts.dir, slug))) {
      if (file.startsWith('.')) continue
      const full = join(opts.dir, slug, file)
      if (!statSync(full).isFile()) continue
      const bad = checkFile(file, statSync(full).size)
      if (bad) { console.log(`  ! ${slug}/${file}: ${bad}. Skipped.`); totals.problems++; continue }
      const info = parsePhotoName(file, colours)
      if (info.unmatched) console.log(`  ? ${slug}/${file}: "${info.unmatched}" is not one of this product's colours (${colours.join(', ') || 'none'}). Will show for ALL colours.`)
      parsed.push({ file, full, ...info })
    }
    console.log(`- ${product.name} (${slug}): ${parsed.length} photo(s), colours: ${colours.join(', ') || 'none'}`)

    let uploadedHere = 0
    for (const p of orderFiles(parsed)) {
      const bytes = readFileSync(p.full)
      const key = `${slug}/${p.file}:${createHash('sha1').update(bytes).digest('hex')}`
      if (done[key]) { console.log(`    = ${p.file}: already uploaded, skipped`); totals.skipped++; continue }
      console.log(`    + ${p.file} -> ${p.colour ?? 'all colours'}`)
      if (opts.dryRun) continue
      const ext = extname(p.file).toLowerCase()
      const path = `${product.id}/${randomUUID()}${ext === '.jpeg' ? '.jpg' : ext}`
      const up = await db.storage.from('product-images').upload(path, bytes, { contentType: MIME[ext], upsert: false })
      if (up.error) { console.log(`    ! upload failed: ${up.error.message}`); totals.problems++; continue }
      const url = db.storage.from('product-images').getPublicUrl(path).data.publicUrl
      const ins = await db.from('product_images').insert({
        product_id: product.id, variant_color: p.colour, url, sort_order: next++,
        alt: `${product.name}${p.colour ? ` in ${p.colour}` : ''}`,
      })
      if (ins.error) { await db.storage.from('product-images').remove([path]); console.log(`    ! could not save: ${ins.error.message}`); totals.problems++; continue }
      done[key] = path; totals.uploaded++; uploadedHere++
      writeFileSync(manifestPath, JSON.stringify(done, null, 2))
    }

    if (opts.replaceSample && !opts.dryRun && uploadedHere > 0) {
      const old = existing.filter((i) => i.url.startsWith('/images/sample/')).map((i) => i.id)
      if (old.length) {
        const del = await db.from('product_images').delete().in('id', old)
        console.log(del.error ? `    ! could not remove sample images: ${del.error.message}` : `    - removed ${old.length} sample placeholder image(s)`)
      }
    }
  }
  console.log(`\nDone. Uploaded: ${totals.uploaded}, already done: ${totals.skipped}, problems: ${totals.problems}.${opts.dryRun ? ' (dry run)' : ''}`)
  process.exit(totals.problems ? 2 : 0)
}
main().catch((e) => fail(e.message))
