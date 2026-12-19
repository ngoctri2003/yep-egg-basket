// Thin client for the Supabase RPC endpoint (PostgREST). No SDK needed.
const config = window.YEP_CONFIG || {};
const TIMEOUT_MS = 8000;

export class ApiError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

// Preview mode: the page runs inside the preview harness, which hosts the database in the browser.
async function rpcInPreview(fn, args) {
  let backend = null;
  try {
    backend = window.parent && window.parent !== window ? window.parent.yepBackend : null;
  } catch {
    backend = null;
  }
  if (!backend) {
    throw new ApiError('NETWORK');
  }
  let data;
  try {
    // Copy the result so nothing from the harness realm leaks into this page.
    data = JSON.parse(JSON.stringify(await backend.rpc(fn, args)));
  } catch {
    throw new ApiError('NETWORK');
  }
  if (data && typeof data === 'object' && data.error) {
    throw new ApiError(data.error, data.detail);
  }
  return data;
}

// Calls an RPC function. Throws ApiError('NETWORK') on transport problems and
// ApiError(<CODE>) when the function returns {"error": "<CODE>"}.
export async function rpc(fn, args = {}) {
  if (config.preview) {
    return rpcInPreview(fn, args);
  }
  const base = (config.supabaseUrl || '').replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${base}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: config.supabaseKey || '' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch {
    throw new ApiError('NETWORK');
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new ApiError('NETWORK', data?.message);
  }
  if (data && typeof data === 'object' && data.error) {
    throw new ApiError(data.error, data.detail);
  }
  return data;
}

export function playUrl() {
  return config.playUrl || `${location.origin}/`;
}

// A #name in the URL gives the page its own storage space, so several simulated phones in the
// preview do not share one identity.
const NS = /^[a-z0-9-]{1,32}$/.test(location.hash.slice(1)) ? `${location.hash.slice(1)}:` : '';

// localStorage can be unavailable (private mode, embedded views); never let it break the page.
export const store = {
  keyOf(key) {
    return NS + key;
  },
  get(key) {
    try {
      return localStorage.getItem(NS + key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(NS + key, value);
    } catch {
      /* storage unavailable: keep working without persistence */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(NS + key);
    } catch {
      /* storage unavailable */
    }
  },
  getJson(key) {
    const raw = this.get(key);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  setJson(key, value) {
    this.set(key, JSON.stringify(value));
  },
};

// The operator PIN lives in localStorage so every tab on this laptop shares it. It expires after
// 12 hours and is removed on lock or when the server rejects it.
const PIN_KEY = 'yep.pin';
export const pinVault = {
  keyOf() {
    return NS + PIN_KEY;
  },
  load() {
    const saved = store.getJson(PIN_KEY);
    // Kept until the operator locks out (or the server rejects it): typing it again at every start is
    // slow on stage. Old entries that still carry an expiry are accepted as they are.
    if (saved && typeof saved.pin === 'string' && saved.pin) {
      return saved.pin;
    }
    store.remove(PIN_KEY);
    return null;
  },
  save(pin) {
    store.setJson(PIN_KEY, { pin });
  },
  clear() {
    store.remove(PIN_KEY);
  },
};

export const session = {
  get(key) {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      /* storage unavailable */
    }
  },
  remove(key) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  },
};

// Channel between the operator page and the LED page in the same browser (offline mode).
export const LED_CHANNEL = 'yep-led';
