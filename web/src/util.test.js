import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractUrl, isSupportedUrl, parseIngredient, ingredientsToText, textToIngredients, textToSteps, importStep } from './util.js'

test('extractUrl holt den Link aus geteiltem Text', () => {
  assert.equal(
    extractUrl(null, 'Schau dir das an https://www.instagram.com/reel/DgfD9F2si79/?igsh=abc123 cool!'),
    'https://www.instagram.com/reel/DgfD9F2si79/?igsh=abc123',
  )
  assert.equal(extractUrl('', '', 'https://fb.watch/xyz/.'), 'https://fb.watch/xyz/')
  assert.equal(extractUrl('nur text'), '')
})

test('isSupportedUrl', () => {
  assert.ok(isSupportedUrl('https://www.instagram.com/reel/abc/'))
  assert.ok(isSupportedUrl('https://m.facebook.com/reel/123'))
  assert.ok(isSupportedUrl('https://fb.watch/abc'))
  assert.ok(!isSupportedUrl('https://youtube.com/watch?v=1'))
  assert.ok(!isSupportedUrl('kein link'))
})

test('parseIngredient', () => {
  assert.deepEqual(parseIngredient('500 g Mehl (gesiebt)'), { amount: '500', unit: 'g', name: 'Mehl', note: 'gesiebt' })
  assert.deepEqual(parseIngredient('2 EL Zucker'), { amount: '2', unit: 'EL', name: 'Zucker', note: null })
  assert.deepEqual(parseIngredient('3 Eier'), { amount: '3', unit: null, name: 'Eier', note: null })
  assert.deepEqual(parseIngredient('Salz'), { amount: null, unit: null, name: 'Salz', note: null })
  assert.deepEqual(parseIngredient('1/2 TL Zimt'), { amount: '1/2', unit: 'TL', name: 'Zimt', note: null })
  assert.deepEqual(parseIngredient('1–2 Zucchini'), { amount: '1–2', unit: null, name: 'Zucchini', note: null })
  assert.deepEqual(parseIngredient('1 Glasnudeln'), { amount: '1', unit: null, name: 'Glasnudeln', note: null })
})

test('Zutaten Text hin und zurück', () => {
  const groups = [
    { title: 'Teig', items: [{ amount: '500', unit: 'g', name: 'Mehl', note: null }, { amount: '1', unit: 'Prise', name: 'Salz', note: null }] },
    { title: 'Füllung', items: [{ amount: '100', unit: 'g', name: 'Butter', note: 'weich' }] },
  ]
  const text = ingredientsToText(groups)
  assert.equal(text, 'Teig:\n500 g Mehl\n1 Prise Salz\n\nFüllung:\n100 g Butter (weich)')
  assert.deepEqual(textToIngredients(text), groups)
  assert.deepEqual(textToIngredients('200 g Reis'), [{ title: null, items: [{ amount: '200', unit: 'g', name: 'Reis', note: null }] }])
})

test('textToSteps entfernt Nummern', () => {
  assert.deepEqual(textToSteps('1. Ofen an\n\n2) Teig rühren\n- Backen'), ['Ofen an', 'Teig rühren', 'Backen'])
})

test('importStep', () => {
  assert.equal(importStep({ status: 'wartend' }), 0)
  assert.equal(importStep({ status: 'laeuft', progress: 'Reel wird geladen' }), 1)
  assert.equal(importStep({ status: 'laeuft', progress: 'Ton wird transkribiert' }), 2)
  assert.equal(importStep({ status: 'laeuft', progress: 'Standbilder werden erstellt' }), 3)
  assert.equal(importStep({ status: 'laeuft', progress: 'Rezept wird erstellt' }), 4)
})
