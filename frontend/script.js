/**
 * NATULAC PWA · script.js  v1.2
 * Cambios:
 *  - Zona eliminada del formulario de despacho
 *  - Panel Admin separado en tabs: Clientes / Usuarios
 *  - CRUD: agregar y eliminar clientes desde la app
 *  - CRUD: agregar y eliminar usuarios desde la app
 */

'use strict';

// ─────────────────────────────────────────────────────────
//  CONFIGURACIÓN
// ─────────────────────────────────────────────────────────
const CONFIG = {
  // Servidor de producción (red interna)
  GAS_URL: 'http://190.142.197.126:3001',
  ACTION_PARAM: "action",
  SESSION_KEY: "natulac_session",
  CLIENTES_CACHE_KEY: "natulac_clientes_v1",
  FACTURAS_CACHE_KEY: "natulac_facturas_v1",
  USERS_CACHE_KEY: "natulac_users_v1",
  NOVEDADES_CACHE_KEY: "natulac_novedades_v1",
  NOVEDADES_TIEMPO_CACHE_KEY: "natulac_novedades_tiempo_v1",
  QUEUE_KEY: "natulac_offline_queue"
};

// ─────────────────────────────────────────────────────────
//  ESTADO
// ─────────────────────────────────────────────────────────
const State = {
  session: null,
  clientes: [],
  incidencias: [],
  currentGeo: null,
  geoWatchId: null,
  deferredInstall: null,
  isOffline: false,
  lastOfflineToast: 0,
  lastStateChange: Date.now(),
  consecutiveFailures: 0,
  facturasPendientes: [],
  facturasSeleccionadas: [],
  novedadesSeleccionadas: [],
  novedadesTiempo: [],
  novedadesTiempoSeleccionadas: [],
  registrosData: []
};

// ─────────────────────────────────────────────────────────
//  UI HELPERS
// ─────────────────────────────────────────────────────────

function showToast(msg, type = 'info', duration = 3500) {
  const el = document.createElement('div');
  el.className = `toast-msg toast-${type}`;
  el.innerHTML = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'all .3s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateX(110%)';
    setTimeout(() => el.remove(), 300);
  }, duration);
}

function setLoader(visible) {
  document.getElementById('global-loader').classList.toggle('hidden', !visible);
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

function showTab(tabId) {
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`tab-${tabId}`)?.classList.add('active');
  document.querySelector(`.nav-tab-btn[data-tab="${tabId}"]`)?.classList.add('active');
  localStorage.setItem('activeTab', tabId);
}

function setBtnLoading(btn, loading, originalHTML) {
  btn.disabled = loading;
  if (loading) {
    btn.dataset.original = btn.innerHTML;
    btn.innerHTML = '<span class="spinner-ring" style="width:16px;height:16px;border-width:2px;display:inline-block;vertical-align:middle;margin-right:.3rem;"></span>Guardando…';
  } else {
    btn.innerHTML = originalHTML || btn.dataset.original || btn.innerHTML;
  }
}

// ─────────────────────────────────────────────────────────
//  API
// ─────────────────────────────────────────────────────────

async function apiGet(params = {}, timeout = 30000) {
  if (!navigator.onLine) {
    throw new Error('offline');
  }

  const url = new URL(CONFIG.GAS_URL);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url.toString(), { method: 'GET', mode: 'cors', signal: controller.signal });
    clearTimeout(timer);

    if (res.status === 503 || res.status === 504 || res.status === 408) throw new Error('Servidor saturado (503/504). Reintenta.');
    if (!res.ok) throw new Error(`Error de Servidor (HTTP ${res.status})`);

    const data = await res.json();
    State.consecutiveFailures = 0;
    setOnlineUI(true);
    return data;
  } catch (err) {
    clearTimeout(timer);
    if (isOfflineError(err)) {
      State.consecutiveFailures++;
      if (!navigator.onLine || State.consecutiveFailures >= 2) {
        setOnlineUI(false);
      }
      throw new Error('offline');
    }
    if (err.name === 'AbortError') throw new Error('Tiempo de espera agotado. Reintenta.');
    if (err.name === 'SyntaxError') throw new Error('El servidor envió una respuesta inválida.');
    throw err;
  }
}

async function apiPost(payload = {}, timeout = 30000) {
  if (!navigator.onLine) {
    throw new Error('offline');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(CONFIG.GAS_URL, {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (res.status === 503 || res.status === 504 || res.status === 408) throw new Error('Servidor saturado. Reintenta.');
    if (!res.ok) throw new Error(`Error de Servidor (HTTP ${res.status})`);

    const data = await res.json();
    State.consecutiveFailures = 0;
    setOnlineUI(true);
    return data;
  } catch (err) {
    clearTimeout(timer);
    if (isOfflineError(err)) {
      State.consecutiveFailures++;
      if (!navigator.onLine || State.consecutiveFailures >= 2) {
        setOnlineUI(false);
      }
      throw new Error('offline');
    }
    if (err.name === 'AbortError') throw new Error('Tiempo de espera agotado.');
    if (err.name === 'SyntaxError') throw new Error('Respuesta de servidor inválida.');
    throw err;
  }
}

function isOfflineError(err) {
  const msg = (err.message || '').toLowerCase();
  const name = (err.name || '');
  return !navigator.onLine ||
    name === 'AbortError' ||
    name === 'TypeError' ||
    msg.includes('fetch') ||
    msg.includes('network') ||
    msg === 'offline';
}

// ─────────────────────────────────────────────────────────
//  AUTH
// ─────────────────────────────────────────────────────────

function loadSession() { try { const r = localStorage.getItem(CONFIG.SESSION_KEY); return r ? JSON.parse(r) : null; } catch { return null; } }
function saveSession(s) { localStorage.setItem(CONFIG.SESSION_KEY, JSON.stringify(s)); }
function clearSession() { localStorage.removeItem(CONFIG.SESSION_KEY); }

// Cache de usuarios para login offline
function getUsersCache() { try { const r = localStorage.getItem(CONFIG.USERS_CACHE_KEY); return r ? JSON.parse(r) : {}; } catch { return {}; } }
function saveUserToCache(cedula, clave, nombre, rol) {
  const users = getUsersCache();
  users[cedula] = { clave, nombre, rol };
  localStorage.setItem(CONFIG.USERS_CACHE_KEY, JSON.stringify(users));
}
function checkUserCache(cedula, clave) {
  const users = getUsersCache();
  const u = users[cedula];
  return (u && u.clave === clave) ? { cedula, nombre: u.nombre, rol: u.rol } : null;
}

function applyRoleUI(session) {
  const isAdmin = session.rol?.toLowerCase() === 'admin';
  const badge = document.getElementById('role-badge');
  badge.textContent = session.rol || 'User';
  badge.className = `role-badge${isAdmin ? ' admin' : ''}`;
  document.getElementById('header-user').textContent = session.nombre || session.cedula;

  // Todos ven Registros; solo Admin ve Clientes y Usuarios
  document.getElementById('tab-btn-registros').classList.remove('hidden-tab');
  ['tab-btn-clientes', 'tab-btn-usuarios'].forEach(id => {
    document.getElementById(id).classList.toggle('hidden-tab', !isAdmin);
  });
}

async function handleLogin() {
  const cedula = document.getElementById('inp-cedula').value.trim();
  const clave = document.getElementById('inp-clave').value;
  if (!cedula || !clave) { showToast('Ingresa cédula y clave.', 'error'); return; }

  const btn = document.getElementById('btn-login');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-ring" style="width:20px;height:20px;border-width:3px;margin:0 auto;display:block;"></span>';

  try {
    const res = await apiGet({ action: 'login', cedula, clave });
    if (res.ok) {
      const session = { cedula, nombre: res.nombre, rol: res.rol };
      State.session = session;
      saveSession(session);
      saveUserToCache(cedula, clave, res.nombre, res.rol); // Guardar para offline
      initApp();
    } else {
      showToast(res.mensaje || 'Credenciales incorrectas.', 'error');
    }
  } catch (err) {
    const isOffline = (err.message === 'offline');
    const offlineUser = checkUserCache(cedula, clave);

    if (isOffline && offlineUser) {
      State.session = offlineUser;
      saveSession(offlineUser);
      showToast('Modo offline: sesión iniciada con credenciales locales.', 'info');
      initApp();
    } else if (isOffline) {
      showToast('Sin conexión y no hay datos locales para este usuario.', 'error');
    } else {
      showToast(err.message || 'Error de conexión con el servidor.', 'error');
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-box-arrow-in-right me-2"></i>Ingresar';
  }
}

// ─────────────────────────────────────────────────────────
//  CLIENTES — carga y caché
// ─────────────────────────────────────────────────────────

async function loadClientes(forceSync = false) {
  const raw = localStorage.getItem(CONFIG.CLIENTES_CACHE_KEY);

  // 1. Cargar desde cache inmediatamente para que la búsqueda funcione ya
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      State.clientes = (parsed && parsed.data) ? parsed.data : (Array.isArray(parsed) ? parsed : []);
    } catch (e) {
      State.clientes = [];
    }
  }

  // 2. Si estamos offline y tenemos datos, no hacemos nada más
  if (!navigator.onLine && State.clientes.length > 0) return;

  // 3. Intentar actualizar en segundo plano o si se fuerza
  try {
    const res = await apiGet({ action: 'getClientes' });
    if (res.ok && Array.isArray(res.data)) {
      State.clientes = res.data;
      localStorage.setItem(CONFIG.CLIENTES_CACHE_KEY, JSON.stringify({ data: res.data, timestamp: Date.now() }));
      console.log('Clientes sincronizados:', State.clientes.length);
    }
  } catch (err) {
    console.warn('No se pudo actualizar la lista de clientes (offline).');
  }
}

// ─────────────────────────────────────────────────────────
//  NOVEDADES — carga y caché
// ─────────────────────────────────────────────────────────

async function loadNovedades(forceSync = false) {
  const raw = localStorage.getItem(CONFIG.NOVEDADES_CACHE_KEY);

  // 1. Cargar desde cache inmediatamente
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      State.novedades = (parsed && parsed.data) ? parsed.data : (Array.isArray(parsed) ? parsed : []);
    } catch (e) {
      State.novedades = [];
    }
  }

  // Fallback si no hay nada en caché
  const fallbackList = [
    { id: 1, nombre: 'Conforme' },
    { id: 2, nombre: 'Devolucion' }
  ];

  if (!State.novedades || State.novedades.length === 0) {
    State.novedades = fallbackList;
  }

  if (!navigator.onLine && State.novedades.length > 0) return;

  try {
    const res = await apiGet({ action: 'getNovedades' });
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      State.novedades = res.data;
      localStorage.setItem(CONFIG.NOVEDADES_CACHE_KEY, JSON.stringify({ data: res.data, timestamp: Date.now() }));
      console.log('Novedades sincronizadas:', State.novedades.length);
    }
  } catch (err) {
    console.warn('No se pudo actualizar la lista de novedades (offline o error de tabla).');
  }
}

function initNovedades() {
  const inp = document.getElementById('inp-novedad-search');
  const list = document.getElementById('autocomplete-novedades-list');
  if (!inp || inp.dataset.initialized) return;
  inp.dataset.initialized = 'true';

  let selectedIdx = -1;

  function showNovedadesList(q) {
    q = (q || '').toLowerCase().trim();
    list.innerHTML = ''; selectedIdx = -1;

    const safeNovedades = (State.novedades || []).map(i => i.nombre);
    const matches = safeNovedades.filter(f =>
      (!q || f.toLowerCase().includes(q)) && !State.novedadesSeleccionadas.includes(f)
    );

    if (!matches.length) {
      list.innerHTML = '<div class="autocomplete-empty">Sin novedades disponibles</div>';
      list.classList.add('open'); return;
    }

    matches.forEach((f, i) => {
      const item = document.createElement('div');
      item.className = 'autocomplete-item';
      item.dataset.idx = i;
      if (q) {
        const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        item.innerHTML = f.replace(re, '<mark>$1</mark>');
      } else {
        item.textContent = f;
      }
      item.addEventListener('mousedown', (e) => { e.preventDefault(); selectNovedad(f); });
      list.appendChild(item);
    });
    list.classList.add('open');
    list._matches = matches;
  }

  function selectNovedad(f) {
    // Al ser selección única, vaciamos el array y agregamos el nuevo
    State.novedadesSeleccionadas = [f];
    renderNovedadesSeleccionadas();
    inp.value = '';
    list.classList.remove('open');
    const remaining = (State.novedades || []).map(i => i.nombre).filter(x => !State.novedadesSeleccionadas.includes(x));
    inp.placeholder = 'Novedad seleccionada';
    inp.focus();
  }

  inp.addEventListener('focus', () => {
    if (!inp.disabled && (State.novedades || []).length > 0) showNovedadesList(inp.value);
  });
  inp.addEventListener('click', () => {
    if (!inp.disabled && (State.novedades || []).length > 0) showNovedadesList(inp.value);
  });
  inp.addEventListener('input', () => showNovedadesList(inp.value));
  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !list.contains(e.target)) list.classList.remove('open');
  });
  inp.addEventListener('keydown', e => {
    const items = list.querySelectorAll('.autocomplete-item');
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, items.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); }
    else if (e.key === 'Enter' && selectedIdx >= 0) { e.preventDefault(); selectNovedad(list._matches[selectedIdx]); return; }
    else if (e.key === 'Escape') { list.classList.remove('open'); return; }
    items.forEach((el, i) => el.classList.toggle('selected', i === selectedIdx));
    if (selectedIdx >= 0) items[selectedIdx].scrollIntoView({ block: 'nearest' });
  });
}

function renderNovedadesSeleccionadas() {
  const container = document.getElementById('novedades-seleccionadas');
  if (!container) return;
  container.innerHTML = '';
  State.novedadesSeleccionadas.forEach(f => {
    const chip = document.createElement('div');
    chip.className = 'novedad-chip';
    chip.innerHTML = `<span>${f}</span> <button type="button" aria-label="Remover">&times;</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      State.novedadesSeleccionadas = [];
      renderNovedadesSeleccionadas();
      updateNovedadesValue();
      const inp = document.getElementById('inp-novedad-search');
      if (inp) {
        inp.placeholder = 'Selecciona una novedad...';
      }
    });
    container.appendChild(chip);
  });
  updateNovedadesValue();
}

function renderNovedadesForm() {
  const inp = document.getElementById('inp-novedad-search');
  if (!inp) return;
  State.novedadesSeleccionadas = [];
  renderNovedadesSeleccionadas();

  if (!State.novedades || !State.novedades.length) {
    inp.disabled = true;
    inp.placeholder = 'No hay novedades cargadas.';
    return;
  }

  inp.disabled = false;
  inp.placeholder = 'Selecciona una novedad...';
}

function updateNovedadesValue() {
  const inpObs = document.getElementById('inp-obs');
  if (inpObs) {
    inpObs.value = State.novedadesSeleccionadas.join(' | ');
  }
}

// ─────────────────────────────────────────────────────────
//  NOVEDADES TIEMPO — carga y caché
// ─────────────────────────────────────────────────────────

async function loadNovedadesTiempo(forceSync = false) {
  const raw = localStorage.getItem(CONFIG.NOVEDADES_TIEMPO_CACHE_KEY);

  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      State.novedadesTiempo = (parsed && parsed.data) ? parsed.data : (Array.isArray(parsed) ? parsed : []);
    } catch (e) {
      State.novedadesTiempo = [];
    }
  }

  const fallbackList = [
    { id: 1, nombre: 'Retraso en Despacho' },
    { id: 2, nombre: 'Tráfico / Cola' },
    { id: 3, nombre: 'Problema en Ruta' },
    { id: 4, nombre: 'Otro Motivo' }
  ];

  if (!State.novedadesTiempo || State.novedadesTiempo.length === 0) {
    State.novedadesTiempo = fallbackList;
  }

  if (!navigator.onLine && State.novedadesTiempo.length > 0) return;

  try {
    const res = await apiGet({ action: 'getNovedadesTiempo' });
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      State.novedadesTiempo = res.data;
      localStorage.setItem(CONFIG.NOVEDADES_TIEMPO_CACHE_KEY, JSON.stringify({ data: res.data, timestamp: Date.now() }));
      console.log('Novedades Tiempo sincronizadas:', State.novedadesTiempo.length);
    }
  } catch (err) {
    console.warn('No se pudo actualizar la lista de novedades tiempo (offline o error de tabla).');
  }
}

function initNovedadesTiempo() {
  const inp = document.getElementById('inp-novedad-tiempo-search');
  const list = document.getElementById('autocomplete-novedad-tiempo-list');
  const otroInput = document.getElementById('inp-novedad-tiempo-otro');
  if (!inp || inp.dataset.initialized) return;
  inp.dataset.initialized = 'true';

  if (otroInput) {
    otroInput.addEventListener('input', () => {
      // Forzar que el texto no pase de 250 caracteres
      if (otroInput.value.length > 250) {
        otroInput.value = otroInput.value.slice(0, 250);
      }
      updateNovedadesTiempoValue();
    });
  }

  let selectedIdx = -1;

  function showNovedadesTiempoList(q) {
    q = (q || '').toLowerCase().trim();
    list.innerHTML = ''; selectedIdx = -1;

    const safeNovedades = (State.novedadesTiempo || []).map(i => i.nombre);
    const matches = safeNovedades.filter(f =>
      (!q || f.toLowerCase().includes(q)) && !State.novedadesTiempoSeleccionadas.includes(f)
    ).sort((a, b) => {
      if (a === 'Otro Motivo') return 1;
      if (b === 'Otro Motivo') return -1;
      return a.localeCompare(b);
    });

    if (!matches.length) {
      list.innerHTML = '<div class="autocomplete-empty">Sin opciones disponibles</div>';
      list.classList.add('open'); return;
    }

    matches.forEach((f, i) => {
      const item = document.createElement('div');
      item.className = 'autocomplete-item';
      item.dataset.idx = i;
      if (q) {
        const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        item.innerHTML = f.replace(re, '<mark>$1</mark>');
      } else {
        item.textContent = f;
      }
      item.addEventListener('mousedown', (e) => { e.preventDefault(); selectNovedadTiempo(f); });
      list.appendChild(item);
    });
    list.classList.add('open');
    list._matches = matches;
  }

  function selectNovedadTiempo(f) {
    if (!State.novedadesTiempoSeleccionadas.includes(f)) {
      State.novedadesTiempoSeleccionadas.push(f);
      if (f === 'Otro Motivo') {
        const wrap = document.getElementById('wrap-novedad-tiempo-otro');
        if (wrap) wrap.style.display = 'block';
        if (otroInput) {
          setTimeout(() => otroInput.focus(), 50);
        }
      }
      renderNovedadesTiempoSeleccionadas();
    }
    inp.value = '';
    list.classList.remove('open');
    const remaining = (State.novedadesTiempo || []).map(i => i.nombre).filter(x => !State.novedadesTiempoSeleccionadas.includes(x));
    inp.placeholder = remaining.length > 0 ? 'Seleccionar otra opción...' : 'Todas las opciones seleccionadas';
  }

  inp.addEventListener('focus', () => {
    if (!inp.disabled && (State.novedadesTiempo || []).length > 0) showNovedadesTiempoList(inp.value);
  });
  inp.addEventListener('click', () => {
    if (!inp.disabled && (State.novedadesTiempo || []).length > 0) showNovedadesTiempoList(inp.value);
  });
  inp.addEventListener('input', () => showNovedadesTiempoList(inp.value));
  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !list.contains(e.target)) list.classList.remove('open');
  });
  inp.addEventListener('keydown', e => {
    const items = list.querySelectorAll('.autocomplete-item');
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, items.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); }
    else if (e.key === 'Enter' && selectedIdx >= 0) { e.preventDefault(); selectNovedadTiempo(list._matches[selectedIdx]); return; }
    else if (e.key === 'Escape') { list.classList.remove('open'); return; }
    items.forEach((el, i) => el.classList.toggle('selected', i === selectedIdx));
    if (selectedIdx >= 0) items[selectedIdx].scrollIntoView({ block: 'nearest' });
  });
}

function renderNovedadesTiempoSeleccionadas() {
  const container = document.getElementById('novedad-tiempo-seleccionadas');
  if (!container) return;
  container.innerHTML = '';
  State.novedadesTiempoSeleccionadas.forEach(f => {
    const chip = document.createElement('div');
    chip.className = 'novedad-tiempo-chip';
    chip.innerHTML = `<span>${f}</span> <button type="button" aria-label="Remover">&times;</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      State.novedadesTiempoSeleccionadas = State.novedadesTiempoSeleccionadas.filter(x => x !== f);
      if (f === 'Otro Motivo') {
        const wrap = document.getElementById('wrap-novedad-tiempo-otro');
        if (wrap) wrap.style.display = 'none';
        const otroInput = document.getElementById('inp-novedad-tiempo-otro');
        if (otroInput) otroInput.value = '';
      }
      renderNovedadesTiempoSeleccionadas();
      updateNovedadesTiempoValue();
      const inp = document.getElementById('inp-novedad-tiempo-search');
      if (inp) {
        const remaining = (State.novedadesTiempo || []).map(i => i.nombre).filter(x => !State.novedadesTiempoSeleccionadas.includes(x));
        inp.placeholder = remaining.length > 0 ? 'Seleccionar novedad en tiempo...' : 'Todas las opciones seleccionadas';
      }
    });
    container.appendChild(chip);
  });
  updateNovedadesTiempoValue();
}

function renderNovedadesTiempoForm() {
  const inp = document.getElementById('inp-novedad-tiempo-search');
  if (!inp) return;
  State.novedadesTiempoSeleccionadas = [];
  const wrap = document.getElementById('wrap-novedad-tiempo-otro');
  if (wrap) wrap.style.display = 'none';
  const otroInput = document.getElementById('inp-novedad-tiempo-otro');
  if (otroInput) otroInput.value = '';
  renderNovedadesTiempoSeleccionadas();

  if (!State.novedadesTiempo || !State.novedadesTiempo.length) {
    inp.disabled = true;
    inp.placeholder = 'No hay opciones cargadas.';
    return;
  }

  inp.disabled = false;
  inp.placeholder = 'Selecciona novedades en tiempo...';
}

function updateNovedadesTiempoValue() {
  const inpVal = document.getElementById('inp-novedad-tiempo-value');
  if (inpVal) {
    let list = [...State.novedadesTiempoSeleccionadas];
    if (list.includes('Otro Motivo')) {
      const otroInput = document.getElementById('inp-novedad-tiempo-otro');
      const customVal = otroInput ? otroInput.value.trim() : '';
      if (customVal) {
        list = list.map(item => item === 'Otro Motivo' ? `Otro Motivo: ${customVal}` : item);
      }
    }
    inpVal.value = list.join(' | ');
  }
}

// ─────────────────────────────────────────────────────────
//  AUTOCOMPLETE (despacho)
// ─────────────────────────────────────────────────────────

function initAutocomplete() {
  const input = document.getElementById('inp-cliente');
  const list = document.getElementById('autocomplete-list');
  const hidId = document.getElementById('inp-cliente-id');
  const rifEl = document.getElementById('inp-rif');

  if (!input || input.dataset.initialized) return;
  input.dataset.initialized = 'true';

  let selectedIdx = -1;

  function renderList(q) {
    q = q.toLowerCase().trim();
    list.innerHTML = ''; selectedIdx = -1;
    if (!q || q.length < 1) { list.classList.remove('open'); return; }

    const safeClientes = State.clientes || [];
    const matches = safeClientes.filter(c =>
      (c.nombre || '').toLowerCase().includes(q) ||
      (c.rif || '').toLowerCase().includes(q)
    ).slice(0, 15);

    if (!matches.length) {
      list.innerHTML = '<div class="autocomplete-empty">Sin resultados</div>';
      list.classList.add('open'); return;
    }
    const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    matches.forEach((c, i) => {
      const item = document.createElement('div');
      item.className = 'autocomplete-item';
      item.dataset.idx = i;
      const subtext = c.rif ? ` <small class="text-muted">(${c.rif})</small>` : '';
      item.innerHTML = c.nombre.replace(re, '<mark>$1</mark>') + subtext;
      item.addEventListener('mousedown', () => select(c));
      list.appendChild(item);
    });
    list.classList.add('open');
    list._matches = matches;
  }

  function select(c) {
    input.value = c.nombre;
    hidId.value = c.id;
    rifEl.value = c.rif || '';
    list.classList.remove('open');
    checkAndLoadSucursales(c.id);
  }

  input.addEventListener('input', () => { hidId.value = rifEl.value = ''; renderList(input.value); });
  document.addEventListener('click', e => { if (!input.contains(e.target) && !list.contains(e.target)) list.classList.remove('open'); });
  input.addEventListener('keydown', e => {
    const items = list.querySelectorAll('.autocomplete-item');
    if (!items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, items.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); }
    else if (e.key === 'Enter' && selectedIdx >= 0) { e.preventDefault(); select(list._matches[selectedIdx]); return; }
    else if (e.key === 'Escape') { list.classList.remove('open'); return; }
    items.forEach((el, i) => el.classList.toggle('selected', i === selectedIdx));
    if (selectedIdx >= 0) items[selectedIdx].scrollIntoView({ block: 'nearest' });
  });
}

// ─────────────────────────────────────────────────────────
//  FACTURAS PREDICTIVAS
// ─────────────────────────────────────────────────────────

async function checkAndLoadSucursales(clienteId) {
  const wrap = document.getElementById('wrap-sucursal');
  const select = document.getElementById('sel-sucursal');
  if (!wrap || !select) return;

  wrap.style.display = 'none';
  select.innerHTML = '<option value="">-- Seleccionar sucursal --</option>';

  const inpFactura = document.getElementById('inp-factura-search');
  if (inpFactura) {
    inpFactura.disabled = true;
    inpFactura.placeholder = 'Comprobando sucursales...';
  }

  if (!clienteId) return;

  try {
    const res = await apiGet({ action: 'getSucursales', clienteId });
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      wrap.style.display = 'block';

      res.data.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.codcli;
        opt.textContent = s.nomcliente;
        select.appendChild(opt);
      });
      if (inpFactura) {
        inpFactura.placeholder = 'Selecciona una sucursal primero...';
      }
    } else {
      loadFacturasPendientes(clienteId, null);
    }
  } catch (e) {
    console.warn('Error cargando sucursales:', e);
    loadFacturasPendientes(clienteId, null);
  }
}

async function loadFacturasPendientes(clienteId, sucursalId) {
  const inp = document.getElementById('inp-factura-search');
  if (!inp) return;

  State.facturasSeleccionadas = [];
  State.facturasPendientes = [];
  renderFacturasSeleccionadas();

  if (!clienteId && !sucursalId) {
    inp.disabled = true;
    inp.placeholder = 'Selecciona un cliente primero...';
    return;
  }

  const cacheKey = sucursalId 
    ? `${CONFIG.FACTURAS_CACHE_KEY}_sucursal_${sucursalId}`
    : `${CONFIG.FACTURAS_CACHE_KEY}_${clienteId}`;
  const cached = localStorage.getItem(cacheKey);
  let hasValidCache = false;

  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      const age = Date.now() - (parsed.timestamp || 0);

      if (!navigator.onLine || age < 86400000) {
        State.facturasPendientes = parsed.data || [];
        hasValidCache = true;
        console.log(`📦 Facturas cargadas desde caché (${Math.round(age / 3600000)} horas):`, State.facturasPendientes.length);

        inp.disabled = false;
        if (State.facturasPendientes.length > 0) {
          const statusTxt = !navigator.onLine ? 'MODO OFFLINE' : 'Actualizando...';
          inp.placeholder = `${State.facturasPendientes.length} facturas · ${statusTxt}`;
        } else {
          inp.placeholder = 'Sin facturas en caché';
        }
      }
    } catch (e) { console.error('Error parseando caché facturas:', e); }
  }

  if (!navigator.onLine || State.isOffline) {
    if (hasValidCache) {
      console.log('🧊 Usando caché (App en modo Offline)');
    } else {
      inp.disabled = true;
      inp.placeholder = 'Sin conexión y sin datos en caché';
    }
    return;
  }

  inp.disabled = true;
  inp.placeholder = hasValidCache ? 'Actualizando facturas...' : 'Cargando facturas...';
  inp.value = '';

  try {
    const fetchParams = { action: 'getFacturasPendientes' };
    if (sucursalId) fetchParams.sucursalId = sucursalId;
    else if (clienteId) fetchParams.clienteId = clienteId;
    const res = await apiGet(fetchParams);
    if (res.ok) {
      State.facturasPendientes = res.data || [];
      localStorage.setItem(cacheKey, JSON.stringify({ data: State.facturasPendientes, timestamp: Date.now() }));

      inp.disabled = false;
      inp.placeholder = State.facturasPendientes.length > 0
        ? `${State.facturasPendientes.length} facturas disponibles`
        : 'Sin facturas pendientes';
    } else {
      inp.disabled = false;
      inp.placeholder = hasValidCache ? `${State.facturasPendientes.length} facturas (Caché)` : 'Error al cargar';
      showToast(res.mensaje || 'Error al obtener facturas', 'error');
    }
  } catch (e) {
    inp.disabled = false;
    if (hasValidCache) {
      inp.placeholder = `${State.facturasPendientes.length} facturas (Modo Offline)`;
    } else {
      inp.placeholder = 'Servidor inalcanzable';
    }
    console.warn('Fallo al actualizar facturas:', e.message);
  }
}

function initFacturas() {
  const inp = document.getElementById('inp-factura-search');
  const list = document.getElementById('autocomplete-facturas-list');
  if (!inp || inp.dataset.initialized) return;
  inp.dataset.initialized = 'true';

  let selectedIdx = -1;

  function showFacturasList(q) {
    q = (q || '').toLowerCase().trim();
    list.innerHTML = ''; selectedIdx = -1;

    const safePendientes = State.facturasPendientes || [];
    const matches = safePendientes.filter(f =>
      (!q || f.toLowerCase().includes(q)) && !State.facturasSeleccionadas.includes(f)
    ).slice(0, 20);

    if (!matches.length) {
      list.innerHTML = '<div class="autocomplete-empty">Sin facturas disponibles</div>';
      list.classList.add('open'); return;
    }

    matches.forEach((f, i) => {
      const item = document.createElement('div');
      item.className = 'autocomplete-item';
      item.dataset.idx = i;
      if (q) {
        const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        item.innerHTML = f.replace(re, '<mark>$1</mark>');
      } else {
        item.textContent = f;
      }
      item.addEventListener('mousedown', (e) => { e.preventDefault(); selectFactura(f); });
      list.appendChild(item);
    });
    list.classList.add('open');
    list._matches = matches;
  }

  function selectFactura(f) {
    if (!State.facturasSeleccionadas.includes(f)) {
      State.facturasSeleccionadas.push(f);
      renderFacturasSeleccionadas();
    }
    inp.value = '';
    list.classList.remove('open');
    // Actualizar placeholder
    const remaining = (State.facturasPendientes || []).filter(x => !State.facturasSeleccionadas.includes(x));
    inp.placeholder = remaining.length > 0
      ? `${remaining.length} factura(s) restante(s) – Haz clic aquí`
      : 'Todas las facturas seleccionadas';
    inp.focus();
  }

  // Mostrar TODAS las facturas al hacer clic/focus en el campo
  inp.addEventListener('focus', () => {
    if (!inp.disabled && (State.facturasPendientes || []).length > 0) {
      showFacturasList(inp.value);
    }
  });

  inp.addEventListener('click', () => {
    if (!inp.disabled && (State.facturasPendientes || []).length > 0) {
      showFacturasList(inp.value);
    }
  });

  inp.addEventListener('input', () => showFacturasList(inp.value));

  document.addEventListener('click', e => {
    if (!inp.contains(e.target) && !list.contains(e.target)) list.classList.remove('open');
  });

  inp.addEventListener('keydown', e => {
    const items = list.querySelectorAll('.autocomplete-item');
    if (!items.length) {
      if (e.key === 'Enter') {
        e.preventDefault();
        const exact = (State.facturasPendientes || []).find(x => x.toLowerCase() === inp.value.trim().toLowerCase());
        if (exact) selectFactura(exact);
        else if (inp.value.trim()) showToast('Esta factura no está disponible para este cliente.', 'error');
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); selectedIdx = Math.min(selectedIdx + 1, items.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selectedIdx = Math.max(selectedIdx - 1, 0); }
    else if (e.key === 'Enter' && selectedIdx >= 0) { e.preventDefault(); selectFactura(list._matches[selectedIdx]); return; }
    else if (e.key === 'Escape') { list.classList.remove('open'); return; }
    items.forEach((el, i) => el.classList.toggle('selected', i === selectedIdx));
    if (selectedIdx >= 0) items[selectedIdx].scrollIntoView({ block: 'nearest' });
  });
}

function renderFacturasSeleccionadas() {
  const container = document.getElementById('facturas-seleccionadas');
  if (!container) return;
  container.innerHTML = '';
  State.facturasSeleccionadas.forEach(f => {
    const chip = document.createElement('div');
    chip.className = 'factura-chip';
    chip.innerHTML = `<span>${f}</span> <button type="button" aria-label="Remover">&times;</button>`;
    chip.querySelector('button').addEventListener('click', () => {
      State.facturasSeleccionadas = State.facturasSeleccionadas.filter(x => x !== f);
      renderFacturasSeleccionadas();
    });
    container.appendChild(chip);
  });
}

function getFacturas() {
  return State.facturasSeleccionadas;
}

// ─────────────────────────────────────────────────────────
//  GEOLOCALIZACIÓN
// ─────────────────────────────────────────────────────────

function initGeo() {
  const statusEl = document.getElementById('geo-status');
  const textEl = document.getElementById('geo-text');
  if (!statusEl || !textEl) return;

  if (!navigator.geolocation) {
    statusEl.className = 'geo-status fail mb-3';
    textEl.textContent = 'Geolocalización no disponible.';
    return;
  }

  // Si ya hay un watch activo, lo limpiamos para reiniciar
  if (State.geoWatchId) navigator.geolocation.clearWatch(State.geoWatchId);

  textEl.textContent = 'Buscando señal GPS...';
  statusEl.className = 'geo-status mb-3'; // Reset color

  State.geoWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      State.currentGeo = {
        lat: pos.coords.latitude.toFixed(6),
        lng: pos.coords.longitude.toFixed(6),
        acc: Math.round(pos.coords.accuracy)
      };
      const latInp = document.getElementById('inp-lat');
      const lngInp = document.getElementById('inp-lng');
      if (latInp) latInp.value = State.currentGeo.lat;
      if (lngInp) lngInp.value = State.currentGeo.lng;

      statusEl.className = 'geo-status ok mb-3';
      textEl.innerHTML = `<i class="bi bi-geo-alt-fill me-1"></i>GPS OK · ${State.currentGeo.lat}, ${State.currentGeo.lng} (±${State.currentGeo.acc}m)`;
    },
    (err) => {
      State.currentGeo = null;
      statusEl.className = 'geo-status fail mb-3';
      const msg = ({
        1: 'Permiso de ubicación denegado. Por favor, actívalo en los ajustes del teléfono.',
        2: 'Señal de GPS débil o desactivada.',
        3: 'Tiempo de espera agotado buscando GPS.'
      })[err.code] || 'Error de GPS.';

      textEl.innerHTML = `<i class="bi bi-exclamation-triangle-fill me-1"></i>${msg} <button onclick="initGeo()" class="btn btn-sm btn-outline-danger ms-2" style="font-size:0.65rem; padding:1px 5px;">REINTENTAR</button>`;
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

// ─────────────────────────────────────────────────────────
//  FORMULARIO DE DESPACHO
// ─────────────────────────────────────────────────────────

function initDespachoForm() {
  const btn = document.getElementById('btn-submit');
  if (btn && !btn.dataset.listener) {
    btn.dataset.listener = 'true';
    btn.addEventListener('click', handleSubmitDespacho);
  }
  const selSucursal = document.getElementById('sel-sucursal');
  if (selSucursal && !selSucursal.dataset.listener) {
    selSucursal.dataset.listener = 'true';
    selSucursal.addEventListener('change', () => {
      const clienteId = document.getElementById('inp-cliente-id').value;
      const sucursalId = selSucursal.value;
      if (sucursalId) {
        loadFacturasPendientes(clienteId, sucursalId);
      } else {
        const inp = document.getElementById('inp-factura-search');
        if (inp) {
          inp.disabled = true;
          inp.placeholder = 'Selecciona una sucursal primero...';
        }
        State.facturasSeleccionadas = [];
        State.facturasPendientes = [];
        renderFacturasSeleccionadas();
      }
    });
  }
}

async function handleSubmitDespacho() {
  const cliente = document.getElementById('inp-cliente').value.trim();
  const clienteId = document.getElementById('inp-cliente-id').value;
  const obs = document.getElementById('inp-obs').value.trim();
  const facturas = getFacturas();

  if (!cliente) { showToast('Selecciona un cliente de la lista.', 'error'); return; }

  const selSuc = document.getElementById('sel-sucursal');
  const wrapSuc = document.getElementById('wrap-sucursal');
  let sucursalNombre = '';
  if (wrapSuc && wrapSuc.style.display !== 'none') {
    if (selSuc && !selSuc.value) {
      showToast('Selecciona una sucursal para este cliente.', 'error');
      return;
    }
    if (selSuc) {
      sucursalNombre = selSuc.options[selSuc.selectedIndex].text;
    }
  }

  if (!facturas.length) { showToast('Ingresa al menos un número de factura.', 'error'); return; }
  if (!obs) { showToast('Selecciona la novedad de la entrega.', 'error'); return; }

  const novedadTiempo = document.getElementById('inp-novedad-tiempo-value').value.trim();
  // Validación opcional: si seleccionó Otro Motivo pero no escribió nada, advertir
  if (State.novedadesTiempoSeleccionadas.includes('Otro Motivo')) {
    const otroInput = document.getElementById('inp-novedad-tiempo-otro');
    if (!otroInput || !otroInput.value.trim()) {
      showToast('Por favor escribe el motivo específico para "Otro Motivo".', 'error');
      return;
    }
  }

  // VALIDACIÓN OBLIGATORIA DE GPS
  if (!State.currentGeo) {
    showToast('<b>Error de Ubicación:</b> No se ha obtenido la posición GPS. Asegúrate de tener activada la ubicación en tu teléfono y dar permisos a la App.', 'error', 5000);
    initGeo(); // Intentar reiniciar el GPS
    return;
  }

  if (!State.session) {
    showToast('Error de sesión. Por favor, reinicia la aplicación.', 'error');
    return;
  }

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const fecha = `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;

  const payload = {
    action: 'saveDespacho',
    data: {
      fecha,
      transportistaCedula: State.session.cedula,
      transportistaNombre: State.session.nombre,
      clienteId,
      clienteNombre: cliente,
      sucursal: sucursalNombre,
      rif: document.getElementById('inp-rif').value,
      facturas: facturas.join(' | '),
      novedades: obs,
      novedadTiempo: novedadTiempo,
      lat: State.currentGeo?.lat || '',
      lng: State.currentGeo?.lng || '',
    },
  };

  const btn = document.getElementById('btn-submit');
  const originalHTML = btn.innerHTML;
  setBtnLoading(btn, true);

  try {
    const res = await apiPost(payload);
    if (res.ok) {
      showToast('<i class="bi bi-check-circle-fill me-1"></i>Despacho registrado exitosamente.', 'success', 4000);
      resetDespachoForm();
    } else throw new Error(res.mensaje || 'Error del servidor');
  } catch (err) {
    if (err.message === 'offline') {
      enqueueOffline(payload);
      showToast('<b>Modo Offline:</b> Despacho guardado localmente. Se enviará automáticamente al recuperar conexión.', 'info', 6000);
      resetDespachoForm();
    } else {
      showToast(`Error: ${err.message}`, 'error', 5000);
    }
  } finally {
    setBtnLoading(btn, false, originalHTML);
  }
}

function resetDespachoForm() {
  ['inp-cliente', 'inp-obs', 'inp-cliente-id', 'inp-rif', 'inp-factura-search', 'inp-novedad-search', 'inp-novedad-tiempo-search', 'inp-novedad-tiempo-value', 'inp-novedad-tiempo-otro'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });

  const wrapSuc = document.getElementById('wrap-sucursal');
  if (wrapSuc) wrapSuc.style.display = 'none';
  const selSuc = document.getElementById('sel-sucursal');
  if (selSuc) {
    selSuc.innerHTML = '<option value="">-- Seleccionar sucursal --</option>';
    selSuc.value = '';
  }

  // Limpiar novedades seleccionadas
  State.novedadesSeleccionadas = [];
  renderNovedadesSeleccionadas();
  const novInp = document.getElementById('inp-novedad-search');
  if (novInp) {
    novInp.placeholder = 'Selecciona una novedad...';
  }

  // Limpiar novedades tiempo seleccionadas
  State.novedadesTiempoSeleccionadas = [];
  const wrap = document.getElementById('wrap-novedad-tiempo-otro');
  if (wrap) wrap.style.display = 'none';
  const otroInput = document.getElementById('inp-novedad-tiempo-otro');
  if (otroInput) otroInput.value = '';
  renderNovedadesTiempoSeleccionadas();
  const novTiempoInp = document.getElementById('inp-novedad-tiempo-search');
  if (novTiempoInp) {
    novTiempoInp.placeholder = 'Selecciona novedades en tiempo...';
  }

  State.facturasSeleccionadas = [];
  State.facturasPendientes = [];
  renderFacturasSeleccionadas();
  const searchInp = document.getElementById('inp-factura-search');
  if (searchInp) {
    searchInp.disabled = true;
    searchInp.placeholder = 'Selecciona un cliente primero...';
  }
}

// ─────────────────────────────────────────────────────────
//  COLA OFFLINE
// ─────────────────────────────────────────────────────────

function enqueueOffline(payload) {
  try {
    const raw = localStorage.getItem(CONFIG.QUEUE_KEY);
    let queue = [];
    if (raw) {
      try { queue = JSON.parse(raw); } catch (e) { queue = []; }
    }
    if (!Array.isArray(queue)) queue = [];

    queue.push({ payload, enqueuedAt: new Date().toISOString() });
    localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify(queue));
    console.log('Despacho encolado offline:', payload);
  } catch (err) {
    console.error('Error al encolar:', err);
    showToast('Error crítico: No se pudo guardar localmente.', 'error');
  }
}

async function flushOfflineQueue(isManual = false) {
  if (State._isSyncing) return;
  const raw = localStorage.getItem(CONFIG.QUEUE_KEY);
  if (!raw) return;

  let queue = [];
  try { queue = JSON.parse(raw); } catch (e) { return; }
  if (!queue || !queue.length) return;

  // Si físicamente no hay red, no lo intentamos.
  if (!navigator.onLine) return;

  State._isSyncing = true;
  if (isManual) showToast(`Sincronizando ${queue.length} despacho(s)...`, 'info', 2000);

  const failed = [];
  let successCount = 0;

  // Copia de la cola para procesar
  const processQueue = [...queue];

  for (const item of processQueue) {
    try {
      // Usamos un timeout más corto para el flush automático
      const res = await apiPost(item.payload, 15000);
      if (res && res.ok) {
        successCount++;
        // Al tener un éxito real, confirmamos que estamos ONLINE de verdad
        setOnlineUI(true);
      } else {
        failed.push(item);
      }
    } catch (err) {
      failed.push(item);
      // Si un envío falla por red/timeout, detenemos el resto para no saturar
      if (err.message === 'offline') break;
    }
  }

  // Actualizar cola con lo que quedó pendiente (fallidos + no procesados)
  const remainingCount = processQueue.length - successCount;
  const remaining = queue.slice(successCount); // Simplificación: asume orden

  // Re-validar contra fallidos específicos por si hubo saltos
  if (failed.length > 0) {
    localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify([...failed, ...queue.slice(processQueue.length)]));
  } else {
    localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify(queue.slice(successCount)));
  }

  State._isSyncing = false;

  if (successCount > 0) {
    showToast(`${successCount} despacho(s) sincronizado(s) exitosamente.`, 'success');
  }

  // Si aún hay pendientes y seguimos online, reintentar pronto (backoff ligero)
  const currentQueue = JSON.parse(localStorage.getItem(CONFIG.QUEUE_KEY) || '[]');
  if (currentQueue.length > 0 && navigator.onLine) {
    const delay = failed.length > 0 ? 30000 : 60000;
    setTimeout(() => flushOfflineQueue(), delay);
  }
}

// ─────────────────────────────────────────────────────────
//  REGISTROS
// ─────────────────────────────────────────────────────────

async function loadRegistros() {
  const tbody = document.getElementById('registros-body');
  tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:2rem;color:#8fa8d0;">Cargando...</td></tr>';
  try {
    const res = await apiGet({ action: 'getRegistros', cedula: State.session.cedula, rol: State.session.rol }, 20000);
    if (!res.ok || !Array.isArray(res.data)) throw new Error(res.mensaje || 'Error en formato de datos');
    State.registrosData = res.data;
    renderRegistros();
    initRegistrosFilters();
  } catch (err) {
    console.error('Error registros:', err);
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:2rem;color:#e84545;">Error: ${err.message || 'No se pudo cargar la data'}.</td></tr>`;
  }
}

function getFilteredRegistros() {
  const data = State.registrosData || [];
  const fCliente = (document.getElementById('filter-reg-cliente')?.value || '').toLowerCase().trim();
  const fFactura = (document.getElementById('filter-reg-factura')?.value || '').toLowerCase().trim();
  const fFechaInicio = (document.getElementById('filter-reg-fecha-inicio')?.value || '').trim();
  const fFechaFin = (document.getElementById('filter-reg-fecha-fin')?.value || '').trim();

  return data.filter(r => {
    if (fCliente && !(r.clienteNombre || '').toLowerCase().includes(fCliente) && !(r.clienteId || '').toLowerCase().includes(fCliente)) return false;
    if (fFactura && !(r.facturas || '').toLowerCase().includes(fFactura)) return false;
    if (fFechaInicio || fFechaFin) {
      const fechaReg = (r.fecha || '').substring(0, 10);
      if (fFechaInicio && fechaReg < fFechaInicio) return false;
      if (fFechaFin && fechaReg > fFechaFin) return false;
    }
    return true;
  });
}

function renderRegistros() {
  const tbody = document.getElementById('registros-body');
  const statsEl = document.getElementById('registros-stats');
  const data = State.registrosData || [];
  const filtered = getFilteredRegistros();

  // Stats
  if (statsEl) {
    const fCliente = document.getElementById('filter-reg-cliente')?.value || '';
    const fFactura = document.getElementById('filter-reg-factura')?.value || '';
    const fFechaInicio = document.getElementById('filter-reg-fecha-inicio')?.value || '';
    const fFechaFin = document.getElementById('filter-reg-fecha-fin')?.value || '';
    const activeFilters = [fCliente, fFactura, fFechaInicio, fFechaFin].filter(Boolean).length;
    
    statsEl.textContent = activeFilters > 0
      ? `Mostrando ${filtered.length} de ${data.length} registros`
      : `${data.length} registro(s) en total`;
  }

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:2rem;color:#8fa8d0;">${data.length > 0 ? 'Sin coincidencias con los filtros.' : 'Sin registros.'}</td></tr>`;
    return;
  }

  const formatFecha = (f) => {
    if (!f) return '–';
    try {
      const d = new Date(f);
      if (isNaN(d.getTime())) return f;
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      let hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, '0');
      const seconds = String(d.getSeconds()).padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      const strTime = String(hours).padStart(2, '0') + ':' + minutes + ':' + seconds + ' ' + ampm;
      return `${day}/${month}/${year} ${strTime}`;
    } catch (e) { return f; }
  };

  tbody.innerHTML = filtered.map((r, i) => {
    const mapsCell = (r.lat && r.lng)
      ? `<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener" class="maps-link"><i class="bi bi-geo-alt-fill"></i>${r.lat}, ${r.lng}</a>`
      : '<span style="color:#c0d0e8;">–</span>';
    return `<tr>
      <td>${i + 1}</td>
      <td>${formatFecha(r.fecha)}</td>
      <td>${r.clienteNombre || '–'}</td>
      <td>${r.sucursal || '–'}</td>
      <td>${r.facturas || '–'}</td>
      <td><span class="badge-ok" style="background:#1a6b42; color:#fff; font-size:0.65rem; padding:2px 6px;">${r.status || 'Entregado'}</span></td>
      <td style="max-width:180px;white-space:normal;word-break:break-word;">${r.novedades || '–'}</td>
      <td style="max-width:180px;white-space:normal;word-break:break-word;">${r.novedadTiempo || '–'}</td>
      <td>${mapsCell}</td>
      <td>${r.transportistaNombre || r.transportistaCedula || '–'}</td>
    </tr>`;
  }).join('');
}

function exportRegistros(type) {
  const filtered = getFilteredRegistros();
  if (!filtered.length) {
    showToast('No hay datos para exportar.', 'error');
    return;
  }

  const formatFecha = (f) => {
    if (!f) return '–';
    try {
      const d = new Date(f);
      if (isNaN(d.getTime())) return f;
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = d.getFullYear();
      let hours = d.getHours();
      const minutes = String(d.getMinutes()).padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      return `${day}/${month}/${year} ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
    } catch (e) { return f; }
  };

  const exportData = filtered.map((r, i) => ({
    '#': i + 1,
    'Fecha': formatFecha(r.fecha),
    'Cliente': r.clienteNombre || '–',
    'Sucursal': r.sucursal || '–',
    'Facturas': r.facturas || '–',
    'Estatus': r.status || 'Entregado',
    'Novedad Entrega': r.novedades || '–',
    'Novedad Tiempo': r.novedadTiempo || '–',
    'Ubicación': r.lat && r.lng ? `${r.lat}, ${r.lng}` : '–',
    'Transportista': r.transportistaNombre || r.transportistaCedula || '–'
  }));

  const ts = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);

  if (type === 'excel') {
    if (typeof XLSX === 'undefined') { showToast('Librería XLSX cargando. Intenta en un segundo...', 'info'); return; }
    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Despachos");
    XLSX.writeFile(wb, `Despachos_Natulac_${ts}.xlsx`);
  } else if (type === 'pdf') {
    if (typeof jspdf === 'undefined') { showToast('Librería PDF cargando. Intenta en un segundo...', 'info'); return; }
    const doc = new jspdf.jsPDF('landscape');
    doc.setFontSize(16);
    doc.text('Historial de Despachos - Natulac', 14, 15);
    doc.setFontSize(9);
    doc.text(`Generado: ${formatFecha(new Date().toISOString())}`, 14, 21);

    const head = [['#', 'Fecha', 'Cliente', 'Sucursal', 'Facturas', 'Estatus', 'Nov. Entrega', 'Nov. Tiempo', 'Transportista']];
    const body = exportData.map(r => [
      r['#'], r['Fecha'], r['Cliente'], r['Sucursal'], r['Facturas'], r['Estatus'],
      r['Novedad Entrega'], r['Novedad Tiempo'], r['Transportista']
    ]);

    doc.autoTable({
      startY: 25,
      head: head,
      body: body,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.5 },
      headStyles: { fillColor: [26, 31, 113] }
    });
    doc.save(`Despachos_Natulac_${ts}.pdf`);
  }
}

function initRegistrosFilters() {
  ['filter-reg-cliente', 'filter-reg-factura', 'filter-reg-fecha-inicio', 'filter-reg-fecha-fin'].forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.dataset.listener) {
      el.dataset.listener = 'true';
      el.addEventListener('input', () => renderRegistros());
    }
  });
  const btnClear = document.getElementById('btn-clear-filters');
  if (btnClear && !btnClear.dataset.listener) {
    btnClear.dataset.listener = 'true';
    btnClear.addEventListener('click', () => {
      ['filter-reg-cliente', 'filter-reg-factura', 'filter-reg-fecha-inicio', 'filter-reg-fecha-fin'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      renderRegistros();
    });
  }

  const btnExportExcel = document.getElementById('btn-export-excel');
  if (btnExportExcel && !btnExportExcel.dataset.listener) {
    btnExportExcel.dataset.listener = 'true';
    btnExportExcel.addEventListener('click', () => exportRegistros('excel'));
  }

  const btnExportPdf = document.getElementById('btn-export-pdf');
  if (btnExportPdf && !btnExportPdf.dataset.listener) {
    btnExportPdf.dataset.listener = 'true';
    btnExportPdf.addEventListener('click', () => exportRegistros('pdf'));
  }
}

// ─────────────────────────────────────────────────────────
//  CLIENTES ADMIN — listar, agregar, eliminar
// ─────────────────────────────────────────────────────────

function renderClientesTable(data) {
  const safeData = data || [];
  const tbody = document.getElementById('clientes-body');
  const filter = (document.getElementById('filter-clientes')?.value || '').toLowerCase().trim();
  const list = filter ? safeData.filter(c => (c.nombre || '').toLowerCase().includes(filter) || (c.rif || '').toLowerCase().includes(filter)) : safeData;

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:2rem;color:#8fa8d0;">${filter ? 'Sin coincidencias.' : 'Sin clientes registrados.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map((c, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><strong>${c.rif || '–'}</strong></td>
      <td>${c.nombre || '–'}</td>
    </tr>`).join('');

  // Stat rápida
  document.getElementById('clientes-stats').innerHTML = `
    <div class="stat-card"><div class="val">${safeData.length}</div><div class="lbl">Clientes</div></div>`;
}

async function loadClientesAdmin(forceSync = false) {
  const btn = document.getElementById('btn-sync-clientes');
  if (btn && forceSync) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Sincronizando...';
  }

  await loadClientes(forceSync);
  renderClientesTable(State.clientes);

  if (btn && forceSync) {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i>Sincronizar';
    showToast('Datos sincronizados para uso offline.', 'success');
  }
}



// ─────────────────────────────────────────────────────────
//  USUARIOS ADMIN — listar, agregar, eliminar
// ─────────────────────────────────────────────────────────

async function loadUsuariosAdmin() {
  const tbody = document.getElementById('usuarios-body');
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:#8fa8d0;">Cargando...</td></tr>';
  try {
    const res = await apiGet({ action: 'getUsuarios' });
    if (!res.ok || !res.data?.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:#8fa8d0;">Sin usuarios.</td></tr>'; return;
    }
    tbody.innerHTML = res.data.map((u, i) => `
      <tr>
        <td>${i + 1}</td>
        <td><strong>${u.nombre}</strong></td>
        <td>${u.cedula}</td>
        <td><span class="badge-ok ${u.rol === 'Admin' ? 'badge-admin' : ''}">${u.rol}</span></td>
        <td>
          ${u.cedula !== State.session.cedula
        ? `<button class="btn-danger-sm" onclick="handleDeleteUsuario('${u.cedula}', this)"><i class="bi bi-trash"></i></button>`
        : '<span style="font-size:.75rem;color:#aaa;">Tu cuenta</span>'
      }
        </td>
      </tr>`).join('');
  } catch {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:#e84545;">Error al cargar.</td></tr>';
  }
}

async function handleSaveUsuario() {
  const nombre = document.getElementById('new-usr-nombre').value.trim();
  const cedula = document.getElementById('new-usr-cedula').value.trim();
  const clave = document.getElementById('new-usr-clave').value.trim();
  const rol = document.getElementById('new-usr-rol').value;

  if (!nombre || !cedula || !clave) { showToast('Nombre, cédula y clave son requeridos.', 'error'); return; }

  const btn = document.getElementById('btn-save-usuario');
  setBtnLoading(btn, true);

  try {
    const res = await apiPost({ action: 'saveUsuario', data: { nombre, cedula, clave, rol } });
    if (res.ok) {
      showToast(`<i class="bi bi-check-circle-fill me-1"></i>Usuario "${nombre}" agregado.`, 'success');
      ['new-usr-nombre', 'new-usr-cedula', 'new-usr-clave'].forEach(id => document.getElementById(id).value = '');
      document.getElementById('new-usr-rol').selectedIndex = 0;
      await loadUsuariosAdmin();
    } else {
      showToast(res.mensaje || 'No se pudo guardar el usuario.', 'error');
    }
  } catch {
    showToast('Error de conexión al guardar usuario.', 'error');
  } finally {
    setBtnLoading(btn, false, '<i class="bi bi-person-check-fill me-1"></i>Guardar Usuario');
  }
}

async function handleDeleteUsuario(cedula, btnEl) {
  if (!confirm(`¿Eliminar usuario con cédula ${cedula}?`)) return;
  btnEl.disabled = true; btnEl.innerHTML = '...';
  try {
    const res = await apiPost({ action: 'deleteUsuario', data: { cedula } });
    if (res.ok) {
      showToast('Usuario eliminado.', 'success');
      await loadUsuariosAdmin();
    } else {
      showToast(res.mensaje || 'No se pudo eliminar.', 'error');
      btnEl.disabled = false; btnEl.innerHTML = '<i class="bi bi-trash"></i>';
    }
  } catch {
    showToast('Error de conexión.', 'error');
    btnEl.disabled = false; btnEl.innerHTML = '<i class="bi bi-trash"></i>';
  }
}

// ─────────────────────────────────────────────────────────
//  INIT APP
// ─────────────────────────────────────────────────────────

async function initApp() {
  showScreen('screen-app');
  applyRoleUI(State.session);

  let lastTab = localStorage.getItem('activeTab') || 'despacho';
  const isAdmin = State.session?.rol?.toLowerCase() === 'admin';
  if (!isAdmin && ['clientes', 'usuarios'].includes(lastTab)) {
    lastTab = 'despacho';
  }
  showTab(lastTab);
  if (lastTab === 'registros') loadRegistros();
  if (lastTab === 'clientes') loadClientesAdmin();
  if (lastTab === 'usuarios') loadUsuariosAdmin();

  loadClientes().then(() => initAutocomplete());
  loadNovedades().then(() => { renderNovedadesForm(); initNovedades(); });
  loadNovedadesTiempo().then(() => { renderNovedadesTiempoForm(); initNovedadesTiempo(); });
  initGeo();
  initFacturas();
  initDespachoForm();

  // Mostrar FAB en pestaña Despacho
  const fab = document.getElementById('btn-clear-form');
  if (fab) fab.classList.toggle('hidden-fab', lastTab !== 'despacho');

  // Tabs
  document.querySelectorAll('.nav-tab-btn').forEach(btn => {
    if (btn.dataset.listener) return;
    btn.dataset.listener = 'true';
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      showTab(tab);
      // Mostrar FAB solo en Despacho
      if (fab) fab.classList.toggle('hidden-fab', tab !== 'despacho');
      if (tab === 'registros') loadRegistros();
      if (tab === 'clientes') loadClientesAdmin();
      if (tab === 'usuarios') loadUsuariosAdmin();
    });
  });

  // Botón limpiar formulario
  const btnClear = document.getElementById('btn-clear-form');
  if (btnClear && !btnClear.dataset.listener) {
    btnClear.dataset.listener = 'true';
    btnClear.addEventListener('click', () => {
      resetDespachoForm();
      showToast('<i class="bi bi-eraser-fill me-1"></i>Formulario limpiado.', 'info', 2000);
    });
  }

  // Sync clientes
  const btnSync = document.getElementById('btn-sync');
  if (btnSync && !btnSync.dataset.listener) {
    btnSync.dataset.listener = 'true';
    btnSync.addEventListener('click', async () => {
      btnSync.disabled = true;
      btnSync.innerHTML = '<span class="spinner-ring" style="width:14px;height:14px;border-width:2px;display:inline-block;vertical-align:middle;margin-right:.3rem;"></span>Sincronizando…';
      await loadClientesAdmin(true);
      btnSync.disabled = false;
      btnSync.innerHTML = '<i class="bi bi-arrow-repeat me-1"></i>Sincronizar';
      showToast(`Lista actualizada (${State.clientes.length} clientes).`, 'success');
    });
  }

  // Filtro de clientes
  const filterCli = document.getElementById('filter-clientes');
  if (filterCli && !filterCli.dataset.listener) {
    filterCli.dataset.listener = 'true';
    filterCli.addEventListener('input', () => {
      renderClientesTable(State.clientes);
    });
  }


  // Guardar usuario
  const btnSaveUsr = document.getElementById('btn-save-usuario');
  if (btnSaveUsr && !btnSaveUsr.dataset.listener) {
    btnSaveUsr.dataset.listener = 'true';
    btnSaveUsr.addEventListener('click', handleSaveUsuario);
  }

  // Logout
  const btnLogout = document.getElementById('btn-logout');
  if (btnLogout && !btnLogout.dataset.listener) {
    btnLogout.addEventListener('click', () => {
      if (!confirm('¿Cerrar sesión?')) return;
      clearSession();
      if (State.geoWatchId) navigator.geolocation.clearWatch(State.geoWatchId);
      State.session = null; State.clientes = [];
      showScreen('screen-login');
      document.getElementById('inp-cedula').value = '';
      document.getElementById('inp-clave').value = '';
    });
    btnLogout.dataset.listener = 'true';
  }

  flushOfflineQueue();
}

// ─────────────────────────────────────────────────────────
//  ONLINE / OFFLINE
// ─────────────────────────────────────────────────────────

function updateOnlineStatus(isStartup = false, isManual = false) {
  const wasOffline = State.isOffline;

  if (!navigator.onLine) {
    if (!State.isOffline) {
      console.log('📡 Hardware Offline');
      setOnlineUI(false);
    }
    return;
  }

  // Solo validamos si estamos offline, si es el arranque o si el usuario lo pide manualmente
  if (wasOffline || isStartup || isManual) {
    if (State._reconnecting && !isStartup && !isManual) return;
    State._reconnecting = true;

    if (isManual) showToast('Verificando conexión...', 'info', 1000);

    const delay = isStartup ? 100 : (isManual ? 0 : 2000);

    setTimeout(() => {
      if (!navigator.onLine) { State._reconnecting = false; return; }

      fetch(`${CONFIG.GAS_URL}/test-db`, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: AbortSignal.timeout(6000)
      })
        .then(res => res.json())
        .then(data => {
          if (data && data.status) {
            if (wasOffline) {
              setOnlineUI(true);
              showToast('Conexión restablecida', 'success', 2000);
            } else {
              setOnlineUI(true); // Solo por si acaso
            }
          } else {
            throw new Error('Respuesta inválida');
          }
        })
        .catch(err => {
          console.warn('❌ Fallo de ping:', err.message);
          setOnlineUI(false);
          if (isManual) showToast('Servidor no responde', 'error', 2000);
        })
        .finally(() => {
          State._reconnecting = false;
        });
    }, delay);
  }
}

function setOnlineUI(isOnline) {
  const banner = document.getElementById('offline-banner');
  const dot = document.getElementById('header-conn-status');
  if (!banner || !dot) return;

  const targetOffline = !(isOnline && navigator.onLine);

  // Si el estado no ha cambiado, no hacemos nada
  if (State.isOffline === targetOffline) return;

  const now = Date.now();
  const timeSinceLastChange = now - State.lastStateChange;

  State.isOffline = targetOffline;
  State.lastStateChange = now;
  console.log(`[Status Change] Offline: ${State.isOffline} (after ${timeSinceLastChange}ms)`);

  if (State.isOffline) {
    // --- MODO OFFLINE ---
    dot.innerHTML = '<span style="color:#ff4444; font-size:1.3rem; cursor:pointer; animation: pulse 2s infinite;" title="Sin conexión"><i class="bi bi-wifi-off"></i></span>';
    dot.onclick = () => showToast('Sin conexión al servidor.', 'info');

    banner.classList.add('was-offline', 'show');
    banner.style.background = '#dc3545';
    const serverIP = CONFIG.GAS_URL.replace('http://', '');
    banner.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; width:100%; gap:4px; padding:4px 0">
        <div style="display:flex; align-items:center; gap:10px;">
          <span style="font-weight:700;"><i class="bi bi-wifi-off me-1"></i>MODO OFFLINE</span>
          <button onclick="updateOnlineStatus(false, true)" style="background:#fff; color:#dc3545; border:none; border-radius:4px; padding:3px 12px; font-size:0.75rem; font-weight:800; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.2);">RECONECTAR</button>
        </div>
        <small style="font-size:0.65rem; opacity:0.8;">Buscando servidor en: ${serverIP}</small>
      </div>`;

    // EVITAR REPETICIÓN: Solo mostrar el toast si llevábamos un tiempo estable y han pasado 60s
    if (timeSinceLastChange > 15000 && (now - State.lastOfflineToast > 60000)) {
      showToast('Se ha perdido la conexión. Entrando en modo offline.', 'error', 4000);
      State.lastOfflineToast = now;
    }
  } else {
    // --- MODO ONLINE ---
    State.consecutiveFailures = 0; // Reset por si acaso
    dot.innerHTML = '<span style="color:#42ff9b; font-size:1.3rem; cursor:pointer;" title="En línea"><i class="bi bi-wifi"></i></span>';
    dot.onclick = () => {
      showToast('Conexión estable.', 'info', 1000);
      flushOfflineQueue(true);
    };

    if (banner.classList.contains('was-offline')) {
      banner.style.background = '#1a6b42';
      banner.innerHTML = '<i class="bi bi-wifi me-2"></i>Conexión restablecida – Sincronizando datos...';
      banner.classList.add('show');

      if (State.session) setTimeout(() => flushOfflineQueue(), 500);

      setTimeout(() => {
        if (!State.isOffline) {
          banner.classList.remove('show');
          setTimeout(() => {
            if (!State.isOffline) banner.classList.remove('was-offline');
          }, 15000);
        }
      }, 4000);
    } else {
      banner.classList.remove('show');
    }
  }
}

// Chequeo de seguridad cada 3 segundos para asegurar que el estado sea correcto
setInterval(updateOnlineStatus, 3000);

// Sync automático cada 30 segundos si hay conexión
setInterval(() => {
  if (navigator.onLine && State.session) flushOfflineQueue();
}, 30000);

window.addEventListener('online', () => {
  console.log('Hardware Online');
  if (State.isOffline && State.session) {
    // Intentamos sincronizar inmediatamente para validar la conexión real
    flushOfflineQueue();
  }
  updateOnlineStatus();
});
window.addEventListener('offline', () => {
  console.log('Internet OFF');
  setOnlineUI(false);
});
// Ejecutar al inicio para establecer estado inicial
document.addEventListener('DOMContentLoaded', () => {
  // Pequeño delay de 500ms para dar tiempo al WebView de Android a reportar navigator.onLine correctamente
  setTimeout(() => {
    updateOnlineStatus(true, false); // Forzar validación inicial (isStartup=true)
  }, 500);
});

// ─────────────────────────────────────────────────────────
//  PWA INSTALL
// ─────────────────────────────────────────────────────────

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); State.deferredInstall = e;
  document.getElementById('install-banner').classList.add('show');
});
document.getElementById('btn-install').addEventListener('click', async () => {
  if (!State.deferredInstall) return;
  State.deferredInstall.prompt();
  const { outcome } = await State.deferredInstall.userChoice;
  if (outcome === 'accepted') showToast('¡App instalada!', 'success');
  State.deferredInstall = null;
  document.getElementById('install-banner').classList.remove('show');
});
document.getElementById('btn-dismiss-install').addEventListener('click', () => {
  document.getElementById('install-banner').classList.remove('show');
});

// ELIMINACIÓN DE SERVICE WORKER (Causaba bugs de caché en Android)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(registrations => {
    for (let registration of registrations) {
      registration.unregister();
    }
  });
}
if ('caches' in window) {
  caches.keys().then(names => {
    for (let name of names) caches.delete(name);
  });
}

// ─────────────────────────────────────────────────────────
//  BOOTSTRAP
// ─────────────────────────────────────────────────────────

function setupLoginListeners() {
  const btn = document.getElementById('btn-login');
  const inp = document.getElementById('inp-clave');
  if (btn) {
    // Eliminamos listeners previos para no duplicar
    btn.replaceWith(btn.cloneNode(true));
    document.getElementById('btn-login').addEventListener('click', handleLogin);
  }
  if (inp) {
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') handleLogin(); });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => setLoader(false), 800);

  // Siempre configuramos los listeners de login al arrancar
  setupLoginListeners();

  const session = loadSession();
  if (session) { State.session = session; initApp(); }
  else { showScreen('screen-login'); }
});
