// Wearly Phase 1 Data Store
// Uses IndexedDB so each device can hold up to 50+ items per category privately offline.
// Falls back cleanly to localStorage if IndexedDB is unavailable.

const DB_NAME = 'wearly_new_db_v2';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

const LEGACY_KEYS = {
  items: 'wearly_new_v1_items',
  outfits: 'wearly_new_v1_outfits',
  settings: 'wearly_new_v1_settings'
};

export const CATEGORIES = ['Top', 'Bottom', 'Dress', 'Outerwear', 'Footwear', 'Accessory'];
export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free'];

const CATEGORY_ICONS = {
  Top: '<path d="M150 155l26 24c14 13 34 13 48 0l26-24 58 28-24 56-36-14v115H152V225l-36 14-24-56 58-28Z"/>',
  Bottom: '<path d="M142 145h116l16 195h-54l-20-128-20 128h-54l16-195Z"/><path d="M144 176h112"/>',
  Dress: '<path d="M166 135l18 28c9 14 23 14 32 0l18-28 24 22-16 62 46 135H112l46-135-16-62 24-22Z"/><path d="M158 219h84"/>',
  Outerwear: '<path d="M156 140l44 38 44-38 56 32-18 158h-50v-92h-64v92h-50L100 172l56-32Z"/><path d="M200 178v152"/>',
  Footwear: '<path d="M110 262l28-64 38 20c26 14 54 18 82 22 22 4 38 18 38 36v14H108v-20c0-3 1-6 2-8Z"/><path d="M108 272h188"/>',
  Accessory: '<path d="M156 198c0-26 20-46 44-46s44 20 44 46"/><rect x="116" y="198" width="168" height="122" rx="18"/><circle cx="200" cy="248" r="10"/>'
};

export function makeCategoryPlaceholderSvg(category = 'Top', label = '') {
  const iconPath = CATEGORY_ICONS[category] || CATEGORY_ICONS.Top;
  const caption = String(label || category || 'Item')
    .replace(/[<>&"']/g, '')
    .slice(0, 18);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500" viewBox="0 0 400 500">
    <rect width="400" height="500" fill="#24191C"/>
    <rect x="24" y="24" width="352" height="452" rx="22" fill="none" stroke="#3B2E31" stroke-width="2"/>
    <g fill="none" stroke="#D8A055" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" opacity="0.88">
      ${iconPath}
    </g>
    <text x="200" y="405" text-anchor="middle" font-family="Georgia, serif" font-size="28" font-weight="600" fill="#E8D8CF">${caption}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function makePlaceholderSvg(label, category = 'Top') {
  return makeCategoryPlaceholderSvg(category, label);
}

export function generateAutoName(category) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 3; i += 1) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const cleanCat = String(category || 'Item').replace(/\s+/g, '');
  return `${cleanCat}_${suffix}`;
}

export function getSampleItems() {
  return [];
}

export function getSampleOutfits() {
  return [];
}

// ---------- IndexedDB wrapper ----------
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
  return dbPromise;
}

async function idbGet(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(`wearly_fallback_${key}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
}

async function idbSet(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    localStorage.setItem(`wearly_fallback_${key}`, JSON.stringify(value));
  }
}

function readLegacyJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function loadState() {
  let items = await idbGet('items');
  let outfits = await idbGet('outfits');
  let settings = await idbGet('settings');
  let tryonPhotos = await idbGet('tryonPhotos');

  // Migrate smoothly from v1 localStorage if present (start clean with zero sample data)
  if (!Array.isArray(items)) {
    const legacy = readLegacyJson(LEGACY_KEYS.items);
    items = Array.isArray(legacy)
      ? legacy.map((i) => ({ size: '', productUrl: '', ...i }))
      : [];
    await idbSet('items', items);
  }
  // Remove any previously seeded sample items
  const sampleIds = new Set(['sample-1', 'sample-2', 'sample-3', 'sample-4', 'sample-5']);
  const cleanedItems = items.filter((i) => !sampleIds.has(i.id));
  if (cleanedItems.length !== items.length) {
    items = cleanedItems;
    await idbSet('items', items);
  }
  // Rename any saved 'Shoes' items to 'Footwear'
  if (items.some((i) => i.category === 'Shoes')) {
    items = items.map((i) => (i.category === 'Shoes' ? { ...i, category: 'Footwear' } : i));
    await idbSet('items', items);
  }
  if (!Array.isArray(outfits)) {
    const legacy = readLegacyJson(LEGACY_KEYS.outfits);
    outfits = Array.isArray(legacy) ? legacy : [];
    await idbSet('outfits', outfits);
  }
  // Remove previously seeded sample outfits
  const cleanedOutfits = outfits.filter((o) => {
    if (o.id === 'outfit-1' || o.id === 'outfit-2') {
      return !(Array.isArray(o.itemIds) && o.itemIds.every((id) => sampleIds.has(id)));
    }
    return true;
  });
  if (cleanedOutfits.length !== outfits.length) {
    outfits = cleanedOutfits;
    await idbSet('outfits', outfits);
  }
  if (!settings) {
    settings = readLegacyJson(LEGACY_KEYS.settings) || { theme: 'dark' };
  }
  if (!settings.ai || typeof settings.ai !== 'object') {
    settings = { ...settings, ai: { provider: 'gemini', apiKey: '' } };
    await idbSet('settings', settings);
  }
  if (!tryonPhotos) {
    tryonPhotos = { front: null, side: null, back: null };
    await idbSet('tryonPhotos', tryonPhotos);
  }

  return { items, outfits, settings, tryonPhotos };
}

export function saveItems(items) {
  return idbSet('items', items);
}

export function saveOutfits(outfits) {
  return idbSet('outfits', outfits);
}

export function saveSettings(settings) {
  return idbSet('settings', settings);
}

export function saveTryonPhotos(tryonPhotos) {
  return idbSet('tryonPhotos', tryonPhotos);
}

// ---------- Image compression & optional vertical crop focus ----------
export function compressImageFile(file, options = {}) {
  const { maxSize = 800, quality = 0.82, cropBand = 'full' } = options;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file does not look like a supported image.'));
      img.onload = () => {
        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;

        if (cropBand === 'top') {
          sy = 0;
          sh = Math.round(img.height * 0.55);
        } else if (cropBand === 'middle') {
          sy = Math.round(img.height * 0.25);
          sh = Math.round(img.height * 0.5);
        } else if (cropBand === 'bottom') {
          sy = Math.round(img.height * 0.45);
          sh = Math.round(img.height * 0.55);
        }

        const scale = Math.min(1, maxSize / Math.max(sw, sh));
        const width = Math.max(1, Math.round(sw * scale));
        const height = Math.max(1, Math.round(sh * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- On-device dominant color helper (zero setup, offline) ----------
const COLOR_PALETTE = [
  { name: 'Black', r: 24, g: 24, b: 24 },
  { name: 'White', r: 240, g: 238, b: 232 },
  { name: 'Cream', r: 226, g: 209, b: 187 },
  { name: 'Gray', r: 132, g: 130, b: 128 },
  { name: 'Brown', r: 105, g: 66, b: 44 },
  { name: 'Burgundy', r: 92, g: 26, b: 40 },
  { name: 'Red', r: 175, g: 45, b: 45 },
  { name: 'Gold', r: 210, g: 160, b: 85 },
  { name: 'Yellow', r: 224, g: 192, b: 68 },
  { name: 'Olive', r: 98, g: 112, b: 64 },
  { name: 'Green', r: 52, g: 122, b: 78 },
  { name: 'Navy', r: 30, g: 48, b: 84 },
  { name: 'Blue', r: 62, g: 116, b: 182 },
  { name: 'Pink', r: 216, g: 142, b: 158 },
  { name: 'Purple', r: 110, g: 70, b: 138 }
];

export function detectDominantColor(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = 24;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;

      // Sample center region to avoid wall/floor backgrounds
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let count = 0;
      for (let y = 5; y < 19; y += 1) {
        for (let x = 5; x < 19; x += 1) {
          const idx = (y * size + x) * 4;
          if (data[idx + 3] < 128) continue;
          rSum += data[idx];
          gSum += data[idx + 1];
          bSum += data[idx + 2];
          count += 1;
        }
      }
      if (!count) {
        resolve('');
        return;
      }
      const r = rSum / count;
      const g = gSum / count;
      const b = bSum / count;

      let best = COLOR_PALETTE[0].name;
      let bestDist = Infinity;
      for (const c of COLOR_PALETTE) {
        const d = (r - c.r) ** 2 + (g - c.g) ** 2 + (b - c.b) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = c.name;
        }
      }
      resolve(best);
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

// ---------- Zero-setup product URL clue reader ----------
const CATEGORY_KEYWORDS = [
  { cat: 'Outerwear', words: ['jacket', 'coat', 'blazer', 'cardigan', 'hoodie', 'sweater', 'trench', 'shrug'] },
  { cat: 'Dress', words: ['dress', 'gown', 'jumpsuit', 'romper', 'kurti', 'saree', 'sari'] },
  { cat: 'Bottom', words: ['jeans', 'trouser', 'pant', 'skirt', 'short', 'legging', 'jogger', 'chino', 'bottom'] },
  { cat: 'Footwear', words: ['shoe', 'sneaker', 'boot', 'heel', 'sandal', 'loafer', 'flat', 'footwear', 'mule'] },
  { cat: 'Accessory', words: ['bag', 'belt', 'scarf', 'hat', 'cap', 'earring', 'hoop', 'necklace', 'watch', 'sunglass', 'ring', 'bracelet', 'accessory'] },
  { cat: 'Top', words: ['shirt', 'tee', 't-shirt', 'tshirt', 'blouse', 'top', 'polo', 'kurta', 'knit', 'tank', 'camisole'] }
];

const COLOR_WORDS = [
  'black', 'white', 'ivory', 'cream', 'champagne', 'beige', 'brown', 'tan', 'espresso',
  'burgundy', 'maroon', 'wine', 'crimson', 'red', 'pink', 'rose', 'gold', 'yellow',
  'green', 'olive', 'emerald', 'blue', 'navy', 'indigo', 'purple', 'lavender', 'gray', 'grey', 'silver'
];

export function parseProductUrlClues(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl.trim().startsWith('http') ? rawUrl.trim() : `https://${rawUrl.trim()}`);
  } catch {
    return null;
  }

  const segments = url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && !/^\d+$/.test(s) && s.length > 2 && !['buy', 'p', 'dp', 'product', 'products', 'item', 'items', 'en', 'in'].includes(s.toLowerCase()));

  const combined = decodeURIComponent(segments.join(' '))
    .replace(/\.html?$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const lower = combined.toLowerCase();

  let category = 'Top';
  for (const entry of CATEGORY_KEYWORDS) {
    if (entry.words.some((w) => lower.includes(w))) {
      category = entry.cat;
      break;
    }
  }

  let color = '';
  for (const w of COLOR_WORDS) {
    if (new RegExp(`\\b${w}\\b`, 'i').test(lower)) {
      color = w.charAt(0).toUpperCase() + w.slice(1);
      break;
    }
  }

  // Pick longest descriptive slug segment as item name
  const bestSeg = segments
    .map((s) => decodeURIComponent(s).replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').replace(/\b\d{5,}\b/g, '').trim())
    .sort((a, b) => b.length - a.length)[0] || '';

  const name = bestSeg
    ? bestSeg
        .split(/\s+/)
        .slice(0, 6)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ')
    : '';

  return { name, category, color, normalizedUrl: url.href };
}

// ---------- Offline mood / weather / occasion outfit matcher ----------
export function suggestOutfitsFromWardrobe(items, { mood = '', weather = '', occasion = '', note = '' }) {
  if (!items.length) return [];

  const byCat = (cat) => items.filter((i) => i.category === cat);
  const tops = byCat('Top');
  const bottoms = byCat('Bottom');
  const dresses = byCat('Dress');
  const outerwear = byCat('Outerwear');
  const shoes = byCat('Footwear');
  const accessories = byCat('Accessory');

  const text = `${mood} ${weather} ${occasion} ${note}`.toLowerCase();
  const isCold = /cold|cool|chilly|winter|breezy|rain/.test(text);
  const isDressy = /dinner|party|evening|wedding|date|bold|polished|formal/.test(text);

  const pickOne = (list, offset = 0) => (list.length ? list[offset % list.length] : null);
  const suggestions = [];

  // Idea 1: Dress + optional layer + accessory/shoes
  if (dresses.length) {
    const picked = [pickOne(dresses, 0)];
    if (isCold || isDressy) {
      const layer = pickOne(outerwear, 0);
      if (layer) picked.push(layer);
    }
    const shoe = pickOne(shoes, 0);
    if (shoe) picked.push(shoe);
    const acc = pickOne(accessories, 0);
    if (acc) picked.push(acc);

    const title = occasion ? `${occasion} Statement` : mood ? `${mood} Look` : 'Evening Edit';
    suggestions.push({
      id: 'sug-1',
      name: title,
      occasion: occasion || 'Special',
      mood,
      weather,
      reason: isCold
        ? 'One-piece base paired with an extra layer for cooler weather.'
        : 'Simple one-piece look matched with finishing touches from your closet.',
      items: picked
    });
  }

  // Idea 2: Top + Bottom (+ layer if cold)
  if (tops.length && bottoms.length) {
    const picked = [pickOne(tops, 0), pickOne(bottoms, 0)];
    if (isCold) {
      const layer = pickOne(outerwear, 1);
      if (layer) picked.push(layer);
    }
    const shoe = pickOne(shoes, 1);
    if (shoe) picked.push(shoe);
    const acc = pickOne(accessories, 1);
    if (acc && isDressy) picked.push(acc);

    const label = [weather, mood].filter(Boolean).join(' · ') || occasion || 'Everyday';
    suggestions.push({
      id: 'sug-2',
      name: `${occasion || 'Everyday'} Pairing`,
      occasion: occasion || 'Casual',
      mood,
      weather,
      reason: `Balanced top-and-bottom combination chosen for ${label.toLowerCase()}.`,
      items: picked
    });
  }

  // Idea 3: Alternate combo if closet has variety
  if (tops.length >= 2 || bottoms.length >= 2 || outerwear.length >= 1) {
    const picked = [];
    const t = pickOne(tops, 1);
    const b = pickOne(bottoms, 1);
    const o = pickOne(outerwear, 0);
    if (t) picked.push(t);
    if (b) picked.push(b);
    if (o && !picked.includes(o)) picked.push(o);
    if (picked.length >= 2) {
      const alreadySame = suggestions.some(
        (s) => s.items.map((x) => x.id).sort().join(',') === picked.map((x) => x.id).sort().join(',')
      );
      if (!alreadySame) {
        suggestions.push({
          id: 'sug-3',
          name: `Layered ${occasion || 'Mix'}`,
          occasion: occasion || 'Casual',
          mood,
          weather,
          reason: 'A fresh layered mix from pieces already in your closet.',
          items: picked
        });
      }
    }
  }

  // Fallback if user only has 1–2 items in one category
  if (!suggestions.length && items.length) {
    suggestions.push({
      id: 'sug-fallback',
      name: `${occasion || 'Quick'} Starter Look`,
      occasion: occasion || 'Casual',
      mood,
      weather,
      reason: 'Built from the pieces you have added so far. Add more categories for richer matches.',
      items: items.slice(0, 3)
    });
  }

  return suggestions;
}
