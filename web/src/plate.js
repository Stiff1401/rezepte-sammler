// Gezeichneter Teller als Platzhalter, solange (oder falls) kein Vorschaubild aus dem Reel da ist.

let uid = 0
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7) >>> 0
const rnd = (seed) => {
  let s = (seed % 2147483646) + 1
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

const KOCHEN = [
  ['pasta', '#e0462f'], ['curry', '#e89a1c'], ['veg', '#7fb04a'], ['pasta', '#9c3b1b'], ['curry', '#c8742a'],
]
const BACKEN = [
  ['spiral', '#c47a3a'], ['cake', '#d9a441'], ['loaf', '#a0682f'], ['cookie', '#5a3520'],
]

export function plateSvg(recipe) {
  const h = hash(recipe?.id || recipe?.title || 'x')
  const list = recipe?.category === 'backen' ? BACKEN : KOCHEN
  const [k, f] = list[h % list.length]
  const q = rnd(h)
  const g = 'pl' + ++uid
  let food = ''
  if (k === 'pasta') {
    food = `<circle cx="100" cy="104" r="46" fill="${f}"/>`
    for (let i = 0; i < 16; i++) {
      const x = 64 + q() * 72, y = 72 + q() * 62
      food += `<path d="M${x - 12} ${y} q6 -8 12 0 t12 0" stroke="#f3d9a0" stroke-width="3.2" fill="none" stroke-linecap="round"/>`
    }
  } else if (k === 'curry') {
    food = `<circle cx="100" cy="104" r="48" fill="${f}"/><path d="M58 96 a42 42 0 0 1 44 -38 a30 30 0 0 0 -4 40z" fill="#f4efe3"/>`
    for (let i = 0; i < 9; i++) {
      const x = 90 + q() * 34, y = 86 + q() * 38
      food += `<rect x="${x}" y="${y}" width="11" height="9" rx="2.5" fill="#f6d7a6" transform="rotate(${q() * 90} ${x} ${y})"/>`
    }
  } else if (k === 'veg') {
    const cs = ['#e0462f', '#f0a202', '#7fb04a', '#7a3f8f', '#f5ecd8']
    for (let i = 0; i < 18; i++) {
      const a = q() * 6.28, d = q() * 38, x = 100 + Math.cos(a) * d, y = 104 + Math.sin(a) * d
      food += `<rect x="${x - 9}" y="${y - 7}" width="18" height="14" rx="5" fill="${cs[i % 5]}" transform="rotate(${q() * 90} ${x} ${y})"/>`
    }
  } else if (k === 'spiral') {
    for (let i = 0; i < 3; i++) {
      const x = [78, 122, 100][i], y = [92, 92, 126][i]
      food += `<circle cx="${x}" cy="${y}" r="24" fill="${f}"/><path d="M${x} ${y} m0 -3 a3 3 0 1 1 -3 3 a8 8 0 0 1 8 -8 a13 13 0 0 1 13 13 a18 18 0 0 1 -18 18" stroke="#f3dcb5" stroke-width="3.5" fill="none"/>`
    }
  } else if (k === 'cake') {
    food = `<path d="M100 104 L150 84 A54 54 0 0 1 150 124 Z" fill="#e8c27a"/><path d="M100 104 L60 70 A54 54 0 0 1 150 84 Z" fill="${f}"/><path d="M100 104 L60 70 A54 54 0 0 0 52 120 Z" fill="#c99a52"/>`
  } else if (k === 'loaf') {
    food = `<rect x="56" y="78" width="88" height="54" rx="20" fill="${f}"/><rect x="56" y="78" width="88" height="20" rx="10" fill="#c48a4a"/>`
    for (let i = 0; i < 3; i++) food += `<path d="M${76 + i * 22} 84 l10 12" stroke="#5a3a1c" stroke-width="4" stroke-linecap="round"/>`
  } else {
    for (let i = 0; i < 4; i++) {
      const x = [80, 122, 86, 124][i], y = [86, 90, 124, 128][i]
      food += `<circle cx="${x}" cy="${y}" r="21" fill="#c98b52"/>`
      for (let j = 0; j < 4; j++) food += `<circle cx="${x - 10 + q() * 20}" cy="${y - 10 + q() * 20}" r="3.6" fill="${f}"/>`
    }
  }
  let garn = ''
  for (let i = 0; i < 6; i++) {
    const a = q() * 6.28, d = 86 + q() * 14, x = 100 + Math.cos(a) * d * 1.25, y = 104 + Math.sin(a) * d * 0.9
    garn += i % 3 === 0
      ? `<circle cx="${x}" cy="${y}" r="${7 + q() * 5}" fill="#c8321f"/>`
      : `<path d="M${x} ${y} q8 -10 16 0 q-8 10 -16 0z" fill="#4f8a3a" transform="rotate(${q() * 180} ${x} ${y})"/>`
  }
  return `<svg class="plate" viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><radialGradient id="${g}" cx=".5" cy=".42" r=".65"><stop offset="0" stop-color="#26262a"/><stop offset="1" stop-color="#0d0d0f"/></radialGradient><radialGradient id="${g}p" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#3a3a3e"/><stop offset="1" stop-color="#18181a"/></radialGradient></defs><rect width="200" height="200" fill="url(#${g})"/>${garn}<ellipse cx="104" cy="118" rx="74" ry="66" fill="#000" opacity=".55"/><circle cx="100" cy="104" r="68" fill="url(#${g}p)"/><circle cx="100" cy="104" r="68" fill="none" stroke="#55555a"/><circle cx="100" cy="104" r="54" fill="#141416"/>${food}</svg>`
}
