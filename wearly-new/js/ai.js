// Wearly Bring-Your-Own-Key (BYOK) AI helper
// Supports Google Gemini and OpenAI directly from the user's own browser.
// Each user's personal key stays stored privately on their own device only.

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const OPENAI_MODEL = 'gpt-4o-mini';

export const GEMINI_KEY_URL = 'https://aistudio.google.com/apikey';
export const OPENAI_KEY_URL = 'https://platform.openai.com/api-keys';

export function detectAiProvider(apiKey) {
  const key = String(apiKey || '').trim();
  if (key.startsWith('AQ.') || key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-')) return 'openai';
  return null;
}

export function getAiProviderLabel(provider) {
  return provider === 'openai' ? 'OpenAI' : 'Google Gemini';
}

export function isAiConfigured(aiSettings) {
  return Boolean(aiSettings && aiSettings.apiKey && aiSettings.apiKey.trim().length > 8);
}

function splitDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
  if (!match) return null;
  return { mimeType: match[1], base64: match[2] };
}

function parseJsonSafe(text) {
  if (!text) return null;
  const cleaned = String(text)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function friendlyError(status, provider, fallbackMsg = '') {
  const label = getAiProviderLabel(provider);
  if (status === 400 || status === 401 || status === 403) {
    return `Your ${label} key was rejected. Double-check that you copied the full key and it is active.`;
  }
  if (status === 429) {
    return `Your ${label} account hit its usage limit for now. Try again in a minute.`;
  }
  return fallbackMsg || `Could not reach ${label}. Check your internet connection and try again.`;
}

async function callGemini({ apiKey, parts, jsonMode = false }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts }]
  };
  if (jsonMode) {
    body.generationConfig = { responseMimeType: 'application/json' };
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Could not reach Google Gemini. Check your internet connection.');
  }

  if (!res.ok) {
    let msg = '';
    try {
      const errJson = await res.json();
      msg = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    throw new Error(friendlyError(res.status, 'gemini', msg));
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return text.trim();
}

async function callOpenAi({ apiKey, content, jsonMode = false }) {
  const body = {
    model: OPENAI_MODEL,
    messages: [{ role: 'user', content }],
    temperature: 0.4
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  let res;
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Could not reach OpenAI. Check your internet connection.');
  }

  if (!res.ok) {
    let msg = '';
    try {
      const errJson = await res.json();
      msg = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    throw new Error(friendlyError(res.status, 'openai', msg));
  }

  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

export async function testAiConnection(aiSettings) {
  const apiKey = (aiSettings?.apiKey || '').trim();
  if (!apiKey) {
    throw new Error('Please paste your key first.');
  }
  const provider = aiSettings?.provider || detectAiProvider(apiKey);
  if (!provider) {
    throw new Error("That doesn't look like a Gemini key (starts with AQ. or AIza) or an OpenAI key (starts with sk-).");
  }

  if (provider === 'openai') {
    await callOpenAi({
      apiKey,
      content: 'Reply with the single word OK.'
    });
  } else {
    await callGemini({
      apiKey,
      parts: [{ text: 'Reply with the single word OK.' }]
    });
  }
  return { ok: true, provider, message: `Connected to ${getAiProviderLabel(provider)}!` };
}

export async function analyzeGarmentPhoto(imageDataUrl, categories, aiSettings) {
  const provider = aiSettings?.provider === 'openai' ? 'openai' : 'gemini';
  const apiKey = (aiSettings?.apiKey || '').trim();
  if (!apiKey) throw new Error('No AI key connected.');

  const catList = categories.join(', ');
  const prompt = `Identify every distinct clothing item or accessory visible in this photo.
For each item return:
- name: short, plain, everyday name (2 to 4 words, e.g. "Navy Linen Shirt")
- category: MUST be strictly one of: ${catList}
- color: main color in 1 word (e.g. "Navy")

Respond ONLY with valid JSON in this exact format:
{"items":[{"name":"...","category":"...","color":"..."}]}`;

  let rawText = '';
  if (provider === 'openai') {
    rawText = await callOpenAi({
      apiKey,
      jsonMode: true,
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ]
    });
  } else {
    const imgPart = splitDataUrl(imageDataUrl);
    if (!imgPart) throw new Error('Could not read that photo for AI analysis.');
    rawText = await callGemini({
      apiKey,
      jsonMode: true,
      parts: [
        { text: prompt },
        { inlineData: { mimeType: imgPart.mimeType, data: imgPart.base64 } }
      ]
    });
  }

  const parsed = parseJsonSafe(rawText);
  const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
  const validCats = new Set(categories);

  return rawItems
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      name: String(entry.name || '').trim().slice(0, 48),
      category: validCats.has(entry.category) ? entry.category : categories[0],
      color: String(entry.color || '').trim().slice(0, 24)
    }));
}

export async function generateAiOutfits(items, criteria, aiSettings) {
  const provider = aiSettings?.provider === 'openai' ? 'openai' : 'gemini';
  const apiKey = (aiSettings?.apiKey || '').trim();
  if (!apiKey) throw new Error('No AI key connected.');
  if (!items.length) return [];

  const compactCloset = items.map((i) => ({
    id: i.id,
    name: i.name,
    category: i.category,
    color: i.color || '',
    size: i.size || ''
  }));

  const prompt = `You are a friendly personal stylist helping a non-technical user pick outfits ONLY from their existing closet.

User's closet (JSON):
${JSON.stringify(compactCloset)}

User's request:
- Description: ${criteria.note || '(none)'}
- Occasion: ${criteria.occasion || '(none)'}
- Mood: ${criteria.mood || '(none)'}
- Weather: ${criteria.weather || '(none)'}

Suggest 2 to 3 complete outfits using ONLY item IDs that exist in the closet above.
Keep reasons short, warm, and in plain everyday language (1 sentence).

Respond ONLY with valid JSON in this exact format:
{"outfits":[{"name":"...","occasion":"...","itemIds":["..."],"reason":"..."}]}`;

  let rawText = '';
  if (provider === 'openai') {
    rawText = await callOpenAi({
      apiKey,
      jsonMode: true,
      content: prompt
    });
  } else {
    rawText = await callGemini({
      apiKey,
      jsonMode: true,
      parts: [{ text: prompt }]
    });
  }

  const parsed = parseJsonSafe(rawText);
  const rawOutfits = Array.isArray(parsed?.outfits) ? parsed.outfits : [];
  const itemMap = new Map(items.map((i) => [i.id, i]));

  return rawOutfits
    .map((o, idx) => {
      const picked = [...new Set(Array.isArray(o?.itemIds) ? o.itemIds : [])]
        .map((id) => itemMap.get(id))
        .filter(Boolean);
      if (!picked.length) return null;
      return {
        id: `ai-sug-${Date.now()}-${idx}`,
        name: String(o?.name || 'Styled Look').trim().slice(0, 48),
        occasion: String(o?.occasion || criteria.occasion || '').trim(),
        mood: criteria.mood || '',
        weather: criteria.weather || '',
        reason: String(o?.reason || 'Paired from pieces already in your closet.').trim(),
        items: picked
      };
    })
    .filter(Boolean);
}
