import {
  CATEGORIES,
  SIZES,
  loadState,
  saveItems,
  saveOutfits,
  saveSettings,
  saveTryonPhotos,
  generateAutoName,
  makeCategoryPlaceholderSvg,
  makePlaceholderSvg,
  compressImageFile,
  detectDominantColor,
  parseProductUrlClues,
  suggestOutfitsFromWardrobe
} from './store.js?v=31';
import {
  detectAiProvider,
  getAiProviderLabel,
  isAiConfigured,
  testAiConnection,
  analyzeGarmentPhoto,
  generateAiOutfits
} from './ai.js?v=31';

const MOODS = ['Relaxed', 'Polished', 'Bold', 'Cozy'];
const WEATHERS = ['Warm', 'Sunny', 'Rainy', 'Cool'];
const OCCASIONS = ['Casual', 'Work', 'Dinner', 'Party'];
const MAX_MANUAL_UPLOAD = 10;

const state = {
  items: [],
  outfits: [],
  settings: { theme: 'dark' },
  tryonPhotos: { front: null, side: null, back: null },
  activeAngle: 'front',
  currentView: 'today',
  searchQuery: '',
  selectedCategory: 'All',
  sortBy: 'newest',
  // Outfit suggestion selections
  suggestMood: '',
  suggestWeather: '',
  suggestOccasion: '',
  // Manual add modal
  manualCategory: 'Top',
  manualCropBand: 'full',
  manualFiles: [],
  manualThumbUrls: [],
  // Smart upload drafts
  smartDrafts: [],
  // Manual outfit builder rows
  outfitRows: [{ category: 'Top', itemId: '' }],
  // Try-on images
  tryonBaseImg: null,
  tryonGarmentImg: null
};

let toastTimer = null;
let undoHandler = null;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, onUndo = null) {
  const toast = document.getElementById('toast');
  const msgEl = document.getElementById('toast-message');
  const actionBtn = document.getElementById('toast-action');

  msgEl.textContent = message;
  undoHandler = onUndo;
  actionBtn.hidden = !onUndo;
  toast.hidden = false;

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
    undoHandler = null;
  }, onUndo ? 6000 : 3000);
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'system') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
  } else {
    root.setAttribute('data-theme', theme);
  }
  document.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.setTheme === theme ? 'true' : 'false');
  });
}

function navigate(view) {
  state.currentView = view;
  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== view;
  });
  document.querySelectorAll('[data-view]').forEach((btn) => {
    if (btn.classList.contains('nav-link') || btn.classList.contains('bottom-link')) {
      if (btn.dataset.view === view) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    }
  });
  if (view === 'tryon') {
    renderAngles();
    renderTryonSelect();
    loadActiveAngleToCanvas();
  }
  if (view === 'outfits') {
    renderOutfitRows();
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function setOutfitMode(mode) {
  document.querySelectorAll('[data-outfit-mode]').forEach((tab) => {
    tab.setAttribute('aria-selected', tab.dataset.outfitMode === mode ? 'true' : 'false');
  });
  document.getElementById('outfit-suggest-panel').hidden = mode !== 'suggest';
  document.getElementById('outfit-manual-panel').hidden = mode !== 'manual';
  if (mode === 'manual') {
    renderOutfitRows();
  }
}

function setAddTab(tabName) {
  document.querySelectorAll('[data-add-tab]').forEach((btn) => {
    btn.setAttribute('aria-selected', btn.dataset.addTab === tabName ? 'true' : 'false');
  });
  document.getElementById('manual-form').hidden = tabName !== 'manual';
  document.getElementById('smart-panel').hidden = tabName !== 'smart';
  document.getElementById('link-form').hidden = tabName !== 'link';
}

function openAddModal(tabName = 'manual', preselectCategory = null) {
  if (preselectCategory && CATEGORIES.includes(preselectCategory)) {
    state.manualCategory = preselectCategory;
    renderManualCategoryChips();
  }
  setAddTab(tabName);
  document.getElementById('add-modal').hidden = false;
}

function closeModal(id) {
  document.getElementById(id).hidden = true;
}

function openLightbox(src, caption = '') {
  if (!src) return;
  const imgEl = document.getElementById('lightbox-img');
  const capEl = document.getElementById('lightbox-caption');
  imgEl.src = src;
  imgEl.alt = caption || 'Full image view';
  capEl.textContent = caption;
  document.getElementById('image-lightbox').hidden = false;
}

function syncManualUploadUI(progressOverride = null) {
  const count = state.manualFiles.length;
  const isMulti = count > 1;
  const previewArea = document.getElementById('manual-preview-area');
  const progressWrap = document.getElementById('manual-upload-progress');
  const progressText = document.getElementById('manual-upload-progress-text');
  const progressBar = document.getElementById('manual-upload-progressbar');
  const progressFill = document.getElementById('manual-upload-progress-fill');
  const nameWrap = document.getElementById('manual-name-wrap');
  const batchNote = document.getElementById('manual-batch-note');
  const cropWrap = document.getElementById('manual-crop-wrap');
  const urlWrap = document.getElementById('manual-url-wrap');
  const submitBtn = document.getElementById('manual-submit-btn');

  nameWrap.hidden = isMulti;
  batchNote.hidden = !isMulti;
  cropWrap.hidden = count !== 1;
  urlWrap.hidden = isMulti;
  submitBtn.textContent = isMulti ? `Save all (${count})` : 'Save item';

  if (!count) {
    progressWrap.hidden = true;
    previewArea.hidden = true;
    previewArea.innerHTML = '';
    return;
  }

  progressWrap.hidden = false;
  if (progressOverride) {
    const pct = Math.round((progressOverride.done / progressOverride.total) * 100);
    progressText.textContent = progressOverride.label;
    progressBar.setAttribute('aria-valuemax', String(progressOverride.total));
    progressBar.setAttribute('aria-valuenow', String(progressOverride.done));
    progressFill.style.width = `${pct}%`;
  } else {
    const pct = Math.round((count / MAX_MANUAL_UPLOAD) * 100);
    progressText.textContent = `${count} of ${MAX_MANUAL_UPLOAD} photo${count === 1 ? '' : 's'} ready`;
    progressBar.setAttribute('aria-valuemax', String(MAX_MANUAL_UPLOAD));
    progressBar.setAttribute('aria-valuenow', String(count));
    progressFill.style.width = `${pct}%`;
  }

  previewArea.hidden = false;
  previewArea.innerHTML = state.manualThumbUrls
    .map(
      (url, idx) => `
        <div class="upload-thumb-wrap">
          <img src="${esc(url)}" alt="Selected photo ${idx + 1}" class="upload-thumb" data-zoom-img />
          <button type="button" class="upload-thumb-remove" data-remove-manual-idx="${idx}" aria-label="Remove photo ${idx + 1}">×</button>
        </div>
      `
    )
    .join('');
}

// ---------- Rendering ----------
function renderItemCard(item) {
  const details = [item.category, item.size ? `Size ${item.size}` : '', item.color].filter(Boolean).join(' · ');
  return `
    <article class="item-card">
      <button type="button" class="item-card-btn" data-open-detail="${esc(item.id)}" aria-label="Open ${esc(item.name)}">
        <img class="item-thumb" src="${esc(item.image)}" alt="${esc(item.name)}" loading="lazy" />
        <div class="item-body">
          <h3>${esc(item.name)}</h3>
          <p class="item-meta">${esc(details)}</p>
        </div>
      </button>
    </article>
  `;
}

function renderOutfitCard(outfit) {
  const resolved = outfit.itemIds
    .map((id) => state.items.find((i) => i.id === id))
    .filter(Boolean);
  const thumbs = resolved.slice(0, 3);
  const names = resolved.length
    ? resolved.map((i) => i.name).join(', ')
    : 'No items left from this outfit';
  const tags = [outfit.occasion, outfit.weather, outfit.mood].filter(Boolean).join(' · ');
  const meta = tags ? `${tags} · ${resolved.length} pieces` : `${resolved.length} pieces`;

  return `
    <article class="outfit-card">
      ${thumbs.length ? `<div class="outfit-strip">${thumbs.map((i) => `<img src="${esc(i.image)}" alt="${esc(i.name)}" loading="lazy" />`).join('')}</div>` : ''}
      <div class="outfit-head">
        <div>
          <h3>${esc(outfit.name)}</h3>
          <p class="item-meta">${esc(meta)}</p>
        </div>
        <button type="button" class="link-btn link-btn--danger" data-delete-outfit="${esc(outfit.id)}">Remove</button>
      </div>
      <p class="outfit-items-text">${esc(names)}</p>
    </article>
  `;
}

function renderToday() {
  const pieceWord = state.items.length === 1 ? 'piece' : 'pieces';
  const outfitWord = state.outfits.length === 1 ? 'outfit' : 'outfits';
  document.getElementById('today-summary-line').textContent =
    `${state.items.length} ${pieceWord} · ${state.outfits.length} ${outfitWord}`;

  const savedAngles = ['front', 'side', 'back'].filter((a) => Boolean(state.tryonPhotos[a])).length;
  document.getElementById('tryon-progress-text').textContent = `${savedAngles} of 3 angles saved`;

  const grid = document.getElementById('today-items-grid');
  const recent = [...state.items].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 4);
  if (recent.length) {
    grid.innerHTML = recent.map(renderItemCard).join('');
  } else {
    grid.innerHTML = `
      <div class="empty-state">
        <p>Your closet is empty. Add your first piece to get started.</p>
        <button type="button" class="btn btn-primary" data-open-add="manual">+ Add clothes</button>
      </div>
    `;
  }
}

function renderCategoryFilters() {
  const row = document.getElementById('category-filters');
  const allCats = ['All', ...CATEGORIES];
  row.innerHTML = allCats
    .map((cat) => {
      const count = cat === 'All'
        ? state.items.length
        : state.items.filter((i) => i.category === cat).length;
      return `
        <button type="button" class="chip" data-category="${esc(cat)}" aria-pressed="${state.selectedCategory === cat}">
          ${esc(cat)} (${count})
        </button>
      `;
    })
    .join('');
}

function renderCloset() {
  const grid = document.getElementById('closet-grid');
  const q = state.searchQuery.trim().toLowerCase();
  let filtered = state.items.filter((item) => {
    const matchesCat = state.selectedCategory === 'All' || item.category === state.selectedCategory;
    if (!matchesCat) return false;
    if (!q) return true;
    return [item.name, item.category, item.color, item.size].some((val) =>
      String(val || '').toLowerCase().includes(q)
    );
  });

  if (state.sortBy === 'name') {
    filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  } else if (state.sortBy === 'color') {
    filtered = [...filtered].sort((a, b) => (a.color || '').localeCompare(b.color || ''));
  } else {
    filtered = [...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  if (filtered.length) {
    grid.innerHTML = filtered.map(renderItemCard).join('');
  } else if (q) {
    grid.innerHTML = `
      <div class="empty-state">
        <p>No pieces match "${esc(state.searchQuery)}".</p>
        <button type="button" class="btn btn-outline" id="clear-filters-btn">Clear search</button>
      </div>
    `;
  } else if (state.selectedCategory !== 'All') {
    const catThumb = makeCategoryPlaceholderSvg(state.selectedCategory, state.selectedCategory);
    grid.innerHTML = `
      <div class="empty-state">
        <img src="${esc(catThumb)}" alt="${esc(state.selectedCategory)} placeholder" class="empty-placeholder-img" />
        <p>No ${esc(state.selectedCategory)} items yet (0 of 50).</p>
        <button type="button" class="btn btn-primary" data-add-cat="${esc(state.selectedCategory)}">Add your first ${esc(state.selectedCategory)}</button>
      </div>
    `;
  } else {
    grid.innerHTML = `
      <div class="empty-state">
        <p>Your closet is empty. Add your first piece to get started.</p>
        <button type="button" class="btn btn-primary" data-open-add="manual">+ Add clothes</button>
      </div>
    `;
  }
}

function renderManualCategoryChips() {
  document.getElementById('manual-category-chips').innerHTML = CATEGORIES.map(
    (cat) => `
      <button type="button" class="chip" data-manual-cat="${esc(cat)}" aria-pressed="${state.manualCategory === cat}">
        ${esc(cat)}
      </button>
    `
  ).join('');
  document.getElementById('batch-example-name').textContent = `${state.manualCategory}_K4M`;
}

function renderSizeChips(containerId, targetInputId) {
  document.getElementById(containerId).innerHTML = SIZES.map(
    (sz) => `
      <button type="button" class="chip" data-pick-size="${esc(sz)}" data-size-target="${esc(targetInputId)}" aria-pressed="false">
        ${esc(sz)}
      </button>
    `
  ).join('');
}

function renderSuggestChips() {
  const build = (list, activeVal, attr) =>
    list
      .map(
        (label) => `
          <button type="button" class="chip" ${attr}="${esc(label)}" aria-pressed="${activeVal === label}">
            ${esc(label)}
          </button>
        `
      )
      .join('');

  document.getElementById('mood-chips').innerHTML = build(MOODS, state.suggestMood, 'data-mood');
  document.getElementById('weather-chips').innerHTML = build(WEATHERS, state.suggestWeather, 'data-weather');
  document.getElementById('occasion-chips').innerHTML = build(OCCASIONS, state.suggestOccasion, 'data-occasion');
  updateGenerateButtonState();
}

function updateGenerateButtonState() {
  const note = document.getElementById('suggest-note').value.trim();
  const hasInput = Boolean(state.suggestMood || state.suggestWeather || state.suggestOccasion || note);
  document.getElementById('generate-outfits-btn').disabled = !hasInput;
}

function renderOutfitRows() {
  const container = document.getElementById('outfit-category-rows');
  if (!container) return;

  if (!state.outfitRows.length) {
    state.outfitRows = [{ category: 'Top', itemId: '' }];
  }

  container.innerHTML = state.outfitRows
    .map((row, idx) => {
      const catItems = state.items.filter((i) => i.category === row.category);
      const validItemId = catItems.some((i) => i.id === row.itemId) ? row.itemId : '';
      row.itemId = validItemId;

      const garmentOptions = catItems.length
        ? [
            '<option value="">Choose a piece</option>',
            ...catItems.map((item) => {
              const label = item.size ? `${item.name} (${item.size})` : item.name;
              return `<option value="${esc(item.id)}" ${item.id === validItemId ? 'selected' : ''}>${esc(label)}</option>`;
            })
          ].join('')
        : `<option value="">No ${esc(row.category)} pieces yet</option>`;

      return `
        <div class="outfit-cat-row" data-outfit-row="${idx}">
          <div class="outfit-cat-fields">
            <select class="input" data-outfit-cat-select="${idx}" aria-label="Category for row ${idx + 1}">
              ${CATEGORIES.map((c) => `<option value="${esc(c)}" ${c === row.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
            <select class="input" data-outfit-item-select="${idx}" aria-label="Garment for ${esc(row.category)}" ${catItems.length ? '' : 'disabled'}>
              ${garmentOptions}
            </select>
          </div>
          ${state.outfitRows.length > 1 ? `<button type="button" class="link-btn link-btn--danger outfit-row-remove" data-remove-outfit-row="${idx}">Remove</button>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderOutfitsList() {
  const list = document.getElementById('outfits-list');
  if (state.outfits.length) {
    list.innerHTML = state.outfits.map(renderOutfitCard).join('');
  } else {
    list.innerHTML = `
      <div class="empty-state">
        <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="color: var(--gold); opacity: 0.78;"><path d="M12 6.5a2 2 0 1 1 1.7-3.05c.25.43.05.98-.38 1.24L12 5.5v2l8.2 5.1c.96.6.54 2.08-.6 2.08H4.4c-1.14 0-1.56-1.48-.6-2.08L12 7.5"/></svg>
        <h3>No Saved Outfits</h3>
        <p class="muted-text">Open Outfits to create your first look.</p>
      </div>
    `;
  }
}

function renderAngles() {
  ['front', 'side', 'back'].forEach((angle) => {
    const dataUrl = state.tryonPhotos[angle];
    const preview = document.getElementById(`angle-preview-${angle}`);
    const status = document.getElementById(`angle-status-${angle}`);
    const card = document.querySelector(`[data-angle-slot="${angle}"]`);

    if (dataUrl) {
      preview.innerHTML = `<img src="${esc(dataUrl)}" alt="${esc(angle)} body photo" />`;
      status.textContent = 'Saved';
    } else {
      preview.innerHTML = `<span>${angle.charAt(0).toUpperCase() + angle.slice(1)}</span>`;
      status.textContent = angle === 'front' ? 'Main photo' : 'Optional';
    }
    card.classList.toggle('is-active', state.activeAngle === angle);
  });
}

function renderTryonSelect() {
  const select = document.getElementById('tryon-garment-select');
  const prev = select.value;
  if (!state.items.length) {
    select.innerHTML = '<option value="">Add closet items first</option>';
    return;
  }
  select.innerHTML = [
    '<option value="">None selected</option>',
    ...state.items.map((i) => `<option value="${esc(i.id)}">${esc(i.name)} (${esc(i.category)})</option>`)
  ].join('');
  if (state.items.some((i) => i.id === prev)) {
    select.value = prev;
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to load.'));
    img.src = src;
  });
}

async function loadActiveAngleToCanvas() {
  const src = state.tryonPhotos[state.activeAngle];
  if (!src) {
    state.tryonBaseImg = null;
    drawTryonCanvas();
    return;
  }
  try {
    state.tryonBaseImg = await loadImage(src);
  } catch {
    state.tryonBaseImg = null;
  }
  drawTryonCanvas();
}

function drawTryonCanvas() {
  const canvas = document.getElementById('tryon-canvas');
  const ctx = canvas.getContext('2d');
  const empty = document.getElementById('tryon-empty');
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  if (!state.tryonBaseImg && !state.tryonGarmentImg) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface-alt').trim() || '#24191C';
  ctx.fillRect(0, 0, w, h);

  if (state.tryonBaseImg) {
    const img = state.tryonBaseImg;
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  if (state.tryonGarmentImg) {
    const scalePct = Number(document.getElementById('tryon-scale').value) / 100;
    const xPct = Number(document.getElementById('tryon-x').value) / 100;
    const yPct = Number(document.getElementById('tryon-y').value) / 100;
    const opacityPct = Number(document.getElementById('tryon-opacity').value) / 100;

    const g = state.tryonGarmentImg;
    const gw = w * scalePct;
    const gh = gw * (g.height / g.width);
    const gx = w * xPct - gw / 2;
    const gy = h * yPct - gh / 2;

    ctx.save();
    ctx.globalAlpha = opacityPct;
    ctx.drawImage(g, gx, gy, gw, gh);
    ctx.restore();
  }
}

async function selectTryonItem(itemId) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) {
    state.tryonGarmentImg = null;
    drawTryonCanvas();
    return;
  }
  try {
    state.tryonGarmentImg = await loadImage(item.image);
    drawTryonCanvas();
  } catch {
    showToast('Could not load that piece for preview.');
  }
}

function renderSmartDrafts() {
  const listEl = document.getElementById('smart-summary-list');
  const saveRow = document.getElementById('smart-save-row');
  if (!state.smartDrafts.length) {
    listEl.hidden = true;
    saveRow.hidden = true;
    return;
  }
  listEl.hidden = false;
  saveRow.hidden = false;

  const keptCount = state.smartDrafts.filter((d) => d.keep).length;
  document.getElementById('smart-save-btn').textContent = `Add selected (${keptCount}) to closet`;
  document.getElementById('smart-save-btn').disabled = keptCount === 0;

  listEl.innerHTML = state.smartDrafts
    .map(
      (draft, idx) => `
        <div class="smart-row ${draft.keep ? '' : 'is-unchecked'}">
          <img src="${esc(draft.image)}" alt="Detected item ${idx + 1}" />
          <div class="smart-row-fields">
            <div class="smart-row-top">
              <label>
                <input type="checkbox" data-smart-toggle="${idx}" ${draft.keep ? 'checked' : ''} />
                Keep item
              </label>
              <button type="button" class="link-btn link-btn--danger" data-smart-remove="${idx}">Remove</button>
            </div>
            <input type="text" class="input" value="${esc(draft.name)}" data-smart-field="name" data-smart-idx="${idx}" aria-label="Item name" />
            <div class="form-row">
              <select class="input" data-smart-field="category" data-smart-idx="${idx}" aria-label="Category">
                ${CATEGORIES.map((c) => `<option value="${esc(c)}" ${draft.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
              <input type="text" class="input" value="${esc(draft.color)}" data-smart-field="color" data-smart-idx="${idx}" placeholder="Color" aria-label="Color" />
            </div>
            <input type="text" class="input" value="${esc(draft.size)}" data-smart-field="size" data-smart-idx="${idx}" placeholder="Size (e.g. M, UK 8)" aria-label="Size" />
          </div>
        </div>
      `
    )
    .join('');
}

function openDetailModal(itemId) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;
  document.getElementById('detail-id').value = item.id;
  document.getElementById('detail-img').src = item.image;
  document.getElementById('detail-img').alt = item.name;
  document.getElementById('detail-name').value = item.name;
  document.getElementById('detail-category').value = item.category;
  document.getElementById('detail-color').value = item.color || '';
  document.getElementById('detail-size').value = item.size || '';
  document.getElementById('detail-url').value = item.productUrl || '';
  document.getElementById('detail-modal').hidden = false;
}

function renderAll() {
  renderToday();
  renderCategoryFilters();
  renderCloset();
  renderOutfitsList();
  renderOutfitRows();
  renderTryonSelect();
  renderAngles();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js?v=31', { updateViaCache: 'none' })
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
}

function bindEvents() {
  document.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) {
      navigate(viewBtn.dataset.view);
      return;
    }

    const gotoOutfits = e.target.closest('[data-goto-outfits]');
    if (gotoOutfits) {
      navigate('outfits');
      setOutfitMode(gotoOutfits.dataset.gotoOutfits);
      return;
    }

    const quickFilter = e.target.closest('[data-quick-filter]');
    if (quickFilter) {
      const kind = quickFilter.dataset.quickFilter;
      const val = quickFilter.dataset.quickValue;
      state.suggestOccasion = kind === 'occasion' ? val : '';
      state.suggestMood = kind === 'mood' ? val : '';
      state.suggestWeather = kind === 'weather' ? val : '';

      navigate('outfits');
      setOutfitMode('suggest');

      ['note', 'occasion', 'mood', 'weather'].forEach((name) => {
        const acc = document.getElementById(`suggest-acc-${name}`);
        if (acc) acc.open = name === kind;
      });

      renderSuggestChips();
      document.getElementById('generate-outfits-btn').click();
      return;
    }

    const openAdd = e.target.closest('[data-open-add]');
    if (openAdd) {
      openAddModal(openAdd.dataset.openAdd);
      return;
    }

    if (e.target.closest('[data-goto-settings-ai]')) {
      closeModal('add-modal');
      navigate('settings');
      const aiAcc = document.getElementById('ai-api-key')?.closest('details.accordion');
      if (aiAcc) aiAcc.open = true;
      return;
    }

    const addCat = e.target.closest('[data-add-cat]');
    if (addCat) {
      openAddModal('manual', addCat.dataset.addCat);
      return;
    }

    const closeBtn = e.target.closest('[data-close-modal]');
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
      return;
    }

    const addTab = e.target.closest('[data-add-tab]');
    if (addTab) {
      setAddTab(addTab.dataset.addTab);
      return;
    }

    const outfitMode = e.target.closest('[data-outfit-mode]');
    if (outfitMode) {
      setOutfitMode(outfitMode.dataset.outfitMode);
      return;
    }

    const catFilter = e.target.closest('[data-category]');
    if (catFilter) {
      state.selectedCategory = catFilter.dataset.category;
      renderCategoryFilters();
      renderCloset();
      return;
    }

    if (e.target.id === 'clear-filters-btn') {
      state.searchQuery = '';
      document.getElementById('closet-search').value = '';
      renderCloset();
      showToast('Search cleared');
      return;
    }

    const manualCat = e.target.closest('[data-manual-cat]');
    if (manualCat) {
      state.manualCategory = manualCat.dataset.manualCat;
      renderManualCategoryChips();
      return;
    }

    const cropBtn = e.target.closest('[data-crop-band]');
    if (cropBtn) {
      state.manualCropBand = cropBtn.dataset.cropBand;
      document.querySelectorAll('[data-crop-band]').forEach((b) => {
        b.setAttribute('aria-pressed', b.dataset.cropBand === state.manualCropBand ? 'true' : 'false');
      });
      showToast(`Focus area: ${cropBtn.textContent.trim()}`);
      return;
    }

    const sizeBtn = e.target.closest('[data-pick-size]');
    if (sizeBtn) {
      const target = document.getElementById(sizeBtn.dataset.sizeTarget);
      target.value = sizeBtn.dataset.pickSize;
      sizeBtn.parentElement.querySelectorAll('[data-pick-size]').forEach((b) => {
        b.setAttribute('aria-pressed', b === sizeBtn ? 'true' : 'false');
      });
      showToast(`Size set to ${sizeBtn.dataset.pickSize}`);
      return;
    }

    const moodBtn = e.target.closest('[data-mood]');
    if (moodBtn) {
      state.suggestMood = state.suggestMood === moodBtn.dataset.mood ? '' : moodBtn.dataset.mood;
      renderSuggestChips();
      return;
    }

    const weatherBtn = e.target.closest('[data-weather]');
    if (weatherBtn) {
      state.suggestWeather = state.suggestWeather === weatherBtn.dataset.weather ? '' : weatherBtn.dataset.weather;
      renderSuggestChips();
      return;
    }

    const occBtn = e.target.closest('[data-occasion]');
    if (occBtn) {
      state.suggestOccasion = state.suggestOccasion === occBtn.dataset.occasion ? '' : occBtn.dataset.occasion;
      renderSuggestChips();
      return;
    }

    const detailBtn = e.target.closest('[data-open-detail]');
    if (detailBtn) {
      openDetailModal(detailBtn.dataset.openDetail);
      return;
    }

    const delOutfit = e.target.closest('[data-delete-outfit]');
    if (delOutfit) {
      const id = delOutfit.dataset.deleteOutfit;
      const prev = [...state.outfits];
      const removed = state.outfits.find((o) => o.id === id);
      if (!removed) return;
      state.outfits = state.outfits.filter((o) => o.id !== id);
      saveOutfits(state.outfits);
      renderAll();
      showToast(`Removed "${removed.name}"`, () => {
        state.outfits = prev;
        saveOutfits(state.outfits);
        renderAll();
      });
      return;
    }

    const saveSug = e.target.closest('[data-save-suggestion]');
    if (saveSug) {
      const payload = JSON.parse(saveSug.dataset.saveSuggestion);
      state.outfits.unshift({
        id: `outfit-${Date.now()}`,
        name: payload.name,
        occasion: payload.occasion,
        mood: payload.mood,
        weather: payload.weather,
        itemIds: payload.itemIds,
        createdAt: Date.now()
      });
      saveOutfits(state.outfits);
      renderAll();
      showToast(`Saved "${payload.name}"`);
      return;
    }

    const useAngle = e.target.closest('[data-use-angle]');
    if (useAngle) {
      state.activeAngle = useAngle.dataset.useAngle;
      renderAngles();
      loadActiveAngleToCanvas();
      showToast(`Showing ${state.activeAngle} photo`);
      return;
    }

    const themeBtn = e.target.closest('[data-set-theme]');
    if (themeBtn) {
      state.settings.theme = themeBtn.dataset.setTheme;
      saveSettings(state.settings);
      applyTheme(state.settings.theme);
      showToast(`Theme set to ${themeBtn.textContent.trim()}`);
      return;
    }

    const smartRemove = e.target.closest('[data-smart-remove]');
    if (smartRemove) {
      state.smartDrafts.splice(Number(smartRemove.dataset.smartRemove), 1);
      renderSmartDrafts();
      showToast('Removed from review list');
      return;
    }

    const removeManual = e.target.closest('[data-remove-manual-idx]');
    if (removeManual) {
      const idx = Number(removeManual.dataset.removeManualIdx);
      state.manualFiles.splice(idx, 1);
      state.manualThumbUrls.splice(idx, 1);
      document.getElementById('manual-form-error').hidden = true;
      if (!state.manualFiles.length) {
        document.getElementById('manual-photos').value = '';
        document.getElementById('manual-camera').value = '';
      }
      syncManualUploadUI();
      showToast('Removed photo');
      return;
    }

    if (e.target.id === 'manual-clear-photos-btn') {
      state.manualFiles = [];
      state.manualThumbUrls = [];
      document.getElementById('manual-photos').value = '';
      document.getElementById('manual-camera').value = '';
      document.getElementById('manual-form-error').hidden = true;
      syncManualUploadUI();
      showToast('Cleared selected photos');
      return;
    }

    const zoomImg = e.target.closest('.outfit-strip img, #detail-img, .smart-row img, .upload-thumb, [data-zoom-img]');
    if (zoomImg && zoomImg.src) {
      openLightbox(zoomImg.src, zoomImg.alt || '');
      return;
    }

    if (e.target.classList.contains('modal-backdrop')) {
      e.target.hidden = true;
    }
  });

  // Top/Bottom Add buttons
  document.getElementById('sidebar-add-btn').addEventListener('click', () => openAddModal('manual'));

  document.getElementById('toast-action').addEventListener('click', () => {
    if (undoHandler) undoHandler();
    document.getElementById('toast').hidden = true;
    undoHandler = null;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach((m) => (m.hidden = true));
    }
  });

  // Search & Sort
  document.getElementById('closet-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderCloset();
  });
  document.getElementById('closet-sort').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderCloset();
  });

  // Suggest outfits input gate
  document.getElementById('suggest-note').addEventListener('input', updateGenerateButtonState);
  document.getElementById('generate-outfits-btn').addEventListener('click', async () => {
    const note = document.getElementById('suggest-note').value.trim();
    const btn = document.getElementById('generate-outfits-btn');
    const el = document.getElementById('suggested-results');
    const criteria = {
      mood: state.suggestMood,
      weather: state.suggestWeather,
      occasion: state.suggestOccasion,
      note
    };

    const prevText = btn.textContent;
    let results = [];
    let usedAi = false;

    if (isAiConfigured(state.settings.ai) && state.items.length) {
      btn.disabled = true;
      btn.textContent = `Asking ${getAiProviderLabel(state.settings.ai.provider)}…`;
      try {
        results = await generateAiOutfits(state.items, criteria, state.settings.ai);
        usedAi = results.length > 0;
      } catch (err) {
        showToast(`${err.message} Using built-in matcher instead.`);
      } finally {
        btn.textContent = prevText;
        updateGenerateButtonState();
      }
    }

    if (!results.length) {
      results = suggestOutfitsFromWardrobe(state.items, criteria);
    }

    el.hidden = false;

    if (!results.length) {
      el.innerHTML = '<p class="muted-text">Add a few pieces to your closet first so My Drip can build outfit ideas.</p>';
      return;
    }

    el.innerHTML = results
      .map((s) => {
        const saveData = esc(
          JSON.stringify({
            name: s.name,
            occasion: s.occasion,
            mood: s.mood,
            weather: s.weather,
            itemIds: s.items.map((i) => i.id)
          })
        );
        return `
          <div class="suggestion-card">
            <div class="outfit-strip">
              ${s.items.slice(0, 3).map((i) => `<img src="${esc(i.image)}" alt="${esc(i.name)}" />`).join('')}
            </div>
            <h3>${esc(s.name)}</h3>
            <p class="item-meta">${esc(s.items.map((i) => i.name).join(' · '))}</p>
            <p class="muted-text">${esc(s.reason)}</p>
            <button type="button" class="btn btn-primary btn-sm" data-save-suggestion="${saveData}">Save this outfit</button>
          </div>
        `;
      })
      .join('');
    if (usedAi) {
      showToast(`Styled ${results.length} look${results.length === 1 ? '' : 's'} with ${getAiProviderLabel(state.settings.ai.provider)}`);
    } else {
      showToast(`Found ${results.length} outfit idea${results.length === 1 ? '' : 's'}`);
    }
  });

  // Manual Upload: adaptive single vs multiple photos (max 10) from gallery or camera
  async function handleManualFiles(fileList, inputEl, fromCamera = false) {
    const incoming = Array.from(fileList || []);
    const errorEl = document.getElementById('manual-form-error');
    if (!incoming.length) return;

    const remaining = MAX_MANUAL_UPLOAD - state.manualFiles.length;
    if (remaining <= 0) {
      const msg = `Maximum ${MAX_MANUAL_UPLOAD} photos at a time. Remove one to add another.`;
      errorEl.textContent = msg;
      errorEl.hidden = false;
      showToast(msg);
      if (inputEl) inputEl.value = '';
      return;
    }

    const accepted = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      const capMsg = `Maximum ${MAX_MANUAL_UPLOAD} photos at a time. Kept the first ${remaining} new photo${remaining === 1 ? '' : 's'}.`;
      errorEl.textContent = capMsg;
      errorEl.hidden = false;
      showToast(capMsg);
    } else {
      errorEl.hidden = true;
    }

    const addedBefore = state.manualFiles.length;
    const startTotal = addedBefore + accepted.length;
    for (let i = 0; i < accepted.length; i += 1) {
      const file = accepted[i];
      try {
        const url = await compressImageFile(file, { maxSize: 220, quality: 0.72 });
        state.manualFiles.push(file);
        state.manualThumbUrls.push(url);
        syncManualUploadUI({
          done: state.manualFiles.length,
          total: startTotal,
          label: `Preparing ${state.manualFiles.length} of ${startTotal} photo${startTotal === 1 ? '' : 's'}…`
        });

        if (state.manualFiles.length === 1 && !document.getElementById('manual-color').value.trim()) {
          const detected = await detectDominantColor(url);
          if (detected) document.getElementById('manual-color').value = detected;
        }
      } catch {
        // skip unreadable thumb preview
      }
    }
    if (inputEl) inputEl.value = '';
    syncManualUploadUI();

    const addedNow = state.manualFiles.length - addedBefore;
    if (addedNow > 0 && incoming.length <= remaining) {
      showToast(
        fromCamera
          ? 'Photo added from camera'
          : `Added ${addedNow} photo${addedNow === 1 ? '' : 's'}`
      );
    }
  }

  document.getElementById('manual-photos').addEventListener('change', (e) => {
    handleManualFiles(e.target.files, e.target, false);
  });

  document.getElementById('manual-camera').addEventListener('change', (e) => {
    handleManualFiles(e.target.files, e.target, true);
  });

  // Manual form submit (supports 0, 1, or up to 10 photos)
  document.getElementById('manual-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('manual-form-error');
    const color = document.getElementById('manual-color').value.trim();
    const size = document.getElementById('manual-size-custom').value.trim();
    const productUrl = document.getElementById('manual-url').value.trim();
    const isMulti = state.manualFiles.length > 1;
    const typedName = document.getElementById('manual-name').value.trim();

    errorEl.hidden = true;
    if (state.manualFiles.length > MAX_MANUAL_UPLOAD) {
      errorEl.textContent = `You can upload up to ${MAX_MANUAL_UPLOAD} photos at a time.`;
      errorEl.hidden = false;
      return;
    }
    const catCount = state.items.filter((i) => i.category === state.manualCategory).length;
    if (catCount + Math.max(1, state.manualFiles.length) > 50) {
      errorEl.textContent = `Each category holds up to 50 items (${state.manualCategory} currently has ${catCount}).`;
      errorEl.hidden = false;
      return;
    }

    const newEntries = [];
    if (state.manualFiles.length === 0) {
      const name = typedName || generateAutoName(state.manualCategory);
      newEntries.push({
        id: `item-${Date.now()}`,
        name,
        category: state.manualCategory,
        color,
        size,
        productUrl,
        image: makeCategoryPlaceholderSvg(state.manualCategory, name),
        createdAt: Date.now()
      });
    } else {
      const total = state.manualFiles.length;
      for (let i = 0; i < total; i += 1) {
        const file = state.manualFiles[i];
        try {
          syncManualUploadUI({
            done: i + 1,
            total,
            label: `Saving ${i + 1} of ${total} photo${total === 1 ? '' : 's'}…`
          });
          const image = await compressImageFile(file, {
            maxSize: 780,
            quality: 0.82,
            cropBand: total === 1 ? state.manualCropBand : 'full'
          });
          const name = isMulti
            ? generateAutoName(state.manualCategory)
            : (typedName || generateAutoName(state.manualCategory));
          newEntries.push({
            id: `item-${Date.now()}-${i}`,
            name,
            category: state.manualCategory,
            color: color || (await detectDominantColor(image)),
            size,
            productUrl: isMulti ? '' : productUrl,
            image,
            createdAt: Date.now() + i
          });
        } catch (err) {
          errorEl.textContent = err.message;
          errorEl.hidden = false;
          syncManualUploadUI();
          return;
        }
      }
    }

    state.items.unshift(...newEntries);
    await saveItems(state.items);

    e.target.reset();
    state.manualFiles = [];
    state.manualThumbUrls = [];
    state.manualCropBand = 'full';
    syncManualUploadUI();
    closeModal('add-modal');
    renderAll();
    showToast(newEntries.length === 1 ? `Added "${newEntries[0].name}"` : `Added ${newEntries.length} items`);
  });

  // Smart Upload Tab
  document.getElementById('smart-photo-input').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    document.getElementById('smart-analyze-btn').disabled = files.length === 0;
    if (files.length) {
      showToast(`${files.length} photo${files.length === 1 ? '' : 's'} ready to scan`);
    }
  });

  document.getElementById('smart-analyze-btn').addEventListener('click', async () => {
    const files = Array.from(document.getElementById('smart-photo-input').files || []);
    if (!files.length) return;
    const btn = document.getElementById('smart-analyze-btn');
    const useAi = isAiConfigured(state.settings.ai);
    btn.disabled = true;
    btn.textContent = useAi
      ? `Analyzing with ${getAiProviderLabel(state.settings.ai.provider)}…`
      : 'Finding items…';

    state.smartDrafts = [];
    for (const file of files) {
      try {
        const image = await compressImageFile(file, { maxSize: 720, quality: 0.8 });
        let detectedList = [];
        if (useAi) {
          try {
            detectedList = await analyzeGarmentPhoto(image, CATEGORIES, state.settings.ai);
          } catch (err) {
            showToast(`${err.message} Using offline color detection.`);
          }
        }
        if (detectedList.length) {
          for (const d of detectedList) {
            state.smartDrafts.push({
              keep: true,
              image,
              name: d.name || generateAutoName(d.category),
              category: d.category,
              color: d.color || '',
              size: ''
            });
          }
        } else {
          const color = await detectDominantColor(image);
          state.smartDrafts.push({
            keep: true,
            image,
            name: generateAutoName('Top'),
            category: 'Top',
            color,
            size: ''
          });
        }
      } catch {
        // skip unreadable file
      }
    }
    btn.textContent = 'Find items';
    btn.disabled = files.length === 0;
    renderSmartDrafts();
    if (state.smartDrafts.length) {
      showToast(`Found ${state.smartDrafts.length} item${state.smartDrafts.length === 1 ? '' : 's'} to review`);
    } else {
      showToast('Could not detect items from those photos');
    }
  });

  document.getElementById('smart-summary-list').addEventListener('change', (e) => {
    if (e.target.dataset.smartToggle !== undefined) {
      state.smartDrafts[Number(e.target.dataset.smartToggle)].keep = e.target.checked;
      renderSmartDrafts();
      return;
    }
    if (e.target.dataset.smartField) {
      const idx = Number(e.target.dataset.smartIdx);
      state.smartDrafts[idx][e.target.dataset.smartField] = e.target.value;
    }
  });

  document.getElementById('smart-summary-list').addEventListener('input', (e) => {
    if (e.target.dataset.smartField) {
      const idx = Number(e.target.dataset.smartIdx);
      state.smartDrafts[idx][e.target.dataset.smartField] = e.target.value;
    }
  });

  document.getElementById('smart-save-btn').addEventListener('click', async () => {
    const selected = state.smartDrafts.filter((d) => d.keep);
    if (!selected.length) return;
    const itemsToAdd = selected.map((d, i) => ({
      id: `item-${Date.now()}-${i}`,
      name: d.name.trim() || generateAutoName(d.category),
      category: d.category,
      color: d.color.trim(),
      size: d.size.trim(),
      productUrl: '',
      image: d.image,
      createdAt: Date.now() + i
    }));
    state.items.unshift(...itemsToAdd);
    await saveItems(state.items);
    state.smartDrafts = [];
    document.getElementById('smart-photo-input').value = '';
    document.getElementById('smart-analyze-btn').disabled = true;
    renderSmartDrafts();
    closeModal('add-modal');
    renderAll();
    showToast(`Added ${itemsToAdd.length} item${itemsToAdd.length > 1 ? 's' : ''}`);
  });

  // From Link Tab (URL clue reader)
  document.getElementById('link-read-btn').addEventListener('click', () => {
    const raw = document.getElementById('link-url-input').value.trim();
    const errorEl = document.getElementById('link-form-error');
    const clues = parseProductUrlClues(raw);
    if (!clues) {
      errorEl.textContent = 'Please paste a valid web link (starting with https://).';
      errorEl.hidden = false;
      return;
    }
    errorEl.hidden = true;
    if (clues.name) document.getElementById('link-name').value = clues.name;
    document.getElementById('link-category').value = clues.category;
    if (clues.color) document.getElementById('link-color').value = clues.color;
    showToast('Filled clues from the link — edit anything below');
  });

  document.getElementById('link-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('link-form-error');
    const productUrl = document.getElementById('link-url-input').value.trim();
    const name = document.getElementById('link-name').value.trim();
    const category = document.getElementById('link-category').value;
    const color = document.getElementById('link-color').value.trim();
    const size = document.getElementById('link-size').value.trim();
    const file = document.getElementById('link-photo').files[0];

    if (!name) {
      errorEl.textContent = 'Please enter an item name.';
      errorEl.hidden = false;
      return;
    }
    errorEl.hidden = true;

    let image = makeCategoryPlaceholderSvg(category, name);
    if (file) {
      try {
        image = await compressImageFile(file);
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.hidden = false;
        return;
      }
    }

    state.items.unshift({
      id: `item-${Date.now()}`,
      name,
      category,
      color,
      size,
      productUrl,
      image,
      createdAt: Date.now()
    });
    await saveItems(state.items);
    e.target.reset();
    closeModal('add-modal');
    renderAll();
    showToast(`Added "${name}"`);
  });

  // Detail Edit Modal
  document.getElementById('detail-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('detail-id').value;
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    item.name = document.getElementById('detail-name').value.trim() || item.name;
    item.category = document.getElementById('detail-category').value;
    item.color = document.getElementById('detail-color').value.trim();
    item.size = document.getElementById('detail-size').value.trim();
    item.productUrl = document.getElementById('detail-url').value.trim();
    await saveItems(state.items);
    closeModal('detail-modal');
    renderAll();
    showToast('Saved changes');
  });

  document.getElementById('detail-tryon-btn').addEventListener('click', () => {
    const id = document.getElementById('detail-id').value;
    closeModal('detail-modal');
    navigate('tryon');
    document.getElementById('tryon-garment-select').value = id;
    selectTryonItem(id);
  });

  document.getElementById('detail-delete-btn').addEventListener('click', async () => {
    const id = document.getElementById('detail-id').value;
    const prevItems = [...state.items];
    const prevOutfits = state.outfits.map((o) => ({ ...o, itemIds: [...o.itemIds] }));
    const removed = state.items.find((i) => i.id === id);
    if (!removed) return;

    state.items = state.items.filter((i) => i.id !== id);
    state.outfits = state.outfits.map((o) => ({
      ...o,
      itemIds: o.itemIds.filter((itemId) => itemId !== id)
    }));
    await saveItems(state.items);
    await saveOutfits(state.outfits);
    closeModal('detail-modal');
    renderAll();

    showToast(`Removed "${removed.name}"`, async () => {
      state.items = prevItems;
      state.outfits = prevOutfits;
      await saveItems(state.items);
      await saveOutfits(state.outfits);
      renderAll();
    });
  });

  // Manual outfit builder dynamic category rows
  document.getElementById('add-outfit-category-btn').addEventListener('click', () => {
    const used = new Set(state.outfitRows.map((r) => r.category));
    const nextCategory = CATEGORIES.find((c) => !used.has(c)) || 'Top';
    state.outfitRows.push({ category: nextCategory, itemId: '' });
    renderOutfitRows();
    showToast(`Added ${nextCategory} row`);
  });

  document.getElementById('outfit-category-rows').addEventListener('change', (e) => {
    if (e.target.dataset.outfitCatSelect !== undefined) {
      const idx = Number(e.target.dataset.outfitCatSelect);
      state.outfitRows[idx].category = e.target.value;
      state.outfitRows[idx].itemId = '';
      renderOutfitRows();
      return;
    }
    if (e.target.dataset.outfitItemSelect !== undefined) {
      const idx = Number(e.target.dataset.outfitItemSelect);
      state.outfitRows[idx].itemId = e.target.value;
    }
  });

  document.getElementById('outfit-category-rows').addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-remove-outfit-row]');
    if (!removeBtn) return;
    const idx = Number(removeBtn.dataset.removeOutfitRow);
    if (state.outfitRows.length <= 1) return;
    state.outfitRows.splice(idx, 1);
    renderOutfitRows();
    showToast('Removed category row');
  });

  // Manual outfit builder form
  document.getElementById('outfit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('outfit-form-error');
    const name = document.getElementById('outfit-name').value.trim();
    const occasion = document.getElementById('outfit-occasion').value.trim();
    const itemIds = [...new Set(state.outfitRows.map((r) => r.itemId).filter(Boolean))];

    if (!name) {
      errorEl.textContent = 'Please give this outfit a name.';
      errorEl.hidden = false;
      return;
    }
    if (!itemIds.length) {
      errorEl.textContent = 'Choose at least one piece from your closet.';
      errorEl.hidden = false;
      return;
    }
    errorEl.hidden = true;

    state.outfits.unshift({
      id: `outfit-${Date.now()}`,
      name,
      occasion,
      mood: '',
      weather: '',
      itemIds,
      createdAt: Date.now()
    });
    await saveOutfits(state.outfits);
    e.target.reset();
    state.outfitRows = [{ category: 'Top', itemId: '' }];
    renderAll();
    showToast(`Built outfit "${name}"`);
  });

  // Try-On 3-angle photo uploads
  document.querySelectorAll('[data-angle-upload]').forEach((input) => {
    input.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const angle = e.target.dataset.angleUpload;
      try {
        const dataUrl = await compressImageFile(file, { maxSize: 900, quality: 0.85 });
        state.tryonPhotos[angle] = dataUrl;
        state.activeAngle = angle;
        await saveTryonPhotos(state.tryonPhotos);
        renderAngles();
        renderToday();
        await loadActiveAngleToCanvas();
        showToast(`Saved ${angle} photo`);
      } catch {
        showToast('Could not open that photo. Try a JPG or PNG.');
      }
      e.target.value = '';
    });
  });

  document.getElementById('tryon-garment-select').addEventListener('change', (e) => {
    const id = e.target.value;
    selectTryonItem(id);
    const picked = state.items.find((i) => i.id === id);
    showToast(picked ? `Loaded "${picked.name}" on preview` : 'Cleared piece from preview');
  });

  ['tryon-scale', 'tryon-x', 'tryon-y', 'tryon-opacity'].forEach((id) => {
    document.getElementById(id).addEventListener('input', (e) => {
      document.getElementById(`${id}-val`).textContent = `${e.target.value}%`;
      drawTryonCanvas();
    });
  });

  document.getElementById('tryon-download-btn').addEventListener('click', () => {
    if (!state.tryonBaseImg && !state.tryonGarmentImg) {
      showToast('Upload a photo or pick a piece first.');
      return;
    }
    const canvas = document.getElementById('tryon-canvas');
    const a = document.createElement('a');
    a.download = `wearly-preview-${Date.now()}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    showToast('Saved preview image');
  });

  // Backup Export / Import / Reset
  document.getElementById('export-backup-btn').addEventListener('click', () => {
    const payload = {
      app: 'wearly-new',
      version: 2,
      exportedAt: new Date().toISOString(),
      items: state.items,
      outfits: state.outfits,
      tryonPhotos: state.tryonPhotos
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wearly-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup file saved');
  });

  document.getElementById('import-backup-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.items) || !Array.isArray(data.outfits)) {
          throw new Error('Invalid backup');
        }
        state.items = data.items;
        state.outfits = data.outfits;
        if (data.tryonPhotos) state.tryonPhotos = data.tryonPhotos;
        await saveItems(state.items);
        await saveOutfits(state.outfits);
        await saveTryonPhotos(state.tryonPhotos);
        renderAll();
        showToast('Backup restored');
      } catch {
        showToast('That file does not look like a My Drip backup.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.settings.theme === 'system') applyTheme('system');
  });

  // Single-stack accordion focus: opening one closes sibling accordions in the same section
  document.addEventListener(
    'toggle',
    (e) => {
      const target = e.target;
      if (!(target instanceof HTMLDetailsElement) || !target.open || !target.classList.contains('accordion')) {
        return;
      }
      const parent = target.parentElement;
      if (!parent) return;
      parent.querySelectorAll(':scope > details.accordion[open]').forEach((sibling) => {
        if (sibling !== target) sibling.open = false;
      });
    },
    true
  );
}

function renderAiSettings() {
  const ai = state.settings.ai || { provider: 'gemini', apiKey: '' };
  const connected = isAiConfigured(ai);
  const label = getAiProviderLabel(ai.provider);

  const keyEl = document.getElementById('ai-api-key');
  const statusText = document.getElementById('ai-status-text');
  const statusPill = document.getElementById('ai-status-pill');
  const removeBtn = document.getElementById('ai-remove-btn');
  const checkingText = document.getElementById('ai-checking-text');
  const suggestNote = document.getElementById('suggest-ai-status');
  const suggestBox = document.getElementById('suggest-ai-connect-box');
  const smartNote = document.getElementById('smart-ai-status');
  const smartBox = document.getElementById('smart-ai-connect-box');

  keyEl.value = ai.apiKey || '';
  removeBtn.hidden = !connected;
  checkingText.hidden = true;

  if (connected) {
    statusText.textContent = `Connected to ${label} using your personal key on this device.`;
    statusPill.textContent = 'Connected';
    suggestBox.hidden = true;
    suggestNote.hidden = false;
    suggestNote.innerHTML = `Using your <strong>${esc(label)}</strong> key. <button type="button" class="text-link" data-view="settings">Manage</button>`;
    smartBox.hidden = true;
    smartNote.hidden = false;
    smartNote.innerHTML = `Using your <strong>${esc(label)}</strong> key to spot garments. <button type="button" class="text-link" data-goto-settings-ai>Manage</button>`;
  } else {
    statusText.textContent = 'Not connected — using built-in offline mode.';
    statusPill.textContent = 'Offline';
    suggestNote.hidden = true;
    suggestBox.hidden = false;
    smartNote.hidden = true;
    smartBox.hidden = false;
  }
}

let aiVerifyBusy = false;

async function verifyAndSaveAiKey(inputEl, errorEl) {
  const apiKey = inputEl.value.trim();
  if (!apiKey || aiVerifyBusy) return;

  const provider = detectAiProvider(apiKey);
  if (!provider) {
    errorEl.textContent = "That doesn't look like a Gemini key (starts with AQ. or AIza) or an OpenAI key (starts with sk-).";
    errorEl.hidden = false;
    return;
  }

  const label = getAiProviderLabel(provider);
  const checkingText = document.getElementById('ai-checking-text');
  aiVerifyBusy = true;
  errorEl.hidden = true;
  inputEl.disabled = true;
  if (inputEl.id === 'ai-api-key' && checkingText) {
    checkingText.textContent = `Checking your ${label} key…`;
    checkingText.hidden = false;
  }
  showToast(`Checking your ${label} key…`);

  try {
    const res = await testAiConnection({ provider, apiKey });
    state.settings.ai = { provider: res.provider || provider, apiKey };
    await saveSettings(state.settings);
    document.getElementById('ai-error-text').hidden = true;
    document.getElementById('suggest-ai-error').hidden = true;
    document.getElementById('smart-ai-error').hidden = true;
    document.getElementById('suggest-ai-key-input').value = '';
    document.getElementById('smart-ai-key-input').value = '';
    renderAiSettings();
    showToast(res.message);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  } finally {
    aiVerifyBusy = false;
    inputEl.disabled = false;
    if (checkingText) checkingText.hidden = true;
  }
}

function bindAiKeyInput(inputId, errorId) {
  const inputEl = document.getElementById(inputId);
  const errorEl = document.getElementById(errorId);
  if (!inputEl || !errorEl) return;

  inputEl.addEventListener('paste', () => {
    setTimeout(() => verifyAndSaveAiKey(inputEl, errorEl), 0);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      verifyAndSaveAiKey(inputEl, errorEl);
    }
  });

  inputEl.addEventListener('blur', () => {
    const val = inputEl.value.trim();
    const currentSaved = (state.settings.ai?.apiKey || '').trim();
    if (val && val !== currentSaved) {
      verifyAndSaveAiKey(inputEl, errorEl);
    }
  });
}

function bindAiEvents() {
  bindAiKeyInput('ai-api-key', 'ai-error-text');
  bindAiKeyInput('suggest-ai-key-input', 'suggest-ai-error');
  bindAiKeyInput('smart-ai-key-input', 'smart-ai-error');

  document.getElementById('ai-remove-btn').addEventListener('click', async () => {
    const provider = state.settings.ai?.provider || 'gemini';
    state.settings.ai = { provider, apiKey: '' };
    await saveSettings(state.settings);
    document.getElementById('ai-error-text').hidden = true;
    renderAiSettings();
    showToast('Removed your AI key — switched back to offline mode');
  });
}

function openWelcomeScreen() {
  document.getElementById('welcome-screen').hidden = false;
}

async function dismissWelcomeScreen(goToAi = false) {
  document.getElementById('welcome-screen').hidden = true;
  state.settings.welcomeSeen = true;
  await saveSettings(state.settings);
  if (goToAi) {
    navigate('settings');
    const aiAcc = document.getElementById('ai-api-key')?.closest('details.accordion');
    if (aiAcc) aiAcc.open = true;
    setTimeout(() => document.getElementById('ai-api-key')?.focus(), 80);
    showToast('Paste your Gemini or OpenAI key below');
  } else {
    showToast('Welcome to My Drip');
  }
}

async function init() {
  const loaded = await loadState();
  state.items = loaded.items;
  state.outfits = loaded.outfits;
  state.settings = loaded.settings || { theme: 'dark', ai: { provider: 'gemini', apiKey: '' } };
  if (!state.settings.ai) state.settings.ai = { provider: 'gemini', apiKey: '' };
  state.tryonPhotos = loaded.tryonPhotos || { front: null, side: null, back: null };

  applyTheme(state.settings.theme || 'dark');
  renderManualCategoryChips();
  renderSizeChips('manual-size-chips', 'manual-size-custom');
  renderSizeChips('link-size-chips', 'link-size');
  renderSuggestChips();
  bindEvents();
  bindAiEvents();
  renderAiSettings();
  renderAll();
  registerServiceWorker();

  document.getElementById('welcome-start-btn').addEventListener('click', () => {
    dismissWelcomeScreen(false);
  });
  document.getElementById('welcome-connect-ai-btn').addEventListener('click', () => {
    dismissWelcomeScreen(true);
  });
  if (!state.settings.welcomeSeen) {
    openWelcomeScreen();
  }
}

init();
