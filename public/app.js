// FAMILY MONEY - Lógica de Negócio do Cliente v8.5 (PostgreSQL / Local VPS Engine)
function safeCreateIcons() {
  try {
    if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') {
      lucide.createIcons();
    } else if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  } catch (e) {
    console.warn('[ICONS] Advertência ao renderizar ícones:', e);
  }
}

// Proteger preventivamente lucide.createIcons se já estiver presente
try {
  if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') {
    const origCreateIcons = lucide.createIcons;
    lucide.createIcons = function(...args) {
      try {
        return origCreateIcons.apply(this, args);
      } catch (err) {
        console.warn('[ICONS] Falha suprimida em lucide.createIcons:', err);
      }
    };
  }
} catch (e) {}

try {
  const savedTheme = localStorage.getItem('familymoney_theme') || 'apple';
  document.documentElement.setAttribute('data-theme', savedTheme);
} catch (e) {}

try {
  if (localStorage.getItem('fm_gemini_active_model') === 'gemini-3.8-flash' || !localStorage.getItem('fm_gemini_active_model')) {
    localStorage.setItem('fm_gemini_active_model', 'gemini-flash-latest');
  }
} catch (e) {}

let state = {
  supabase: null,
  session: null,
  user: null,
  accounts: [],
  cards: [],
  categories: [],
  tags: [],
  fixedItems: [],
  transactions: [],
  paidCardBills: [],
  categoryGoals: [],
  forecast: [],
  trendChart: null,
  activeTab: 'dashboard',
  selectedMonthIdx: 0,
  users: [],
  backups: [],
  editingEntity: {
    type: null,
    id: null
  },
  expandedCardBills: new Set(),
  // Paginação e controles de lista
  transactionsPage: 1,
  transactionsLimit: 25,
  reportsPage: 1,
  reportsLimit: 25,
  // Dicionários Hash Map O(1) para eliminar O(N*M) lookups
  lookupMaps: {
    accounts: new Map(),
    cards: new Map(),
    categories: new Map(),
    tags: new Map(),
    users: new Map()
  }
};
window.state = state;

// ================= SEGURANÇA E CRIPTOGRAFIA DE SENHAS =================
const FM_CRYPTO_SALT = 'FM_FAMILY_SALT_2026_SECURE';

function jsSha256(ascii) {
  function rightRotate(value, amount) { return (value >>> amount) | (value << (32 - amount)); }
  var mathPow = Math.pow, maxWord = mathPow(2, 32), lengthProperty = 'length', i, j, result = '', words = [];
  var asciiBitLength = ascii[lengthProperty] * 8;
  var hash = [], k = [], primeCounter = 0, isComposite = {};
  for (var candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, .5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1/3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while (ascii[lengthProperty] % 64 - 56) ascii += '\x00';
  for (i = 0; i < ascii[lengthProperty]; i++) {
    j = ascii.charCodeAt(i);
    words[i >> 2] |= j << ((3 - i) % 4) * 8;
  }
  words[words[lengthProperty]] = ((asciiBitLength / maxWord) | 0);
  words[words[lengthProperty]] = (asciiBitLength);
  for (j = 0; j < words[lengthProperty];) {
    var w = words.slice(j, j += 16), oldHash = hash;
    hash = hash.slice(0, 8);
    for (i = 0; i < 64; i++) {
      var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
      var temp1 = hash[7]
        + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
        + ((e & hash[5]) ^ ((~e) & hash[6]))
        + k[i]
        + (w[i] = (i < 16) ? w[i] : (
            w[i - 16]
            + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
            + w[i - 7]
            + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
          ) | 0
        );
      var temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
        + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (i = 0; i < 8; i++) {
    for (j = 3; j + 1; j--) {
      var b = (hash[i] >> (j * 8)) & 255;
      result += ((b < 16) ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

async function hashPassword(password) {
  if (!password) return '';
  if (window.crypto && window.crypto.subtle) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(password + FM_CRYPTO_SALT);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return 'sha256:' + hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      // Fallback to pure JS below
    }
  }
  return 'sha256:' + jsSha256(password + FM_CRYPTO_SALT);
}

async function verifyPassword(plainPassword, storedPassword) {
  if (!storedPassword) return false;
  if (storedPassword.startsWith('sha256:')) {
    const computed = await hashPassword(plainPassword);
    return computed === storedPassword;
  }
  // Suporte de compatibilidade para senhas legadas em texto puro (123)
  return plainPassword === storedPassword;
}

// Atualizar tabelas hash para indexação O(1) em memória
function updateLookupMaps() {
  state.lookupMaps.accounts = new Map((state.accounts || []).map(a => [a.id, a]));
  state.lookupMaps.cards = new Map((state.cards || []).map(c => [c.id, c]));
  state.lookupMaps.categories = new Map((state.categories || []).map(c => [c.id, c]));
  state.lookupMaps.tags = new Map((state.tags || []).map(t => [t.id, t]));
  state.lookupMaps.users = new Map((state.users || []).map(u => [u.id, u]));
}

// ================= SWR CACHE SNAPSHOT & OFFLINE ENGINE =================
const FM_CACHE_KEY = 'fm_cache_snapshot_v1';
const FM_OUTBOX_KEY = 'fm_offline_outbox_v1';

function saveLocalSnapshot() {
  try {
    if (!state.user) return;
    const snapshot = {
      timestamp: Date.now(),
      userEmail: state.user.email,
      accounts: state.accounts || [],
      cards: state.cards || [],
      categories: state.categories || [],
      tags: state.tags || [],
      fixedItems: state.fixedItems || [],
      dismissedRecurrences: state.dismissedRecurrences || [],
      transactions: (state.transactions || []).slice(0, 1000),
      paidCardBills: state.paidCardBills || [],
      categoryGoals: state.categoryGoals || [],
      users: state.users || []
    };
    localStorage.setItem(FM_CACHE_KEY, JSON.stringify(snapshot));
  } catch (e) {
    console.warn('[CACHE] Falha ao persistir snapshot local:', e);
  }
}

function loadLocalSnapshot() {
  try {
    const raw = localStorage.getItem(FM_CACHE_KEY);
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    if (!snapshot || !Array.isArray(snapshot.accounts)) return false;

    // Restaurar no estado imediatamente (0ms)
    state.accounts = snapshot.accounts || [];
    state.cards = snapshot.cards || [];
    state.categories = snapshot.categories || [];
    state.tags = snapshot.tags || [];
    state.fixedItems = snapshot.fixedItems || [];
    state.dismissedRecurrences = snapshot.dismissedRecurrences || [];
    state.transactions = snapshot.transactions || [];
    state.paidCardBills = snapshot.paidCardBills || [];
    state.categoryGoals = snapshot.categoryGoals || [];
    if (Array.isArray(snapshot.users) && snapshot.users.length > 0) {
      state.users = snapshot.users;
    }

    updateLookupMaps();

    // Renderizar imediatamente a interface com os dados do snapshot
    try {
      if (typeof calculateForecast === 'function') {
        const forecastResult = calculateForecast(state.accounts, state.cards, state.fixedItems, state.transactions);
        state.forecast = forecastResult.forecast || [];
        if (typeof renderSidebar === 'function') renderSidebar(forecastResult.currentBalance || 0);
      }
      if (typeof renderDashboard === 'function') renderDashboard();
      if (typeof renderNewTxFormFields === 'function') renderNewTxFormFields();
      if (typeof renderReportsFields === 'function') renderReportsFields();
      if (typeof renderReportsTable === 'function') renderReportsTable();
      safeCreateIcons();
    } catch (renderErr) {
      console.warn('[CACHE] Falha ao renderizar snapshot local inicial:', renderErr);
    }
    return true;
  } catch (e) {
    console.warn('[CACHE] Falha ao carregar snapshot local:', e);
    return false;
  }
}

function enqueueOfflineAction(action) {
  try {
    const existing = JSON.parse(localStorage.getItem(FM_OUTBOX_KEY) || '[]');
    existing.push({ ...action, queuedAt: Date.now(), id: 'outbox_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6) });
    localStorage.setItem(FM_OUTBOX_KEY, JSON.stringify(existing));
    console.log('[OUTBOX] Ação enfileirada para envio posterior:', action.type);
  } catch (e) {
    console.warn('[OUTBOX] Erro ao enfileirar ação offline:', e);
  }
}

let isProcessingOutbox = false;
async function processOfflineOutbox() {
  if (isProcessingOutbox || !state.supabase) return;
  const raw = localStorage.getItem(FM_OUTBOX_KEY);
  if (!raw) return;

  let queue = [];
  try {
    queue = JSON.parse(raw);
  } catch (e) {
    return;
  }
  if (!queue || queue.length === 0) return;

  isProcessingOutbox = true;
  const remaining = [];
  let processedCount = 0;

  for (const item of queue) {
    try {
      if (item.type === 'create_transaction') {
        const { newTx, isRecurring, description, amount, date, categoryId, tagId, cardId, paymentMethod, accountId, destinationAccountId, isEffective, finalType } = item;
        let finalDescription = newTx.description || description;

        if (isRecurring) {
          const dayOfMonth = new Date(date + 'T12:00:00').getDate();
          const { data: fixedData, error: fixedErr } = await state.supabase.from('fixed_items').insert([{
            description, amount, day_of_month: dayOfMonth, type: 'expense',
            card_id: parseInt(cardId), category_id: categoryId, tag_id: tagId
          }]).select();
          if (!fixedErr && fixedData && fixedData.length > 0) {
            finalDescription = `${description} [R:${fixedData[0].id}]`;
            newTx.description = finalDescription;
          }
        }

        const { error: insErr } = await state.supabase.from('transactions').insert([newTx]);
        if (insErr) throw insErr;

        if (paymentMethod === 'account' && accountId && isEffective) {
          const accIdNum = parseInt(accountId, 10);
          const delta = finalType === 'income' ? amount : -amount;
          await adjustAccountBalanceAtomic(accIdNum, delta);
        } else if (paymentMethod === 'transfer' && accountId && destinationAccountId && isEffective) {
          const oId = parseInt(accountId, 10);
          const dId = parseInt(destinationAccountId, 10);
          if (oId !== dId) {
            await adjustAccountBalanceAtomic(oId, -amount);
            await adjustAccountBalanceAtomic(dId, amount);
          }
        }
        processedCount++;
      }
    } catch (err) {
      console.warn('[OUTBOX] Falha ao reenviar item offline, mantendo na fila:', err);
      remaining.push(item);
    }
  }

  localStorage.setItem(FM_OUTBOX_KEY, JSON.stringify(remaining));
  isProcessingOutbox = false;

  if (processedCount > 0) {
    showBgJobToast(`${processedCount} lançamento(s) offline sincronizado(s)!`, 3000, true);
    checkAndSyncIfChanged(true);
  }
}

// ================= REALTIME ENGINE VIA SERVER-SENT EVENTS (SSE) =================
let sseConnection = null;
let lastServerDbVersion = 0;
let silentSyncDebounceTimer = null;
let isSubmittingTx = false;
let isGeneratingRecurring = false;
let activeMutationsCount = 0;
let loadAllDataSeq = 0;

function beginMutation() {
  activeMutationsCount++;
}

function endMutation() {
  activeMutationsCount = Math.max(0, activeMutationsCount - 1);
}
window.beginMutation = beginMutation;
window.endMutation = endMutation;

/**
 * Determina com 100% de precisão o tipo de uma transação ('expense', 'income' ou 'transfer'),
 * eliminando o bug onde t.amount > 0 convertia despesas sem t.type em 'income'.
 */
function resolveTransactionType(t, cat = null) {
  if (!t) return 'expense';
  const pm = t.payment_method || t.paymentMethod;
  if (pm === 'transfer' || t.type === 'transfer') return 'transfer';
  if (t.type === 'income' || t.type === 'expense') return t.type;
  if (cat && cat.name && cat.name.toLowerCase().includes('receita')) return 'income';
  return 'expense';
}

/**
 * Ajusta o saldo de uma conta bancária de forma atômica consultando o valor real no servidor
 * antes de aplicar o delta (+amount ou -amount). Impede deduções/adições em duplicidade.
 */
async function adjustAccountBalanceAtomic(accountId, deltaAmount) {
  const accIdNum = parseInt(accountId, 10);
  if (!accIdNum || isNaN(accIdNum)) return null;
  const delta = Number(parseFloat(deltaAmount || 0).toFixed(2));
  if (Math.abs(delta) < 0.001) return null;

  let baseBalance = null;
  try {
    const { data: freshRows, error: fetchErr } = await state.supabase
      .from('accounts')
      .select('*')
      .eq('id', accIdNum);
    if (!fetchErr && Array.isArray(freshRows) && freshRows.length > 0) {
      baseBalance = parseFloat(freshRows[0].balance || 0);
    }
  } catch (e) {}

  const localAcc = state.accounts.find(a => parseInt(a.id, 10) === accIdNum);
  if (baseBalance === null || isNaN(baseBalance)) {
    baseBalance = localAcc ? parseFloat(localAcc.balance || 0) : 0;
  }

  const newBalance = Number((baseBalance + delta).toFixed(2));
  const { error: updateErr } = await state.supabase
    .from('accounts')
    .update({ balance: newBalance })
    .eq('id', accIdNum);
  if (updateErr) throw updateErr;

  if (localAcc) {
    localAcc.balance = newBalance;
  }
  return newBalance;
}

function scheduleSilentSync(delayMs = 300) {
  if (isSubmittingTx || activeMutationsCount > 0) {
    clearTimeout(silentSyncDebounceTimer);
    silentSyncDebounceTimer = setTimeout(() => scheduleSilentSync(delayMs), 350);
    return;
  }
  clearTimeout(silentSyncDebounceTimer);
  silentSyncDebounceTimer = setTimeout(async () => {
    if (isSubmittingTx || activeMutationsCount > 0) return;
    try {
      await loadAllData();
      saveLocalSnapshot();
      console.log('[REALTIME] Dados sincronizados e snapshot local atualizado.');
    } catch (e) {
      console.warn('[REALTIME] Falha na sincronização silenciosa:', e);
    }
  }, delayMs);
}

function initRealtimeSync() {
  if (typeof window === 'undefined' || !window.EventSource) return;
  if (sseConnection) {
    try { sseConnection.close(); } catch(e) {}
    sseConnection = null;
  }

  try {
    sseConnection = new EventSource('/api/events');

    sseConnection.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'DB_MUTATION' || payload.type === 'db_change') {
          console.log('[REALTIME SSE] Alteração detectada no banco:', payload.table, payload.action);
          if (payload.version) {
            lastServerDbVersion = payload.version;
          }
          scheduleSilentSync(150);
        } else if (payload.type === 'HEARTBEAT' || payload.type === 'ping' || payload.type === 'CONNECTED') {
          if (payload.version) {
            if (lastServerDbVersion && payload.version > lastServerDbVersion) {
              console.log('[REALTIME SSE] Nova versão detectada via heartbeat:', payload.version);
              lastServerDbVersion = payload.version;
              scheduleSilentSync(150);
            } else {
              lastServerDbVersion = payload.version;
            }
          }
        }
      } catch (err) {}
    };

    sseConnection.onerror = () => {
      console.warn('[REALTIME SSE] Conexão SSE instável, fallback reativo ativo.');
    };
  } catch (err) {
    console.warn('[REALTIME SSE] Falha ao conectar SSE:', err);
  }
}

async function checkAndSyncIfChanged(force = false) {
  if (!state.user) return;
  try {
    const res = await fetch(`/api/db/version?_t=${Date.now()}`, {
      headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
    });
    if (!res.ok) return;
    const data = await res.json();
    const serverVer = data.version;

    if (force || !lastServerDbVersion || serverVer > lastServerDbVersion) {
      console.log(`[SYNC CHECK] Versão do servidor (${serverVer}) mais recente que a local (${lastServerDbVersion}). Sincronizando...`);
      lastServerDbVersion = serverVer;
      scheduleSilentSync(100);
    }
  } catch (e) {
    // Silencioso se estiver offline na rua
  }
}

// Toast de Notificação para Background Jobs / Fila Assíncrona
function showBgJobToast(message, duration = 3500, isSuccess = false) {
  const toast = document.getElementById('bg-job-toast');
  const msgEl = document.getElementById('bg-job-msg');
  if (!toast || !msgEl) return;

  msgEl.textContent = message;
  toast.classList.remove('hide');
  
  if (duration > 0) {
    setTimeout(() => {
      toast.classList.add('hide');
    }, duration);
  }
}

function hideBgJobToast() {
  const toast = document.getElementById('bg-job-toast');
  if (toast) toast.classList.add('hide');
}

// Helper universal de toast de notificação
function showToast(message, duration = 3500, isSuccess = false) {
  showBgJobToast(message, duration, isSuccess);
}

// ================= UTILS E FORMATADORES =================
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatCurrency(value) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(value || 0);
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const shortYear = parts[0].slice(-2);
  return `${parts[2]}/${parts[1]}/${shortYear}`;
}

function cleanDescription(desc) {
  if (!desc) return '';
  return desc.replace(/\s*\[R:\d+\]/g, '');
}

// Lógica brasileira de faturas de cartão
function getCardPaymentMonthAndYear(purchaseDateStr, closingDay, dueDay) {
  const pDate = new Date(purchaseDateStr + 'T12:00:00');
  let year = pDate.getFullYear();
  let closingMonth = pDate.getMonth();
  const day = pDate.getDate();

  if (day > closingDay) {
    closingMonth += 1;
    if (closingMonth > 11) {
      closingMonth = 0;
      year += 1;
    }
  }

  let dueMonth = closingMonth;
  let dueYear = year;
  if (dueDay < closingDay) {
    dueMonth += 1;
    if (dueMonth > 11) {
      dueMonth = 0;
      dueYear += 1;
    }
  }

  return { year: dueYear, month: dueMonth };
}

// ================= CONEXÃO COM O BANCO DE DADOS (REST POSTGRESQL / LOCAL VPS) =================
function createLocalDbClient() {
  return {
    from: function(table) {
      const stateQuery = {
        table,
        action: 'select',
        fields: '*',
        filters: [],
        orderCol: null,
        orderAsc: true,
        limitNum: null,
        payload: null
      };

      const builder = {
        single: function() {
          stateQuery.isSingle = true;
          return builder;
        },
        select: function(fields = '*') {
          stateQuery.fields = fields;
          return builder;
        },
        order: function(col, options = {}) {
          stateQuery.orderCol = col;
          stateQuery.orderAsc = options.ascending !== false;
          return builder;
        },
        limit: function(n) {
          stateQuery.limitNum = n;
          return builder;
        },
        eq: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=eq.${encodeURIComponent(val)}`);
          return builder;
        },
        neq: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=neq.${encodeURIComponent(val)}`);
          return builder;
        },
        gte: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=gte.${encodeURIComponent(val)}`);
          return builder;
        },
        lte: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=lte.${encodeURIComponent(val)}`);
          return builder;
        },
        gt: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=gt.${encodeURIComponent(val)}`);
          return builder;
        },
        lt: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=lt.${encodeURIComponent(val)}`);
          return builder;
        },
        is: function(col, val) {
          stateQuery.filters.push(`${encodeURIComponent(col)}=eq.${encodeURIComponent(val === null ? 'null' : val)}`);
          return builder;
        },
        in: function(col, arr) {
          const list = Array.isArray(arr) ? arr : [arr];
          const joined = list.map(encodeURIComponent).join(',');
          stateQuery.filters.push(`${encodeURIComponent(col)}=in.(${joined})`);
          return builder;
        },
        insert: function(records) {
          stateQuery.action = 'insert';
          stateQuery.payload = records;
          return builder;
        },
        update: function(updates) {
          stateQuery.action = 'update';
          stateQuery.payload = updates;
          return builder;
        },
        delete: function() {
          stateQuery.action = 'delete';
          return builder;
        },
        then: function(resolve, reject) {
          let url = `/api/db/${stateQuery.table}`;
          const params = [...stateQuery.filters];
          if (stateQuery.orderCol) {
            params.push(`order=${encodeURIComponent(stateQuery.orderCol)}.${stateQuery.orderAsc ? 'asc' : 'desc'}`);
          }
          if (stateQuery.limitNum) {
            params.push(`limit=${stateQuery.limitNum}`);
          }
          if (stateQuery.fields && stateQuery.fields !== '*') {
            params.push(`select=${encodeURIComponent(stateQuery.fields)}`);
          }

          let method = 'GET';
          let body = undefined;
          if (stateQuery.action === 'insert') {
            method = 'POST';
            body = JSON.stringify(stateQuery.payload);
          } else if (stateQuery.action === 'update') {
            method = 'PATCH';
            body = JSON.stringify(stateQuery.payload);
          } else if (stateQuery.action === 'delete') {
            method = 'DELETE';
          }

          if (method === 'GET') {
            // Prevenir cache agressivo de navegadores móveis (Safari iOS / Android)
            params.push(`_t=${Date.now()}`);
          }

          if (params.length > 0) {
            url += '?' + params.join('&');
          }

          const headers = { 'Content-Type': 'application/json' };
          if (method === 'GET') {
            headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
            headers['Pragma'] = 'no-cache';
          }

          const fetchOptions = {
            method,
            headers,
            credentials: 'same-origin',
            cache: 'no-store',
            body
          };

          const executeFetchWithRetry = async (attempt = 0) => {
            try {
              return await fetch(url, fetchOptions);
            } catch (netErr) {
              const msg = String(netErr && netErr.message ? netErr.message : '');
              const isTransient = netErr && (netErr.name === 'TypeError' || /failed to fetch|load failed|networkerror|aborted/i.test(msg));
              if (isTransient && attempt < 2) {
                const backoff = attempt === 0 ? 250 : 600;
                console.warn(`[DB-CLIENT] Falha transitória em ${method} ${url} (tentativa ${attempt + 1}/3). Reenviando em ${backoff}ms...`, msg);
                await new Promise(r => setTimeout(r, backoff));
                return executeFetchWithRetry(attempt + 1);
              }
              throw netErr;
            }
          };

          executeFetchWithRetry()
            .then(async res => {
              if (!res.ok) {
                const text = await res.text();
                return { data: null, error: new Error(`HTTP ${res.status}: ${text}`) };
              }
              let data = await res.json();
              if (stateQuery.isSingle) {
                data = Array.isArray(data) ? (data[0] || null) : data;
              }
              return { data, error: null };
            })
            .then(result => resolve(result))
            .catch(err => resolve({ data: null, error: err }));
        }
      };

      return builder;
    }
  };
}

function initSupabase() {
  // Conectar prioritariamente à API do servidor próprio (Opção 1)
  state.supabase = createLocalDbClient();
  return true;
}

// ================= CONTROLE DE PÁGINAS E AUTENTICAÇÃO =================
async function loadUsersOnly() {
  const defaultFallbackUsers = [
    { id: 1, name: 'Fábio (Pai)', email: 'fbdv1202@gmail.com', pin: '1202', password: 'sha256:48e5c2f88688df11d1bc0155425381472b4598c4cc8b1dc669cf77068fd050c7', is_admin: true, only_self_data: false },
    { id: 2, name: 'Joyce (Mãe)', email: 'joycesiqueirafs@gmail.com', pin: '1234', password: 'sha256:48e5c2f88688df11d1bc0155425381472b4598c4cc8b1dc669cf77068fd050c7', is_admin: true, only_self_data: false },
    { id: 3, name: 'Filha (Beatriz)', email: 'filha@familia.com', pin: '4321', password: 'sha256:48e5c2f88688df11d1bc0155425381472b4598c4cc8b1dc669cf77068fd050c7', is_admin: false, only_self_data: true }
  ];
  state.users = defaultFallbackUsers;

  if (!state.supabase) return;
  try {
    const { data, error } = await state.supabase.from('app_users').select('*').order('name');
    if (error) {
      console.warn('Aviso ao carregar usuários do Supabase, usando contingência local:', error.message);
      return;
    }
    if (data && data.length > 0) {
      state.users = data;
    }
  } catch (err) {
    console.warn('Erro ao carregar usuários (usando fallback local):', err);
    state.users = defaultFallbackUsers;
  }
}

function restoreSavedTxFilters() {
  try {
    const saved = sessionStorage.getItem('fm_tx_filters');
    if (saved) {
      const parsed = JSON.parse(saved);
      const pmEl = document.getElementById('tx-filter-payment-method');
      const catEl = document.getElementById('tx-filter-category');
      const minEl = document.getElementById('tx-filter-min-val');
      const startEl = document.getElementById('tx-filter-start-date');
      const endEl = document.getElementById('tx-filter-end-date');

      if (pmEl && parsed.paymentMethod !== undefined) pmEl.value = parsed.paymentMethod;
      if (catEl && parsed.category !== undefined) catEl.value = parsed.category;
      if (minEl && parsed.minVal) minEl.value = parsed.minVal;
      if (startEl && parsed.startDate) startEl.value = parsed.startDate;
      if (endEl && parsed.endDate) endEl.value = parsed.endDate;
      if (parsed.limit) state.transactionsLimit = parsed.limit;
      if (parsed.page) state.transactionsPage = parsed.page;
    }
  } catch (e) {
    console.warn('Erro ao restaurar filtros de lançamentos da sessão:', e);
  }
}

async function initApp() {
  const hasConfig = initSupabase();
  
  if (!hasConfig) {
    document.getElementById('supabase-setup-container').classList.remove('hide');
    document.getElementById('login-container').classList.add('hide');
    document.getElementById('app-container').classList.add('hide');
    lucide.createIcons();
    return;
  }

  document.getElementById('supabase-setup-container').classList.add('hide');

  // Verificar sessão ativa localmente (sessionStorage + localStorage com fallback)
  const activeUserEmail = sessionStorage.getItem('familymoney_user_email') || localStorage.getItem('familymoney_user_email');
  const activeUserName = sessionStorage.getItem('familymoney_user_name') || localStorage.getItem('familymoney_user_name');

  if (activeUserEmail && activeUserName) {
    // Sincronizar ambos para garantir persistência contínua no mobile
    sessionStorage.setItem('familymoney_user_email', activeUserEmail);
    sessionStorage.setItem('familymoney_user_name', activeUserName);
    localStorage.setItem('familymoney_user_email', activeUserEmail);
    localStorage.setItem('familymoney_user_name', activeUserName);

    const forceAdmin = ['fbdv1202@gmail.com', 'joycesiqueirafs@gmail.com', 'admin@familymoney.com'].includes(activeUserEmail.toLowerCase().trim());
    state.user = { 
      id: 9999, 
      email: activeUserEmail, 
      name: activeUserName,
      is_admin: forceAdmin,
      only_self_data: false
    };

    // 1. EXIBIR IMEDIATAMENTE A INTERFACE DO APP (Elimina delay e tela branca)
    const lockNotice = document.getElementById('inactivity-lock-notice');
    if (lockNotice) lockNotice.classList.add('hide');
    if (typeof window.resetInactivityTimer === 'function') window.resetInactivityTimer();
    document.getElementById('login-container').classList.add('hide');
    document.getElementById('app-container').classList.remove('remove');
    document.getElementById('app-container').classList.remove('hide');
    document.getElementById('user-display-name').textContent = activeUserName;

    const adminNavBtn = document.getElementById('admin-nav-btn');
    if (adminNavBtn) {
      adminNavBtn.style.display = state.user.is_admin ? 'flex' : 'none';
    }

    restoreSavedTxFilters();
    updateSidebarVisibility();
    adaptNavForMobile();

    // 2. CARREGAMENTO INSTANTÂNEO VIA SNAPSHOT LOCAL (SWR - 0ms de espera)
    loadLocalSnapshot();

    // 3. CONECTAR SINCRONIZAÇÃO EM TEMPO REAL (SSE)
    initRealtimeSync();

    // 4. PROCESSAR FILA OFFLINE PENDENTE (caso haja lançamentos feitos na rua sem internet)
    processOfflineOutbox();

    // 5. REVALIDAÇÃO ASSÍNCRONA COM O SERVIDOR EM SEGUNDO PLANO
    (async () => {
      try {
        await loadUsersOnly();
        if (state.users && state.users.length > 0) {
          const dbUser = state.users.find(u => u.email === activeUserEmail);
          if (dbUser) {
            state.user.id = dbUser.id || dbUser.idNum || state.user.id;
            state.user.is_admin = forceAdmin || dbUser.is_admin !== false;
            state.user.only_self_data = dbUser.only_self_data === true;
            if (adminNavBtn) {
              adminNavBtn.style.display = state.user.is_admin ? 'flex' : 'none';
            }
          }
        }
        await loadAllData();
        saveLocalSnapshot();
      } catch (revalErr) {
        console.warn('[INIT] Erro na revalidação assíncrona dos dados:', revalErr);
      }
    })();

    if (typeof sendTelemetry === 'function') {
      sendTelemetry({ type: 'SESSION_RESTORED', user: activeUserEmail });
    }
  } else {
    document.getElementById('login-container').classList.remove('hide');
    document.getElementById('app-container').classList.add('hide');
    loadUsersOnly();
  }
  safeCreateIcons();
}

function adaptNavForMobile() {
  // Layout Fernly v10 usa sidebar esquerda no desktop e pill tabbar nativa no mobile
  // Não mover .main-nav para evitar quebrar a estrutura semântica da sidebar.
  if (typeof window.syncMobileTabBar === 'function' && state && state.activeTab) {
    window.syncMobileTabBar(state.activeTab);
  }
}
window.addEventListener('resize', adaptNavForMobile);

async function logout() {
  sessionStorage.removeItem('familymoney_user_email');
  sessionStorage.removeItem('familymoney_user_name');
  localStorage.removeItem('familymoney_user_email');
  localStorage.removeItem('familymoney_user_name');
  try {
    localStorage.removeItem(FM_CACHE_KEY);
  } catch (e) {}
  if (sseConnection) {
    try { sseConnection.close(); } catch (e) {}
    sseConnection = null;
  }
  state.session = null;
  state.user = null;
  if (state.trendChart) {
    state.trendChart.destroy();
    state.trendChart = null;
  }
  initApp();
}

async function autoGenerateRecurringTransactions() {
  if (isGeneratingRecurring) return;
  if (!state.supabase || !state.fixedItems || state.fixedItems.length === 0) return;
  isGeneratingRecurring = true;
  try {

  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth(); // 0-indexed

  const payloadsToInsert = [];
  const dismissedList = Array.isArray(state.dismissedRecurrences) ? state.dismissedRecurrences : [];

  for (const item of state.fixedItems) {
    // Apenas despesas recorrentes
    if (item.type !== 'expense') continue;

    // 1. Verificar se esta recorrência foi explicitamente cancelada/excluída para o mês atual
    const isDismissed = dismissedList.some(d =>
      Number(d.fixed_item_id) === Number(item.id) &&
      Number(d.year) === currentYear &&
      Number(d.month) === currentMonth
    );
    if (isDismissed) continue;

    // 1b. Respeitar vigência / prazo determinado da despesa fixa
    if (typeof window.getFixedDurationInfo === 'function') {
      const durInfo = window.getFixedDurationInfo(item, currentYear, currentMonth);
      if (!durInfo.isActive) continue;
    }

    // 2. Verificar se já existe uma transação no mês/ano correspondente com o ID da recorrência [R:ID]
    const recurrenceTag = `[R:${item.id}]`;
    const alreadyExists = (state.transactions || []).some(t => {
      if (!t.description || !t.description.includes(recurrenceTag)) return false;

      const isMethodMatch = item.card_id 
        ? (t.payment_method === 'card' || t.paymentMethod === 'card') 
        : (t.payment_method === 'account' || t.paymentMethod === 'account' || t.payment_method === 'transfer');
      
      if (!isMethodMatch) return false;

      // Verificar se a transação é do mesmo mês e ano
      const txDate = new Date(t.date + 'T12:00:00');
      return txDate.getFullYear() === currentYear && txDate.getMonth() === currentMonth;
    });

    if (!alreadyExists) {
      const day = Math.min(parseInt(item.day_of_month || item.dayOfMonth || 10), 28);
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      
      payloadsToInsert.push({
        description: `${item.description} [R:${item.id}]`,
        amount: parseFloat(item.amount),
        date: dateStr,
        category_id: item.category_id || item.categoryId || null,
        tag_id: item.tag_id || item.tagId || null,
        payment_method: item.card_id ? 'card' : 'account',
        type: 'expense',
        is_effective: false, // Começa como pendente!
        card_id: item.card_id || null,
        installments: 1,
        account_id: item.account_id || null,
        user_id: state.user ? (state.users.find(u => u.email === state.user.email)?.id || null) : null
      });
    }
  }

  // Executar 1 única operação batch caso haja itens a inserir (Eliminação de N+1)
  if (payloadsToInsert.length > 0) {
    console.log(`Auto-gerando ${payloadsToInsert.length} lançamentos recorrentes em 1 única operação batch...`);
    const { data: insertedData, error } = await state.supabase
      .from('transactions')
      .insert(payloadsToInsert)
      .select('*');
      
    if (error) {
      console.error('Erro ao auto-gerar lançamentos em lote:', error);
    } else if (insertedData && insertedData.length > 0) {
      state.transactions = [...insertedData, ...state.transactions];
    }
  }
  } finally {
    isGeneratingRecurring = false;
  }
}

// ================= CARREGAMENTO E SINCRONIZAÇÃO DE DADOS =================
async function loadAllData() {
  if (!state.supabase) return;
  const mySeq = ++loadAllDataSeq;

  try {
    // 1. Construir query de transações com escopo server-side (Segurança de isolamento)
    let txQuery = state.supabase.from('transactions').select('*').order('date', { ascending: false });
    if (state.user && state.user.only_self_data) {
      txQuery = txQuery.eq('user_id', state.user.id);
    }

    // 2. Disparo Paralelo Concorrente de todas as entidades principais (elimina waterfall de 9 round-trips)
    const [
      accRes,
      cardRes,
      catRes,
      tagRes,
      fixedRes,
      txRes,
      paidRes,
      userRes,
      backupRes,
      dismissedRes,
      goalsRes
    ] = await Promise.allSettled([
      state.supabase.from('accounts').select('*').order('name'),
      state.supabase.from('cards').select('*').order('name'),
      state.supabase.from('categories').select('*').order('name'),
      state.supabase.from('tags').select('*').order('name'),
      state.supabase.from('fixed_items').select('*').order('description'),
      txQuery,
      state.supabase.from('paid_card_bills').select('*'),
      state.supabase.from('app_users').select('id, name, email, is_admin, only_self_data').order('name'),
      // Projeção seletiva: seleciona apenas metadados do backup (evita transferir megabytes de jsonb pela rede)
      state.supabase.from('app_backups').select('id, created_at').order('created_at', { ascending: false }),
      state.supabase.from('dismissed_recurrences').select('*'),
      state.supabase.from('category_goals').select('*').order('id')
    ]);

    // Ignorar resposta mais antiga caso outra chamada loadAllData mais recente já tenha sido disparada
    if (mySeq !== loadAllDataSeq) return;

    // Extração segura e tolerante a falhas dos dados (preserva estado anterior se houver falha de rede)
    if (accRes.status === 'fulfilled' && !accRes.value.error && Array.isArray(accRes.value.data)) {
      state.accounts = accRes.value.data;
    }
    if (cardRes.status === 'fulfilled' && !cardRes.value.error && Array.isArray(cardRes.value.data)) {
      state.cards = cardRes.value.data;
    }
    if (catRes.status === 'fulfilled' && !catRes.value.error && Array.isArray(catRes.value.data)) {
      state.categories = catRes.value.data;
    }
    if (tagRes.status === 'fulfilled' && !tagRes.value.error && Array.isArray(tagRes.value.data)) {
      state.tags = tagRes.value.data;
    }
    if (fixedRes.status === 'fulfilled' && !fixedRes.value.error && Array.isArray(fixedRes.value.data)) {
      state.fixedItems = fixedRes.value.data;
    }
    if (dismissedRes.status === 'fulfilled' && !dismissedRes.value.error && Array.isArray(dismissedRes.value.data)) {
      state.dismissedRecurrences = dismissedRes.value.data;
    } else if (!state.dismissedRecurrences) {
      state.dismissedRecurrences = [];
    }
    if (txRes.status === 'fulfilled' && !txRes.value.error && Array.isArray(txRes.value.data)) {
      state.transactions = txRes.value.data;
    }
    if (paidRes.status === 'fulfilled' && !paidRes.value.error && Array.isArray(paidRes.value.data)) {
      state.paidCardBills = paidRes.value.data;
    }
    if (goalsRes.status === 'fulfilled' && !goalsRes.value.error && Array.isArray(goalsRes.value.data)) {
      state.categoryGoals = goalsRes.value.data;
    } else if (!Array.isArray(state.categoryGoals)) {
      state.categoryGoals = [];
    }
    
    if (userRes.status === 'fulfilled' && !userRes.value.error && Array.isArray(userRes.value.data) && userRes.value.data.length > 0) {
      state.users = userRes.value.data;
    } else if (!state.users || state.users.length === 0) {
      state.users = [
        { id: 1, name: 'Fábio (Pai)', email: 'fbdv1202@gmail.com', is_admin: true, only_self_data: false },
        { id: 2, name: 'Joyce (Mãe)', email: 'joycesiqueirafs@gmail.com', is_admin: true, only_self_data: false },
        { id: 3, name: 'Filha (Beatriz)', email: 'filha@familia.com', is_admin: false, only_self_data: true }
      ];
    }
    
    if (backupRes.status === 'fulfilled' && !backupRes.value.error && Array.isArray(backupRes.value.data)) {
      state.backups = backupRes.value.data;
    }

    // Atualizar índices O(1) imediatos
    updateLookupMaps();

    // Auto-gerar lançamentos recorrentes pendentes do mês corrente em lote
    try {
      await autoGenerateRecurringTransactions();
    } catch (autoErr) {
      console.error('Erro no motor de auto-geração de recorrências:', autoErr);
    }

    // Calcular a previsão de 6 meses no lado do cliente
    let forecastResult = { currentBalance: 0, forecast: [] };
    try {
      forecastResult = calculateForecast(state.accounts, state.cards, state.fixedItems, state.transactions);
      state.forecast = forecastResult.forecast || [];
    } catch (calcErr) {
      console.error('Erro ao calcular motor de previsão (calculateForecast):', calcErr);
    }

    // Renderizações com proteção individual para isolamento de falhas
    try { renderSidebar(forecastResult.currentBalance || 0); } catch (e) { console.warn('renderSidebar falhou:', e); }
    try { renderDashboard(); } catch (e) { console.warn('renderDashboard falhou:', e); }
    try { renderNewTxFormFields(); } catch (e) { console.warn('renderNewTxFormFields falhou:', e); }
    try { renderAdminTables(); } catch (e) { console.warn('renderAdminTables falhou:', e); }
    try { renderReportsFields(); } catch (e) { console.warn('renderReportsFields falhou:', e); }
    try { renderReportsTable(); } catch (e) { console.warn('renderReportsTable falhou:', e); }
    try { updateDiagnostics(); } catch (e) { console.warn('updateDiagnostics falhou:', e); }
    try { renderAiAgentTab(); } catch (e) { console.warn('renderAiAgentTab falhou:', e); }
    
    // Salvar snapshot atualizado no cache local para inicialização instantânea
    saveLocalSnapshot();

    // Background Job: Verificação de backup automático diário assíncrono (desacoplado da inicialização)
    scheduleDailyBackupJob();
    
    safeCreateIcons();
  } catch (err) {
    console.error('Erro ao carregar dados do banco:', err.message);
    updateDiagnostics(err.message);
  }
}

// Background Job Idempotente para Backup Diário
function scheduleDailyBackupJob() {
  setTimeout(async () => {
    try {
      const todayStr = new Date().toLocaleDateString('pt-BR');
      const lastBackupDate = localStorage.getItem('familymoney_last_backup_date');
      
      if (lastBackupDate === todayStr) return; // Idempotência garantida
      
      if (state.transactions && state.transactions.length > 0) {
        showBgJobToast('Salvando ponto de restauração diário...');
        await createBackupSilently();
        localStorage.setItem('familymoney_last_backup_date', todayStr);
        showBgJobToast('Ponto de restauração diário concluído.', 2500, true);
      }
    } catch (err) {
      console.warn('Erro na verificação de backup automático em segundo plano:', err);
    }
  }, 2500);
}

// ================= MOTOR DE PROJEÇÃO FINANCEIRA (6 MESES) =================
function calculateForecast(accounts, cards, fixedItems, transactions) {
  let currentTotalBalance = accounts.reduce((sum, acc) => sum + parseFloat(acc.balance || 0), 0);

  // Gerar os próximos 6 meses a partir da data de hoje (fixando dia 1 para evitar overflow de meses 31->28/30)
  const forecastMonths = [];
  let tempDate = new Date();
  tempDate.setDate(1);
  
  for (let i = 0; i < 6; i++) {
    forecastMonths.push({
      year: tempDate.getFullYear(),
      month: tempDate.getMonth(), // 0-indexed
      label: tempDate.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', ''),
      key: `${tempDate.getFullYear()}-${String(tempDate.getMonth() + 1).padStart(2, '0')}`,
      incomes: [],
      fixedExpenses: [],
      cardBills: [],
      totalIncomes: 0,
      totalExpenses: 0,
      netSurplus: 0,
      projectedBalance: 0
    });
    tempDate.setMonth(tempDate.getMonth() + 1);
  }

  // 1. Processar Receitas Recorrentes e Despesas Fixas por mês
  const dismissedListForForecast = Array.isArray(state.dismissedRecurrences) ? state.dismissedRecurrences : [];
  forecastMonths.forEach((m, monthIdx) => {
    fixedItems.forEach(item => {
      // Respeitar exclusões pontuais do mês (impede ressurreição após F5)
      const isDismissedInMonth = dismissedListForForecast.some(d =>
        Number(d.fixed_item_id) === Number(item.id) &&
        Number(d.year) === Number(m.year) &&
        Number(d.month) === Number(m.month)
      );
      if (isDismissedInMonth) return;

      // Respeitar vigência / prazo determinado quando configurado
      if (typeof window.getFixedDurationInfo === 'function') {
        const durCheck = window.getFixedDurationInfo(item, m.year, m.month);
        if (!durCheck.isActive) return;
      }

      const cardIdNum = item.card_id || item.cardId;
      const amount = parseFloat(item.amount);
      const itemDetail = {
        id: item.id,
        description: item.description,
        amount: amount,
        dayOfMonth: item.day_of_month || item.dayOfMonth,
        category_id: item.category_id || item.categoryId || null,
        account_id: item.account_id || item.accountId || null,
        card_id: cardIdNum || null,
        recurrence_mode: item.recurrence_mode || 'indefinite',
        start_month: item.start_month || null,
        duration_months: item.duration_months || null
      };

      if (item.type === 'income') {
        m.incomes.push(itemDetail);
      } else {
        // Se estiver vinculado a um cartão de crédito, vai para a fatura do cartão em vez de descontar da conta
        if (cardIdNum) {
          const card = cards.find(c => c.id === cardIdNum);
          if (card) {
            // Evitar duplicação: verificar se já existe lançamento real desta recorrência gerado para este mês/ano
            const recurrenceTag = `[R:${item.id}]`;
            const hasRealTx = transactions.some(t => {
              const isCard = t.payment_method === 'card' || t.paymentMethod === 'card';
              if (!isCard) return false;
              if (parseInt(t.card_id || t.cardId) !== cardIdNum) return false;
              if (!t.description.includes(recurrenceTag)) return false;
              
              // Verificar se a transação real pertence ao mesmo mês e ano de compra da recorrência
              const txDate = new Date(t.date + 'T12:00:00');
              return txDate.getFullYear() === m.year && txDate.getMonth() === m.month;
            });

            if (!hasRealTx) {
              const day = Math.min(parseInt(item.day_of_month || item.dayOfMonth || 10), 28);
              const dateStr = `${m.year}-${String(m.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              
              // Calcular a fatura (mês/ano) usando as regras de fechamento do cartão
              const closingD = card.closing_day || card.closingDay;
              const dueD = card.due_day || card.dueDay;
              const billTarget = getCardPaymentMonthAndYear(dateStr, closingD, dueD);
              
              // Adicionar a despesa virtual no mês correspondente da fatura do forecast
              const targetMonthObj = forecastMonths.find(fm => fm.year === billTarget.year && fm.month === billTarget.month);
              if (targetMonthObj) {
                targetMonthObj.cardBills.push({
                  txId: null,
                  cardId: cardIdNum,
                  description: `${item.description} (Assinatura Recorrente)`,
                  amount: amount,
                  cardName: card.name,
                  date: dateStr
                });
              }
            }
          }
        } else {
          // Despesa fixa em conta bancária
          const recurrenceTag = `[R:${item.id}]`;
          const matchingTx = transactions.find(t => {
            const isAccount = t.payment_method === 'account' || t.paymentMethod === 'account';
            if (!isAccount) return false;
            if (!t.description || !t.description.includes(recurrenceTag)) return false;
            const txDate = new Date(t.date + 'T12:00:00');
            return txDate.getFullYear() === m.year && txDate.getMonth() === m.month;
          });

          const isEffective = matchingTx ? (matchingTx.is_effective === true || matchingTx.isEffective === true) : false;
          const realAmount = matchingTx ? parseFloat(matchingTx.amount) : amount;

          m.fixedExpenses.push({
            ...itemDetail,
            amount: realAmount,
            isEffective: isEffective,
            txId: matchingTx ? matchingTx.id : null,
            // Se já foi efetivado no mês corrente (mês 0), o saldo da conta já sofreu o abatimento
            alreadyDeductedFromBalance: (monthIdx === 0 && isEffective)
          });
        }
      }
    });
  });

  // 2. Processar compras de Cartão de Crédito e suas Faturas
  transactions.forEach(tx => {
    if (tx.payment_method !== 'card' && tx.paymentMethod !== 'card') return;
    
    const cardIdNum = tx.card_id || tx.cardId;
    const card = cards.find(c => c.id === cardIdNum);
    if (!card) return;

    const closingD = card.closing_day || card.closingDay;
    const dueD = card.due_day || card.dueDay;
    const installmentsNum = tx.installments || 1;

    const firstBill = getCardPaymentMonthAndYear(tx.date, closingD, dueD);
    const installmentValue = parseFloat(tx.amount) / installmentsNum;

    for (let i = 0; i < installmentsNum; i++) {
      let billMonth = firstBill.month + i;
      let billYear = firstBill.year;
      if (billMonth > 11) {
        billYear += Math.floor(billMonth / 12);
        billMonth = billMonth % 12;
      }

      const matchingMonth = forecastMonths.find(m => m.year === billYear && m.month === billMonth);
      if (matchingMonth) {
        matchingMonth.cardBills.push({
          txId: tx.id,
          cardId: card.id,
          description: `${tx.description} (${i + 1}/${installmentsNum})`,
          amount: installmentValue,
          cardName: card.name,
          date: tx.date,
          installments: installmentsNum,
          installmentNumber: i + 1
        });
      }
    }
  });

  // 3. Consolidar Projeção Financeira com Integridade de Caixa
  let runningBalance = currentTotalBalance;
  
  forecastMonths.forEach((m, idx) => {
    const totalInc = m.incomes.reduce((sum, item) => sum + item.amount, 0);
    const totalFixed = m.fixedExpenses.reduce((sum, item) => sum + item.amount, 0);
    const totalCards = m.cardBills.reduce((sum, item) => sum + item.amount, 0);

    // Contabilizar despesas e receitas variáveis em conta deste mês (débito, Pix, avulsos em conta)
    let variableAccountExpenses = 0;
    let variableAccountIncomes = 0;
    let pendingVariableAccountExpenses = 0;

    transactions.forEach(t => {
      const isCard = t.payment_method === 'card' || t.paymentMethod === 'card';
      if (isCard) return; // Cartões de crédito já consolidados em cardBills
      if (t.description && String(t.description).includes('[R:')) return; // Recorrências fixas já em fixedExpenses
      if (t.type === 'transfer') return;

      const txDate = new Date(t.date + 'T12:00:00');
      if (txDate.getFullYear() === m.year && txDate.getMonth() === m.month) {
        const amt = Math.abs(parseFloat(t.amount || 0));
        const isEff = t.is_effective === true || t.isEffective === true;
        if (t.type === 'income') {
          variableAccountIncomes += amt;
        } else {
          variableAccountExpenses += amt;
          if (!isEff) {
            pendingVariableAccountExpenses += amt;
          }
        }
      }
    });

    m.fixedExpensesTotal = totalFixed;
    m.cardsTotal = totalCards;
    m.variableExpenses = variableAccountExpenses;
    m.variableIncomes = variableAccountIncomes;

    m.totalIncomes = totalInc + variableAccountIncomes;
    m.totalExpenses = totalFixed + totalCards + variableAccountExpenses;
    m.netSurplus = m.totalIncomes - m.totalExpenses;
    
    // Na projeção de caixa (runningBalance):
    // No mês corrente (mês 0), as saídas já efetivadas já foram abatidas do currentTotalBalance.
    // Portanto, descontamos apenas saídas pendentes + cartões a quitar.
    const pendingFixedExpenses = m.fixedExpenses
      .filter(item => !item.alreadyDeductedFromBalance)
      .reduce((sum, item) => sum + item.amount, 0);

    const cashImpact = (idx === 0)
      ? (m.totalIncomes - (pendingFixedExpenses + totalCards + pendingVariableAccountExpenses))
      : m.netSurplus;

    runningBalance += cashImpact;
    m.projectedBalance = runningBalance;
  });

  return {
    currentBalance: currentTotalBalance,
    forecast: forecastMonths
  };
}

// ================= RENDERIZADORES =================

// 1. Sidebar (Saldos e Cartões)
function renderSidebar(totalBalance) {
  const accountsContainer = document.getElementById('sidebar-accounts');
  const totalBalanceContainer = document.getElementById('sidebar-total-balance');
  const cardsContainer = document.getElementById('sidebar-cards');

  // Contas
  accountsContainer.innerHTML = state.accounts.map(acc => `
    <div class="account-item">
      <div class="account-info">
        <span class="name">${acc.name}</span>
      </div>
      <span class="balance ${acc.balance >= 0 ? 'green-neon' : 'red-neon'}">
        ${formatCurrency(acc.balance)}
      </span>
    </div>
  `).join('');

  totalBalanceContainer.textContent = formatCurrency(totalBalance);
  totalBalanceContainer.className = `amount ${totalBalance >= 0 ? 'positive' : 'negative'}`;

  // Cartões
  cardsContainer.innerHTML = state.cards.map(card => {
    const acc = state.accounts.find(a => a.id === card.account_id || a.id === card.accountId);
    return `
      <div class="card-item">
        <div class="card-item-header">
          <span class="card-item-name">${card.name}</span>
          <i data-lucide="credit-card" class="purple-neon"></i>
        </div>
        <div class="card-details-row">
          <span>Fecha: Dia ${card.closing_day || card.closingDay}</span>
          <span>Vence: Dia ${card.due_day || card.dueDay}</span>
        </div>
        <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 6px; text-align: right;">
          Débito: ${acc ? acc.name : 'Nenhum'}
        </div>
      </div>
    `;
  }).join('');
}

// 2. Dashboard de Previsão de 6 Meses
function renderDashboard() {
  const cardsContainer = document.getElementById('forecast-cards-container');
  if (!state.forecast || state.forecast.length === 0) return;

  cardsContainer.innerHTML = state.forecast.map((m, idx) => {
    const isBalanceNegative = m.projectedBalance < 0;
    
    // Agrupar faturas por vencimento (Até dia 10 vs Pós dia 10)
    let amountUpTo10 = 0;
    let amountAfter10 = 0;
    
    m.cardBills.forEach(c => {
      const cardObj = state.cards.find(card => card.id === parseInt(c.cardId));
      const dueDay = cardObj ? (cardObj.due_day || cardObj.dueDay || 10) : 10;
      if (dueDay <= 10) {
        amountUpTo10 += parseFloat(c.amount || 0);
      } else {
        amountAfter10 += parseFloat(c.amount || 0);
      }
    });

    const subtotalsHtmlArr = [];
    if (amountUpTo10 > 0) {
      subtotalsHtmlArr.push(`
        <div style="font-size: 0.7rem; color: var(--text-dim); display: flex; justify-content: space-between; padding-left: 10px; margin-top: 1px; white-space: nowrap;">
          <span>• Até Dia 10:</span>
          <span>-${formatCurrency(amountUpTo10)}</span>
        </div>
      `);
    }
    if (amountAfter10 > 0) {
      subtotalsHtmlArr.push(`
        <div style="font-size: 0.7rem; color: var(--text-dim); display: flex; justify-content: space-between; padding-left: 10px; margin-top: 1px; white-space: nowrap;">
          <span>• Pós Dia 10:</span>
          <span>-${formatCurrency(amountAfter10)}</span>
        </div>
      `);
    }
    const subtotalsHtml = subtotalsHtmlArr.join('');

    const isSel = idx === (state.selectedMonthIdx || 0);
    return `
      <div class="forecast-card glass ${isBalanceNegative ? 'alert-deficit' : ''} ${isSel ? 'is-selected' : ''}" data-month-index="${idx}">
        <div class="forecast-month-label">
          <span>${m.label.toUpperCase()}</span>
          ${isSel ? '<span class="fy-badge fy-badge-ok" style="font-size:0.65rem;padding:1px 6px;">Ativo</span>' : ''}
        </div>
        <div class="forecast-values">
          <div class="forecast-val-row value-positive">
            <span>Receitas:</span>
            <span>${formatCurrency(m.totalIncomes)}</span>
          </div>
          <div class="forecast-val-row">
            <span>Contas:</span>
            <span class="red-neon">-${formatCurrency(m.fixedExpenses.reduce((sum, e) => sum + e.amount, 0))}</span>
          </div>
          <div class="forecast-val-row">
            <span>Cartões:</span>
            <span class="red-neon">-${formatCurrency(m.cardBills.reduce((sum, c) => sum + c.amount, 0))}</span>
          </div>
          ${(m.variableExpenses || 0) > 0 ? `
          <div class="forecast-val-row">
            <span>Débito/Pix:</span>
            <span class="red-neon">-${formatCurrency(m.variableExpenses)}</span>
          </div>` : ''}
          ${subtotalsHtml}
        </div>
        <div class="forecast-card-sobra">
          <span class="sobra-label">Sobra:</span>
          <span class="sobra-val ${m.netSurplus >= 0 ? 'green-neon' : 'red-neon'}">
            ${m.netSurplus >= 0 ? '+' : ''}${formatCurrency(m.netSurplus)}
          </span>
        </div>
        <div class="forecast-card-projected">
          <span>Projeção:</span>
          <span class="${m.projectedBalance >= 0 ? 'green-neon' : 'red-neon'}" style="font-weight:700;">${formatCurrency(m.projectedBalance)}</span>
        </div>
      </div>
    `;
  }).join('');

  // Adicionar eventos de clique nos cards de previsão para carregar detalhamento inline e sincronizar Bento Analytics
  const cards = document.querySelectorAll('.forecast-card');
  cards.forEach(card => {
    card.addEventListener('click', () => {
      const idx = parseInt(card.getAttribute('data-month-index'), 10);
      state.selectedMonthIdx = idx;
      cards.forEach((c, i) => c.classList.toggle('is-selected', i === idx));
      renderMonthlyDetail(state.forecast[idx]);
      if (typeof window.renderFernlyDashboardWidgets === 'function') {
        window.renderFernlyDashboardWidgets();
      }
    });
  });

  // Renderizar Gráfico, Diagnóstico e Tabela com isolamento estrito
  try { renderChart(); } catch (e) { console.warn('renderChart falhou:', e); }
  try { renderDiagnostic(); } catch (e) { console.warn('renderDiagnostic falhou:', e); }
  try { renderTransactionsTable(); } catch (e) { console.warn('renderTransactionsTable falhou:', e); }

  // Selecionar o mês ativo e atualizar módulos Fernly
  const activeIdx = Math.min(state.forecast.length - 1, Math.max(0, state.selectedMonthIdx || 0));
  if (cards[activeIdx]) {
    cards[activeIdx].classList.add('is-selected');
    try { renderMonthlyDetail(state.forecast[activeIdx]); } catch (e) { console.warn('renderMonthlyDetail falhou:', e); }
  }
  if (typeof window.renderFernlyViews === 'function') {
    try { window.renderFernlyViews(); } catch (e) { console.warn('renderFernlyViews falhou:', e); }
  }
}

// 3. Gráfico de Tendência (Desativado conforme solicitação do usuário)
function renderChart() {
  if (state.trendChart) {
    try { state.trendChart.destroy(); } catch (e) {}
    state.trendChart = null;
  }
}

// 4. Diagnóstico de Previsibilidade (Desativado conforme solicitação do usuário)
function renderDiagnostic() {
  // Desativado
}

// 5. Tabela de Lançamentos Recentes
function renderTransactionsTable() {
  const tbody = document.getElementById('transactions-tbody');
  const filterPaymentMethod = document.getElementById('tx-filter-payment-method').value;
  const filterCategory = document.getElementById('tx-filter-category').value;
  const filterMinVal = parseFloat(document.getElementById('tx-filter-min-val').value) || 0;
  const filterStartDate = document.getElementById('tx-filter-start-date').value;
  const filterEndDate = document.getElementById('tx-filter-end-date').value;

  // Preservar filtros na sessão
  try {
    sessionStorage.setItem('fm_tx_filters', JSON.stringify({
      paymentMethod: filterPaymentMethod,
      category: filterCategory,
      minVal: filterMinVal,
      startDate: filterStartDate,
      endDate: filterEndDate,
      limit: state.transactionsLimit || 25,
      page: state.transactionsPage || 1
    }));
  } catch (e) {}

  // Reset do checkbox "Selecionar Todos"
  const selectAllCb = document.getElementById('tx-select-all');
  if (selectAllCb) selectAllCb.checked = false;

  // Atualizar o dropdown de categorias se necessário
  const txFilterCategoryDropdown = document.getElementById('tx-filter-category');
  if (txFilterCategoryDropdown && state.categories && txFilterCategoryDropdown.options.length <= 1) {
    const selectedVal = txFilterCategoryDropdown.value;
    txFilterCategoryDropdown.innerHTML = '<option value="">Categoria</option>' +
      state.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    txFilterCategoryDropdown.value = selectedVal;
  }

  // Filtrar
  let filtered = state.transactions.filter(t => {
    let matchesPaymentMethod = true;
    if (filterPaymentMethod) {
      matchesPaymentMethod = (t.payment_method || t.paymentMethod) === filterPaymentMethod;
    }
    
    let matchesCategory = true;
    if (filterCategory) {
      matchesCategory = parseInt(t.category_id || t.categoryId) === parseInt(filterCategory);
    }
    
    let matchesMinVal = true;
    if (filterMinVal > 0) {
      matchesMinVal = parseFloat(t.amount || 0) >= filterMinVal;
    }
    
    let matchesDate = true;
    if (filterStartDate) {
      matchesDate = matchesDate && (t.date >= filterStartDate);
    }
    if (filterEndDate) {
      matchesDate = matchesDate && (t.date <= filterEndDate);
    }

    return matchesPaymentMethod && matchesCategory && matchesMinVal && matchesDate;
  });

  // Ordenação prioritária por data desc e ID desc (novos lançamentos do mesmo dia sempre no topo)
  filtered.sort((a, b) => {
    if (a.date !== b.date) return (b.date || '').localeCompare(a.date || '');
    return (b.id || 0) - (a.id || 0);
  });

  // Controlar Paginação com Limite Configurável
  if (!state.transactionsPage) {
    state.transactionsPage = 1;
  }
  
  const limit = state.transactionsLimit || 25;
  const totalItems = filtered.length;
  const totalPages = Math.ceil(totalItems / limit) || 1;
  
  if (state.transactionsPage > totalPages) {
    state.transactionsPage = totalPages;
  }
  if (state.transactionsPage < 1) {
    state.transactionsPage = 1;
  }
  
  const startIndex = (state.transactionsPage - 1) * limit;
  const endIndex = startIndex + limit;
  const paginatedList = filtered.slice(startIndex, endIndex);

  // Renderizar tabela com busca O(1) via hash maps
  if (paginatedList.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="10" style="padding: 0;">
          <div class="table-empty-state">
            <i data-lucide="search-x"></i>
            <h4>Nenhum lançamento encontrado</h4>
            <p>Nenhum registro corresponde aos filtros de data, valor, categoria ou pagamento.</p>
            <button class="btn btn-outline" onclick="clearTxFilters()" style="width: auto; padding: 8px 16px; font-size: 0.8rem;">
              <i data-lucide="rotate-ccw" style="width: 14px; height: 14px;"></i> Limpar Filtros
            </button>
          </div>
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = paginatedList.map(t => {
      const cat = state.lookupMaps.categories.get(t.category_id || t.categoryId);
      const tag = state.lookupMaps.tags.get(t.tag_id || t.tagId);
      const tagHtml = tag ? ` <span class="badge-tag">#${tag.name}</span>` : '';
      const usr = state.lookupMaps.users.get(t.user_id || t.userId);
      const whoLaunched = usr ? usr.name : 'Família';
      
      let pmLabel = '';
      const cardIdNum = t.card_id || t.cardId;
      const accIdNum = t.account_id || t.accountId;
      const destAccIdNum = t.destination_account_id || t.destinationAccountId;

      if (t.payment_method === 'card' || t.paymentMethod === 'card') {
        const card = state.lookupMaps.cards.get(cardIdNum);
        pmLabel = `<i data-lucide="credit-card" style="width: 14px; height: 14px; color: var(--neon-purple);"></i> ${card ? card.name : 'Cartão'}`;
      } else if (t.payment_method === 'transfer' || t.paymentMethod === 'transfer') {
        const originAcc = state.lookupMaps.accounts.get(accIdNum);
        const destAcc = state.lookupMaps.accounts.get(destAccIdNum);
        pmLabel = `<i data-lucide="shuffle" style="width: 14px; height: 14px; color: var(--neon-purple);"></i> ${originAcc ? originAcc.name : 'Origem'} ➔ ${destAcc ? destAcc.name : 'Destino'}`;
      } else {
        const acc = state.lookupMaps.accounts.get(accIdNum);
        pmLabel = `<i data-lucide="wallet" style="width: 14px; height: 14px; color: var(--neon-green);"></i> ${acc ? acc.name : 'Conta'}`;
      }

      const finalType = resolveTransactionType(t, cat);
      const isEffective = t.is_effective !== false;

      let valueHtml = '';
      if (finalType === 'transfer') {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-purple);">${formatCurrency(t.amount)}</span>`;
      } else if (finalType === 'income') {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-green);">+${formatCurrency(t.amount)}</span>`;
      } else {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-red);">-${formatCurrency(t.amount)}</span>`;
      }

      if (!isEffective) {
        valueHtml += ` <span class="badge-pending fy-inline-pending" title="Pendente de efetivação">Pend.</span>`;
      }

      const receiptHtml = t.receipt_url 
        ? `<button class="btn-receipt" onclick="viewReceipt(${t.id})" aria-label="Ver Comprovante" title="Ver Recibo" style="background: var(--fy-soft); border: 1px solid color-mix(in srgb, var(--fy-600) 35%, transparent); border-radius: 7px; width: 26px; height: 26px; cursor: pointer; color: var(--fy-mark); display: inline-flex; align-items: center; justify-content: center;">
             <i data-lucide="image" style="width: 13px; height: 13px;"></i>
           </button>` 
        : '<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>';

      const reconcileHtml = (!isEffective && t.payment_method !== 'card')
        ? `<button type="button" class="btn-reconcile-icon" onclick="reconcileTransaction(${t.id})" aria-label="Efetivar lançamento" title="Efetivar lançamento (atualizar saldo da conta agora)">
             <i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i>
           </button>`
        : '';

      const cleanDescText = cleanDescription(t.description);

      return `
        <tr>
          <td style="text-align: center;"><input type="checkbox" class="tx-select-row" value="${t.id}" aria-label="Selecionar lançamento" style="cursor: pointer; width: 15px; height: 15px;"></td>
          <td>${formatDate(t.date)}</td>
          <td style="font-weight: 500;"><span class="fy-cell-ellipsis" title="${escapeHtml(cleanDescText)}">${escapeHtml(cleanDescText)}</span>${tagHtml}</td>
          <td>
            <span class="badge-category" style="background-color: ${cat ? cat.color + '22' : 'var(--fy-soft)'}; color: ${cat ? cat.color : 'var(--fy-text)'}; border: 1px solid ${cat ? cat.color + '44' : 'color-mix(in srgb, var(--fy-600) 30%, transparent)'}">
              ${t.payment_method === 'transfer' ? 'Transferência' : (cat ? escapeHtml(cat.name) : 'Geral')}
            </span>
          </td>
          <td>${escapeHtml(whoLaunched)}</td>
          <td><span class="fy-cell-ellipsis-sm">${pmLabel}</span></td>
          <td style="text-align: center;">${t.installments > 1 ? `${t.installments}x` : 'À vista'}</td>
          <td style="text-align: right; white-space: nowrap;">${valueHtml}</td>
          <td style="text-align: center;">${receiptHtml}</td>
          <td style="text-align: center; white-space: nowrap;">
            <div class="fy-row-actions">
              ${reconcileHtml}
              <button type="button" class="btn-edit" onclick="editTransaction(${t.id})" aria-label="Editar lançamento" title="Alterar lançamento">
                <i data-lucide="edit-2" style="width: 14px; height: 14px;"></i>
              </button>
              <button type="button" class="btn-delete" onclick="deleteTransaction(${t.id})" aria-label="Excluir lançamento" title="Excluir lançamento">
                <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Renderizar controles de paginação acessíveis
  const paginationContainer = document.getElementById('tx-pagination-container');
  if (paginationContainer) {
    if (totalItems === 0) {
      paginationContainer.innerHTML = '';
    } else {
      paginationContainer.innerHTML = `
        <div class="page-size-selector">
          <span>Exibir:</span>
          <select aria-label="Quantidade de lançamentos por página" onchange="changeTxPageSize(this.value)">
            <option value="10" ${limit === 10 ? 'selected' : ''}>10 por página</option>
            <option value="25" ${limit === 25 ? 'selected' : ''}>25 por página</option>
            <option value="50" ${limit === 50 ? 'selected' : ''}>50 por página</option>
            <option value="100" ${limit === 100 ? 'selected' : ''}>100 por página</option>
          </select>
          <span style="margin-left: 8px; font-size: 0.82rem; color: var(--text-muted);">
            (${startIndex + 1} - ${Math.min(endIndex, totalItems)} de ${totalItems})
          </span>
        </div>
        <div style="display: flex; gap: 8px; align-items: center;" aria-label="Navegação de páginas">
          <button class="pagination-btn" 
                  aria-label="Página anterior"
                  onclick="changeTxPage(${state.transactionsPage - 1})" 
                  ${state.transactionsPage === 1 ? 'disabled' : ''}>
            <i data-lucide="chevron-left" style="width: 14px; height: 14px;"></i> Anterior
          </button>
          <span style="font-size: 0.85rem; color: #fff; font-weight: 500; padding: 0 10px;" aria-live="polite">
            ${state.transactionsPage} / ${totalPages}
          </span>
          <button class="pagination-btn" 
                  aria-label="Próxima página"
                  onclick="changeTxPage(${state.transactionsPage + 1})" 
                  ${state.transactionsPage === totalPages ? 'disabled' : ''}>
            Próxima <i data-lucide="chevron-right" style="width: 14px; height: 14px;"></i>
          </button>
        </div>
      `;
    }
  }

  lucide.createIcons();
}

// 6. Preencher Selects
function renderNewTxFormFields() {
  const catSelect = document.getElementById('tx-category');
  const cardSelect = document.getElementById('tx-card');
  const accSelect = document.getElementById('tx-account');
  const destAccSelect = document.getElementById('tx-destination-account');

  if (catSelect) {
    catSelect.innerHTML = `<option value="" disabled selected>Escolha uma categoria</option>` + 
      state.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  }

  if (cardSelect) {
    cardSelect.innerHTML = `<option value="" disabled selected>Escolha o cartão</option>` + 
      state.cards.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  }

  if (accSelect) {
    accSelect.innerHTML = `<option value="" disabled selected>Escolha a conta</option>` + 
      state.accounts.map(a => `<option value="${a.id}">${a.name}</option>`).join('');
  }

  if (destAccSelect) {
    destAccSelect.innerHTML = `<option value="" disabled selected>Escolha a conta de destino</option>` + 
      state.accounts.map(a => `<option value="${a.id}">${a.name}</option>`).join('');
  }

  const tagSelect = document.getElementById('tx-tag');
  if (tagSelect) {
    tagSelect.innerHTML = `<option value="">Sem Tag</option>` + 
      state.tags.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  }
}

// 7. Detalhamento Inline Mensal
window.toggleCategoryDrawer = function(catId, btn) {
  const drawer = document.getElementById(`category-drawer-${catId}`);
  if (!drawer) return;
  const isHidden = drawer.classList.contains('hide');
  drawer.classList.toggle('hide');
  if (btn) {
    const icon = btn.querySelector('svg') || btn.querySelector('i');
    if (icon) {
      icon.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
    }
  }
};

function renderMonthlyDetail(monthData) {
  const detailContainer = document.getElementById('inline-month-detail');
  if (!detailContainer) return;

  document.getElementById('inline-month-title').textContent = `Detalhamento Projeção - ${monthData.label.toUpperCase()}`;
  
  // Calcular despesas variáveis em conta do mês (ex: Pix pontual, débito avulso que não é recorrência [R:ID])
  let variableAccountExpensesTotal = 0;
  state.transactions.forEach(t => {
    const isAccount = t.payment_method === 'account' || t.paymentMethod === 'account';
    if (!isAccount) return;
    if (t.description && t.description.includes('[R:')) return; // Recorrência fixa já processada no Bloco A
    
    const cat = state.lookupMaps.categories.get(t.category_id || t.categoryId);
    const finalType = resolveTransactionType(t, cat);
    if (finalType !== 'expense') return;

    const txDate = new Date(t.date + 'T12:00:00');
    if (txDate.getFullYear() === monthData.year && txDate.getMonth() === monthData.month) {
      variableAccountExpensesTotal += Math.abs(parseFloat(t.amount));
    }
  });

  const totalCards = monthData.cardBills.reduce((sum, c) => sum + c.amount, 0);
  const totalFixed = monthData.fixedExpenses.reduce((sum, e) => sum + e.amount, 0);
  const totalExpenses = totalFixed + totalCards + variableAccountExpensesTotal;
  
  const incEl = document.getElementById('inline-total-income');
  if (incEl) incEl.textContent = formatCurrency(monthData.totalIncomes);
  const expEl = document.getElementById('inline-total-expense');
  if (expEl) expEl.textContent = `-${formatCurrency(totalExpenses)}`;
  
  const surplusElement = document.getElementById('inline-total-surplus');
  if (surplusElement) {
    surplusElement.textContent = `${monthData.netSurplus >= 0 ? '+' : ''}${formatCurrency(monthData.netSurplus)}`;
    surplusElement.className = monthData.netSurplus >= 0 ? 'green-neon' : 'red-neon';
  }

  // 1. Resumo do Mapa de Despesas por Categoria (EXCLUSIVO para despesas - NUNCA incluir receitas)
  const categorySums = {};
  const categoryItemsMap = {};
  state.categories.forEach(c => {
    categorySums[c.id] = 0;
    categoryItemsMap[c.id] = [];
  });

  // A) Despesas Fixas do mês (apenas tipo expense) - UNICIDADE GARANTIDA
  monthData.fixedExpenses.forEach(e => {
    const dbFixed = state.fixedItems.find(f => f.id === e.id);
    if (dbFixed && (dbFixed.type === 'expense' || !dbFixed.type) && (dbFixed.category_id || dbFixed.categoryId)) {
      const catId = dbFixed.category_id || dbFixed.categoryId;
      
      // Localizar se existe transação física correspondente no mês
      const matchingTx = state.transactions.find(t => {
        if (!t.description || !t.description.includes(`[R:${e.id}]`)) return false;
        const txDate = new Date(t.date + 'T12:00:00');
        return txDate.getFullYear() === monthData.year && txDate.getMonth() === monthData.month;
      });

      const amt = matchingTx ? Math.abs(parseFloat(matchingTx.amount)) : Math.abs(parseFloat(e.amount));
      const isPaid = matchingTx ? (matchingTx.is_effective === true || matchingTx.isEffective === true) : (e.isEffective === true);

      categorySums[catId] = (categorySums[catId] || 0) + amt;
      if (!categoryItemsMap[catId]) categoryItemsMap[catId] = [];
      categoryItemsMap[catId].push({
        description: cleanDescription(dbFixed.name || e.name || e.description || 'Despesa Fixa'),
        amount: amt,
        source: isPaid ? 'Fixa Paga' : 'Fixa Prevista',
        isEffective: isPaid
      });
    }
  });

  // B) Faturas de Cartão do mês (sempre são despesas; bloquear se transação vinculada for receita)
  monthData.cardBills.forEach(b => {
    const tx = state.transactions.find(t => t.id === b.txId);
    if (tx && tx.type === 'income') return; // Exclusão estrita de receitas
    if (tx && (tx.category_id || tx.categoryId)) {
      const catId = tx.category_id || tx.categoryId;
      const amt = Math.abs(parseFloat(b.amount));
      categorySums[catId] = (categorySums[catId] || 0) + amt;
      if (!categoryItemsMap[catId]) categoryItemsMap[catId] = [];
      categoryItemsMap[catId].push({
        description: cleanDescription(tx.description || b.description || 'Fatura de Cartão'),
        amount: amt,
        source: 'Cartão'
      });
    }
  });

  // C) Transações em Conta do mês: APENAS DESPESAS VARIÁVEIS (despesas fixas recorrentes [R:ID] já contempladas no Bloco A)
  state.transactions.forEach(t => {
    const catIdNum = t.category_id || t.categoryId;
    const isAccount = t.payment_method === 'account' || t.paymentMethod === 'account';
    if (!isAccount || !catIdNum) return;

    // Se for uma despesa recorrente [R:ID], IGNORAR para evitar duplicação contábil
    if (t.description && t.description.includes('[R:')) return;

    const cat = state.lookupMaps.categories.get(catIdNum);
    const finalType = resolveTransactionType(t, cat);
    
    // Assegurar que é estritamente uma despesa (afinal é um mapa de despesa e não de receita)
    if (finalType !== 'expense') return;

    const txDate = new Date(t.date + 'T12:00:00');
    if (txDate.getFullYear() === monthData.year && txDate.getMonth() === monthData.month) {
      const amt = Math.abs(parseFloat(t.amount));
      categorySums[catIdNum] = (categorySums[catIdNum] || 0) + amt;
      if (!categoryItemsMap[catIdNum]) categoryItemsMap[catIdNum] = [];
      categoryItemsMap[catIdNum].push({
        description: cleanDescription(t.description || 'Lançamento em Conta'),
        amount: amt,
        source: 'Conta'
      });
    }
  });

  const totalRevenue = monthData.totalIncomes || 0;
  const spentCategories = state.categories.map(c => {
    const spent = categorySums[c.id] || 0;
    const items = categoryItemsMap[c.id] || [];
    items.sort((a, b) => b.amount - a.amount);
    const pctOfRevenue = totalRevenue > 0 ? (spent / totalRevenue) * 100 : 0;
    const pctOfExpenses = totalExpenses > 0 ? (spent / totalExpenses) * 100 : 0;
    return {
      ...c,
      spent,
      items,
      pctOfRevenue,
      pctOfExpenses
    };
  }).filter(c => c.spent > 0);

  spentCategories.sort((a, b) => b.spent - a.spent);

  const maxSpent = spentCategories.length > 0 ? Math.max(...spentCategories.map(c => c.spent)) : 1;

  const categoryBreakdownContainer = document.getElementById('inline-category-breakdown');
  if (spentCategories.length === 0) {
    categoryBreakdownContainer.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.9rem; padding: 15px 0;">Nenhuma despesa categorizada neste mês.</div>`;
  } else {
    categoryBreakdownContainer.innerHTML = spentCategories.map((c, idx) => {
      const barWidth = Math.min(100, Math.max(4, (c.spent / maxSpent) * 100));
      const shadePct = Math.max(52, 96 - (idx * 8));
      const barBg = `color-mix(in srgb, var(--fy-a) ${shadePct}%, var(--fy-400))`;
      const revenueBadgeText = totalRevenue > 0 
        ? `${c.pctOfRevenue.toFixed(1)}% da receita`
        : `${c.pctOfExpenses.toFixed(1)}% das despesas`;

      const itemsRows = c.items.map(it => {
        let badgeClass = 'badge-src-default';
        if (it.source === 'Fixa Paga') badgeClass = 'badge-src-paid';
        else if (it.source === 'Fixa Prevista') badgeClass = 'badge-src-pending';
        else if (it.source === 'Cartão') badgeClass = 'badge-src-card';
        else if (it.source === 'Conta') badgeClass = 'badge-src-account';

        return `
        <div class="category-drawer-row">
          <div class="category-drawer-info">
            <span class="category-drawer-source-badge ${badgeClass}">${escapeHtml(it.source)}</span>
            <span class="category-drawer-desc">${escapeHtml(it.description)}</span>
          </div>
          <span class="red-neon" style="font-weight: 600; font-size: 0.8rem; font-feature-settings: 'tnum';">-${formatCurrency(it.amount)}</span>
        </div>
        `;
      }).join('');

      return `
        <div class="category-progress-item">
          <div class="category-progress-labels">
            <span style="font-weight: 500; display: flex; align-items: center; gap: 8px;">
              <i data-lucide="${escapeHtml(c.icon || 'tag')}" class="fy-cat-theme-icon" style="width: 15px; height: 15px; color: var(--fy-mark);"></i>
              <span>${escapeHtml(c.name)}</span>
              <button type="button" class="category-expand-btn" onclick="window.toggleCategoryDrawer('${c.id}', this)" title="Ver despesas deste indicador">
                <i data-lucide="chevron-down" style="width: 13px; height: 13px; transition: transform 0.2s ease;"></i>
              </button>
            </span>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="apple-revenue-badge" title="Representação sobre o total da receita mensal">${revenueBadgeText}</span>
              <span class="red-neon" style="font-weight: 600; font-feature-settings: 'tnum';">${formatCurrency(c.spent)}</span>
            </div>
          </div>
          <div class="category-progress-bar-bg">
            <div class="category-progress-bar-fill fy-theme-bar" style="width: ${barWidth}%; background: ${barBg};"></div>
          </div>
          <div id="category-drawer-${c.id}" class="category-drawer hide">
            ${itemsRows || '<div style="padding: 6px; font-size: 0.8rem; color: var(--text-muted);">Sem itens listados.</div>'}
          </div>
        </div>
      `;
    }).join('');
  }

  // 2. Preencher faturas de cartões (Agrupadas e Conciliáveis)
  const cardsTbody = document.getElementById('inline-cards-tbody');
  if (monthData.cardBills.length === 0) {
    cardsTbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Sem faturas neste mês.</td></tr>`;
  } else {
    // Identificar quais cartões têm faturas no mês selecionado
    const cardIds = [...new Set(monthData.cardBills.map(b => b.cardId))];
    const billsToRender = [];

    cardIds.forEach(cardId => {
      const cardIdNum = parseInt(cardId);
      const card = state.cards.find(c => c.id === cardIdNum);
      const cardName = card ? card.name : 'Cartão';
      
      // 1. Verificar se a fatura do mês selecionado está paga
      const isPaidThisMonth = state.paidCardBills.some(pb => 
        parseInt(pb.card_id) === cardIdNum && 
        parseInt(pb.year) === parseInt(monthData.year) && 
        parseInt(pb.month) === parseInt(monthData.month)
      );
      
      if (isPaidThisMonth) {
        // A) Achar a primeira fatura PENDENTE futura no forecast
        let foundUnpaid = false;
        let targetYear = monthData.year;
        let targetMonth = monthData.month;
        let currentMonthIndex = state.forecast.findIndex(m => m.year === targetYear && m.month === targetMonth);
        
        while (currentMonthIndex !== -1 && currentMonthIndex < state.forecast.length) {
          const forecastMonth = state.forecast[currentMonthIndex];
          const isPaidInForecastMonth = state.paidCardBills.some(pb => 
            parseInt(pb.card_id) === cardIdNum && 
            parseInt(pb.year) === parseInt(forecastMonth.year) && 
            parseInt(pb.month) === parseInt(forecastMonth.month)
          );
          
          if (!isPaidInForecastMonth) {
            const billsInMonth = forecastMonth.cardBills.filter(cb => parseInt(cb.cardId) === cardIdNum);
            billsToRender.push({
              cardId: cardIdNum,
              cardName: cardName,
              totalAmount: billsInMonth.reduce((sum, item) => sum + parseFloat(item.amount), 0),
              items: billsInMonth,
              year: forecastMonth.year,
              month: forecastMonth.month,
              isPaid: false,
              isFaded: false
            });
            foundUnpaid = true;
            break;
          }
          currentMonthIndex++;
        }
        
        // Se todas do forecast estiverem pagas, colocamos a última do forecast como paga
        if (!foundUnpaid) {
          const lastForecastMonth = state.forecast[state.forecast.length - 1];
          const billsInLastMonth = lastForecastMonth.cardBills.filter(cb => parseInt(cb.cardId) === cardIdNum);
          billsToRender.push({
            cardId: cardIdNum,
            cardName: cardName,
            totalAmount: billsInLastMonth.reduce((sum, item) => sum + parseFloat(item.amount), 0),
            items: billsInLastMonth,
            year: lastForecastMonth.year,
            month: lastForecastMonth.month,
            isPaid: true,
            isFaded: false
          });
        }
        
        // B) Adicionar a fatura PAGA do mês selecionado como item cinza (faded) abaixo
        const paidBillsInSelectedMonth = monthData.cardBills.filter(cb => parseInt(cb.cardId) === cardIdNum);
        billsToRender.push({
          cardId: cardIdNum,
          cardName: cardName,
          totalAmount: paidBillsInSelectedMonth.reduce((sum, item) => sum + parseFloat(item.amount), 0),
          items: paidBillsInSelectedMonth,
          year: monthData.year,
          month: monthData.month,
          isPaid: true,
          isFaded: true
        });
        
      } else {
        // Se NÃO está paga no mês selecionado, renderiza apenas ela normalmente
        const billsInSelectedMonth = monthData.cardBills.filter(cb => parseInt(cb.cardId) === cardIdNum);
        billsToRender.push({
          cardId: cardIdNum,
          cardName: cardName,
          totalAmount: billsInSelectedMonth.reduce((sum, item) => sum + parseFloat(item.amount), 0),
          items: billsInSelectedMonth,
          year: monthData.year,
          month: monthData.month,
          isPaid: false,
          isFaded: false
        });
      }
    });

    cardsTbody.innerHTML = billsToRender.map(b => {
      const card = state.cards.find(c => c.id === parseInt(b.cardId));
      const dueDay = card ? (card.due_day || card.dueDay || 10) : 10;
      const monthNumStr = String(b.month + 1).padStart(2, '0');
      const dueDayText = `${String(dueDay).padStart(2, '0')}/${monthNumStr}`;
      
      const statusBadge = b.isPaid 
        ? `<span class="badge-category" style="background: rgba(57, 255, 20, 0.1); color: var(--neon-green); border: 1px solid rgba(57, 255, 20, 0.2);">Pago</span>`
        : `<span class="badge-pending">Pendente</span>`;

      const actionButton = b.isPaid 
        ? `<span style="color: var(--text-muted); font-size: 0.8rem;"><i data-lucide="check-circle" style="width: 14px; height: 14px; color: var(--neon-green); vertical-align: middle;"></i></span>`
        : `<button class="btn-reconcile" onclick="payCardBill(${b.cardId}, ${b.year}, ${b.month}, ${b.totalAmount})" title="Efetivar Pagamento da Fatura">
             <i data-lucide="credit-card" style="width: 12px; height: 12px;"></i> Efetivar Fatura
           </button>`;

      const isExpandedKey = `${b.cardId}-${b.month}`;
      const isExpanded = state.expandedCardBills && state.expandedCardBills.has(isExpandedKey);
      const expandBtnHtml = `
        <button class="btn-expand-bill" id="btn-expand-${b.cardId}-${b.month}" onclick="toggleBillDetails('${b.cardId}-${b.month}')" title="Expandir/recolher compras da fatura">
          <i data-lucide="${isExpanded ? 'minus-circle' : 'plus-circle'}" style="width: 12px; height: 12px;"></i> 
          ${isExpanded ? 'Recolher' : 'Ver Lançamentos'}
        </button>
      `;

      const itemsTableRows = b.items.map(item => {
        const itemDate = item.date ? formatDate(item.date) : '-';
        const itemVal = formatCurrency(item.amount);
        let itemActions = '';

        if (item.txId) {
          itemActions = `
            <div style="display: flex; gap: 8px; justify-content: flex-end;">
              <button class="btn-edit" onclick="editTransaction(${item.txId})" title="Alterar compra" style="padding: 2px; width: auto; height: auto;">
                <i data-lucide="edit-2" style="width: 13px; height: 13px;"></i>
              </button>
              <button class="btn-delete" onclick="deleteTransaction(${item.txId})" title="Remover compra" style="padding: 2px; width: auto; height: auto;">
                <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
              </button>
            </div>
          `;
        } else {
          itemActions = `<span style="color: var(--text-muted); font-size: 0.72rem; font-style: italic;">Recorrência</span>`;
        }

        return `
          <tr style="border-bottom: 1px solid rgba(255,255,255,0.02);">
            <td style="padding: 6px 4px;">${itemDate}</td>
            <td style="padding: 6px 4px; font-weight: 500;">${item.description}</td>
            <td style="padding: 6px 4px; color: var(--neon-red); font-weight: 600;">-${itemVal}</td>
            <td style="padding: 6px 4px; text-align: right;">${itemActions}</td>
          </tr>
        `;
      }).join('');

      const rowStyle = b.isFaded ? 'style="opacity: 0.45; filter: grayscale(0.85); background: rgba(255, 255, 255, 0.005);"' : '';
      const detailsRowStyle = b.isFaded ? 'style="background: rgba(255, 255, 255, 0.01); opacity: 0.55; filter: grayscale(0.85);"' : 'style="background: rgba(255, 255, 255, 0.015);"';

      return `
        <tr ${rowStyle}>
          <td style="font-weight: 500;">
            <div style="display: flex; flex-direction: column;">
              <span>${b.cardName}</span>
              ${expandBtnHtml}
            </div>
          </td>
          <td>${dueDayText} ${statusBadge}</td>
          <td class="red-neon" style="font-weight: 600; white-space: nowrap;">-${formatCurrency(b.totalAmount)}</td>
          <td>${actionButton}</td>
        </tr>
        <tr id="details-card-${b.cardId}-${b.month}" class="${isExpanded ? '' : 'hide'}" ${detailsRowStyle}>
          <td colspan="4" style="padding: 8px 12px;">
            <div style="border-left: 2px solid var(--neon-purple); padding-left: 12px; margin: 4px 0;">
              <table style="width: 100%; border-collapse: collapse; font-size: 0.78rem;">
                <thead>
                  <tr style="border-bottom: 1px solid rgba(255,255,255,0.08);">
                    <th style="padding: 4px; font-weight: 500; color: var(--text-muted); width: 20%; border-bottom: none;">Data</th>
                    <th style="padding: 4px; font-weight: 500; color: var(--text-muted); width: 45%; border-bottom: none;">Descrição</th>
                    <th style="padding: 4px; font-weight: 500; color: var(--text-muted); width: 20%; border-bottom: none;">Valor</th>
                    <th style="padding: 4px; font-weight: 500; color: var(--text-muted); width: 15%; text-align: right; border-bottom: none;">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  ${itemsTableRows}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // 3. Preencher itens fixos
  const fixedTbody = document.getElementById('inline-fixed-tbody');
  const allFixed = [
    ...monthData.incomes.map(i => ({ ...i, type: 'income' })),
    ...monthData.fixedExpenses.map(e => ({ ...e, type: 'expense' }))
  ];

  if (allFixed.length === 0) {
    fixedTbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--text-muted);">Sem lançamentos recorrentes.</td></tr>`;
  } else {
    fixedTbody.innerHTML = allFixed.map(f => {
      const catIdNum = f.category_id || f.categoryId;
      const cat = state.categories.find(c => c.id === catIdNum);
      const catBadge = cat ? `<span class="badge-category" style="background-color: ${cat.color}22; color: ${cat.color}; border: 1px solid ${cat.color}44;">${cat.name}</span>` : '<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>';
      
      // Encontrar transação correspondente a esta recorrência no mês da projeção
      const txForRecurrence = state.transactions.find(t => {
        if (!t.description.includes(`[R:${f.id}]`)) return false;
        const txDate = new Date(t.date + 'T12:00:00');
        return txDate.getFullYear() === monthData.year && txDate.getMonth() === monthData.month;
      });

      const isEffective = txForRecurrence ? (txForRecurrence.is_effective !== false) : false;

      let effIconHtml = '';
      if (isEffective) {
        effIconHtml = `<span class="fy-eff-done-icon" title="Efetivado neste mês" aria-label="Efetivado"><i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i></span>`;
      } else if (txForRecurrence) {
        effIconHtml = `<button type="button" class="btn-reconcile-icon" onclick="reconcileTransaction(${txForRecurrence.id})" title="Efetivar lançamento e atualizar saldo da conta" aria-label="Efetivar lançamento">
                         <i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i>
                       </button>`;
      } else {
        effIconHtml = `<button type="button" class="btn-reconcile-icon" onclick="reconcileRecurrence(${f.id}, ${monthData.year}, ${monthData.month})" title="Efetivar recorrência e atualizar saldo da conta" aria-label="Efetivar recorrência">
                         <i data-lucide="check-circle-2" style="width: 15px; height: 15px;"></i>
                       </button>`;
      }

      const fullFixed = (state.fixedItems || []).find(item => Number(item.id) === Number(f.id)) || f;
      const sourceBadgeHtml = typeof window.getFixedSourceBadgeHtml === 'function'
        ? window.getFixedSourceBadgeHtml(fullFixed)
        : '<span class="fy-badge fy-badge-neutral">Conta</span>';
      const durBadgeHtml = typeof window.getFixedDurationInfo === 'function'
        ? window.getFixedDurationInfo(fullFixed, monthData.year, monthData.month).badgeHtml
        : '<span class="fy-badge fy-badge-neutral">∞ Contínua</span>';

      return `
        <tr>
          <td style="font-weight: 500;">${escapeHtml(cleanDescription(f.description))}</td>
          <td>Dia ${f.dayOfMonth}</td>
          <td>${sourceBadgeHtml}</td>
          <td>${durBadgeHtml}</td>
          <td>
            <span class="fy-badge ${f.type === 'income' ? 'fy-badge-ok' : 'fy-badge-rose'}">
              ${f.type === 'income' ? 'Receita' : 'Despesa'}
            </span>
          </td>
          <td class="${f.type === 'income' ? 'green-neon' : 'red-neon'}" style="font-weight: 600; white-space: nowrap; font-size: 0.85rem;">
            ${f.type === 'income' ? '+' : '-'}${formatCurrency(f.amount)}
            <button type="button" onclick="promptQuickEditFixed(${f.id}, ${f.amount}, '${escapeHtml(f.description).replace(/'/g, '&#39;')}', ${monthData.year}, ${monthData.month})" title="Ajustar valor rápido desta conta fixa" style="background: transparent; border: none; cursor: pointer; color: var(--text-muted); padding: 0 4px; font-size: 0.8rem; display: inline-flex; align-items: center;">
              <i data-lucide="sliders-horizontal" style="width: 12px; height: 12px;"></i>
            </button>
          </td>
          <td style="text-align: center; white-space: nowrap;">
            <div class="fy-row-actions">
              ${effIconHtml}
              <button type="button" class="btn-edit" onclick="editFixed(${f.id})" title="Editar conta fixa" aria-label="Editar conta fixa">
                <i data-lucide="edit-2" style="width: 14px; height: 14px;"></i>
              </button>
              <button type="button" class="btn-delete" onclick="deleteFixed(${f.id})" title="Excluir conta fixa" aria-label="Excluir conta fixa">
                <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  lucide.createIcons();
}

async function promptQuickEditFixed(id, currentAmount, desc, refYear = null, refMonth = null) {
  const overlay = document.createElement('div');
  overlay.className = 'glass-modal-overlay';
  overlay.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.65); backdrop-filter: blur(6px); z-index: 999999; display: flex; align-items: center; justify-content: center;';
  
  overlay.innerHTML = `
    <div class="liquid-glass" style="width: 90%; max-width: 380px; padding: 20px; border-radius: 18px; color: var(--fy-fg); box-sizing: border-box; text-align: left; background: var(--fy-card); border: 1px solid var(--fy-border);">
      <h3 style="margin-top: 0; margin-bottom: 8px; font-size: 1.05rem; font-weight: 700; color: var(--fy-fg);">Editar Valor</h3>
      <p style="font-size: 0.84rem; color: var(--fy-fg-muted); margin-bottom: 12px;">Alterar valor para: <strong style="color: var(--fy-fg);">${escapeHtml(cleanDescription(desc))}</strong></p>
      <div class="form-group" style="margin-bottom: 14px;">
        <label style="display: block; font-size: 0.78rem; font-weight: 600; margin-bottom: 5px; color: var(--fy-fg-muted);">Novo Valor (R$):</label>
        <input type="number" step="0.01" id="quick-edit-amount-input" value="${currentAmount}" style="width: 100%; padding: 9px 10px; border-radius: 10px; font-size: 0.98rem; box-sizing: border-box; outline: none;">
      </div>
      <div style="display: flex; gap: 10px; justify-content: flex-end;">
        <button id="quick-edit-cancel-btn" class="btn btn-outline" style="padding: 7px 14px; font-size: 0.82rem; cursor: pointer;">Cancelar</button>
        <button id="quick-edit-confirm-btn" class="btn btn-primary" style="padding: 7px 14px; font-size: 0.82rem; cursor: pointer;">Salvar</button>
      </div>
    </div>
  `;
  
  document.body.appendChild(overlay);
  const input = overlay.querySelector('#quick-edit-amount-input');
  if (input) {
    input.focus();
    input.select();
  }
  
  overlay.querySelector('#quick-edit-cancel-btn').onclick = () => {
    document.body.removeChild(overlay);
  };
  
  overlay.querySelector('#quick-edit-confirm-btn').onclick = async () => {
    const val = parseFloat(input.value);
    document.body.removeChild(overlay);
    if (isNaN(val) || val <= 0) return;
    
    beginMutation();
    try {
      const { error: fixErr } = await state.supabase.from('fixed_items').update({ amount: val }).eq('id', id);
      if (fixErr) throw fixErr;

      const recurrenceTag = `[R:${id}]`;
      const today = new Date();
      const targetYear = refYear !== null ? Number(refYear) : today.getFullYear();
      const targetMonth = refMonth !== null ? Number(refMonth) : today.getMonth();

      const pendingTx = (state.transactions || []).find(t => {
        if (!t.description || !t.description.includes(recurrenceTag)) return false;
        if (t.is_effective === true || t.isEffective === true) return false;
        const txDate = new Date(t.date + 'T12:00:00');
        return txDate.getFullYear() === targetYear && txDate.getMonth() === targetMonth;
      });

      if (pendingTx) {
        const { error: txErr } = await state.supabase.from('transactions').update({ amount: val }).eq('id', pendingTx.id);
        if (txErr) throw txErr;
      }

      await loadAllData();
      showBgJobToast('Valor atualizado e salvo!', 2500, true);
    } catch (err) {
      console.error('Erro ao atualizar valor fixo:', err);
      alert('Erro ao salvar novo valor: ' + err.message);
    } finally {
      endMutation();
    }
  };
}
window.promptQuickEditFixed = promptQuickEditFixed;

// 8. Tabelas e Forms Administrativos
function renderAdminTables() {
  state.accounts = state.accounts || [];
  state.cards = state.cards || [];
  state.categories = state.categories || [];
  state.tags = state.tags || [];
  state.fixedItems = state.fixedItems || [];
  state.users = state.users || [];
  state.backups = state.backups || [];

  // Contas
  try {
    const accountsTbody = document.getElementById('admin-accounts-tbody');
    if (accountsTbody) {
      if (state.accounts.length === 0) {
        accountsTbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhuma conta bancária cadastrada.</td></tr>`;
      } else {
        accountsTbody.innerHTML = state.accounts.map(a => `
          <tr>
            <td>${a.name}</td>
            <td class="green-neon" style="font-weight: 600;">${formatCurrency(a.balance)}</td>
            <td>
              <button class="btn-edit" onclick="editAccount(${a.id})" aria-label="Editar conta ${a.name}" title="Editar"><i data-lucide="edit-3" style="width: 16px; height: 16px;"></i></button>
              <button class="btn-delete" onclick="deleteAccount(${a.id})" aria-label="Excluir conta ${a.name}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
            </td>
          </tr>
        `).join('');
      }
    }

    const cardAccSelect = document.getElementById('card-account');
    if (cardAccSelect) {
      cardAccSelect.innerHTML = `<option value="" disabled selected>Escolha a conta vinculada</option>` + 
        state.accounts.map(a => `<option value="${a.id}">${a.name}</option>`).join('');
    }
  } catch (err) {
    console.error('Erro ao renderizar contas na administração:', err);
  }

  // Cartões
  try {
    const cardsTbody = document.getElementById('admin-cards-tbody');
    if (cardsTbody) {
      if (state.cards.length === 0) {
        cardsTbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhum cartão de crédito cadastrado.</td></tr>`;
      } else {
        cardsTbody.innerHTML = state.cards.map(c => {
          const accIdNum = c.account_id || c.accountId;
          const acc = state.lookupMaps.accounts.get(accIdNum);
          const limitNum = parseFloat(c.credit_limit || 0);
          return `
            <tr>
              <td style="font-weight: 500;">${c.name}</td>
              <td>Dia ${c.closing_day || c.closingDay}</td>
              <td>Dia ${c.due_day || c.dueDay}</td>
              <td class="tabular-nums">${limitNum > 0 ? formatCurrency(limitNum) : '<span style="color:var(--text-muted);">Não definido</span>'}</td>
              <td>${acc ? acc.name : 'Desconhecida'}</td>
              <td>
                <button class="btn-edit" onclick="editCard(${c.id})" aria-label="Editar cartão ${c.name}" title="Editar"><i data-lucide="edit-3" style="width: 16px; height: 16px;"></i></button>
                <button class="btn-delete" onclick="deleteCard(${c.id})" aria-label="Excluir cartão ${c.name}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
              </td>
            </tr>
          `;
        }).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao renderizar cartões na administração:', err);
  }

  // Origem Recorrente e Categoria Recorrente Selects
  try {
    const fixedSourceSelect = document.getElementById('fixed-payment-source');
    if (fixedSourceSelect) {
      const optgroupAccounts = document.getElementById('fixed-optgroup-accounts');
      const optgroupCards = document.getElementById('fixed-optgroup-cards');
      if (optgroupAccounts && optgroupCards) {
        optgroupAccounts.innerHTML = state.accounts.map(a => `<option value="account-${a.id}">${a.name}</option>`).join('');
        optgroupCards.innerHTML = state.cards.map(c => `<option value="card-${c.id}">${c.name}</option>`).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao preencher seletor de origem recorrente:', err);
  }

  try {
    const fixedCatSelect = document.getElementById('fixed-category');
    if (fixedCatSelect) {
      fixedCatSelect.innerHTML = `<option value="">Sem Categoria (Receitas)</option>` + 
        state.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    }
  } catch (err) {
    console.error('Erro ao preencher seletor de categoria recorrente:', err);
  }

  try {
    const fixedTagSelect = document.getElementById('fixed-tag');
    if (fixedTagSelect) {
      fixedTagSelect.innerHTML = `<option value="">Sem Tag</option>` + 
        state.tags.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
    }
  } catch (err) {
    console.error('Erro ao preencher seletor de tag recorrente:', err);
  }

  // Itens Fixos
  try {
    const fixedTbody = document.getElementById('admin-fixed-tbody');
    const masterCb = document.getElementById('admin-fixed-select-all');
    if (masterCb) masterCb.checked = false;
    if (fixedTbody) {
      if (state.fixedItems.length === 0) {
        fixedTbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhum item fixo cadastrado.</td></tr>`;
      } else {
        const nowRef = new Date();
        fixedTbody.innerHTML = state.fixedItems.map(f => {
          const catIdNum = f.category_id || f.categoryId;
          const cat = state.lookupMaps.categories.get(catIdNum);
          const catBadge = cat ? `<span class="badge-category" style="background-color: ${cat.color}22; color: ${cat.color}; border: 1px solid ${cat.color}44;">${escapeHtml(cat.name)}</span>` : '<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>';
          
          const sourceLabel = typeof window.getFixedSourceBadgeHtml === 'function'
            ? window.getFixedSourceBadgeHtml(f)
            : 'Desconhecida';
          const durLabel = typeof window.getFixedDurationInfo === 'function'
            ? window.getFixedDurationInfo(f, nowRef.getFullYear(), nowRef.getMonth()).badgeHtml
            : '<span class="fy-badge fy-badge-neutral">∞ Contínua</span>';

          return `
            <tr>
              <td style="text-align: center;">
                <input type="checkbox" class="fixed-select-row" data-scope="admin" value="${f.id}" onchange="updateBulkFixedToolbar('admin')" aria-label="Selecionar ${escapeHtml(f.description)}" style="cursor: pointer; width: 15px; height: 15px;">
              </td>
              <td style="font-weight: 500;">${escapeHtml(f.description)}</td>
              <td class="tabular-nums">${formatCurrency(f.amount)}</td>
              <td>Dia ${f.day_of_month || f.dayOfMonth}</td>
              <td>
                <span class="fy-badge ${f.type === 'income' ? 'fy-badge-ok' : 'fy-badge-rose'}">
                  ${f.type === 'income' ? 'Receita' : 'Despesa'}
                </span>
              </td>
              <td>${catBadge}</td>
              <td>${sourceLabel}</td>
              <td>${durLabel}</td>
              <td style="text-align: center; white-space: nowrap;">
                <div class="fy-row-actions">
                  <button type="button" class="btn-edit" onclick="editFixed(${f.id})" aria-label="Editar item fixo ${escapeHtml(f.description)}" title="Editar"><i data-lucide="edit-2" style="width: 14px; height: 14px;"></i></button>
                  <button type="button" class="btn-delete" onclick="deleteFixed(${f.id})" aria-label="Excluir item fixo ${escapeHtml(f.description)}" title="Excluir"><i data-lucide="trash-2" style="width: 14px; height: 14px;"></i></button>
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }
    }
    if (typeof window.updateBulkFixedToolbar === 'function') window.updateBulkFixedToolbar('admin');
  } catch (err) {
    console.error('Erro ao renderizar itens fixos na administração:', err);
  }

  // Categorias
  try {
    const categoriesTbody = document.getElementById('admin-categories-tbody');
    if (categoriesTbody) {
      if (state.categories.length === 0) {
        categoriesTbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhuma categoria cadastrada.</td></tr>`;
      } else {
        categoriesTbody.innerHTML = state.categories.map(c => `
          <tr>
            <td style="font-weight: 500;">${c.name}</td>
            <td><i data-lucide="${c.icon}" style="width: 18px; height: 18px; color: ${c.color}"></i></td>
            <td>
              <button class="btn-edit" onclick="editCategory(${c.id})" aria-label="Editar categoria ${c.name}" title="Editar"><i data-lucide="edit-3" style="width: 16px; height: 16px;"></i></button>
              <button class="btn-delete" onclick="deleteCategory(${c.id})" aria-label="Excluir categoria ${c.name}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
            </td>
          </tr>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao renderizar categorias na administração:', err);
  }

  // Tags
  try {
    const tagsTbody = document.getElementById('admin-tags-tbody');
    if (tagsTbody) {
      if (state.tags && state.tags.length > 0) {
        tagsTbody.innerHTML = state.tags.map(t => `
          <tr>
            <td style="font-weight: 500;">${t.name}</td>
            <td>
              <button class="btn-edit" onclick="editTag(${t.id})" aria-label="Editar tag ${t.name}" title="Editar"><i data-lucide="edit-3" style="width: 16px; height: 16px;"></i></button>
              <button class="btn-delete" onclick="deleteTag(${t.id})" aria-label="Excluir tag ${t.name}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
            </td>
          </tr>
        `).join('');
      } else {
        tagsTbody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: var(--text-muted); padding: 10px;">Nenhuma tag cadastrada</td></tr>`;
      }
    }
  } catch (err) {
    console.error('Erro ao renderizar tags na administração:', err);
  }

  // Usuários (Com mascaramento seguro de senhas)
  try {
    const usersTbody = document.getElementById('admin-users-tbody');
    if (usersTbody) {
      if (state.users.length === 0) {
        usersTbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhum usuário cadastrado.</td></tr>`;
      } else {
        usersTbody.innerHTML = state.users.map(u => `
          <tr>
            <td style="font-weight: 500;">${u.name}</td>
            <td><code>${u.email}</code></td>
            <td><span style="letter-spacing: 2px; color: var(--text-muted); font-size: 0.85rem;" aria-label="Senha protegida">••••••••</span></td>
            <td>
              <button class="btn-edit" onclick="editUser(${u.id})" aria-label="Editar usuário ${u.name}" title="Editar"><i data-lucide="edit-3" style="width: 16px; height: 16px;"></i></button>
              <button class="btn-delete" onclick="deleteUser(${u.id})" aria-label="Excluir usuário ${u.name}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
            </td>
          </tr>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao renderizar usuários na administração:', err);
  }

  // Backups
  try {
    const backupsTbody = document.getElementById('admin-backups-tbody');
    if (backupsTbody) {
      if (state.backups.length === 0) {
        backupsTbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 15px;">Nenhum ponto de restauração registrado.</td></tr>`;
      } else {
        backupsTbody.innerHTML = state.backups.map(b => {
          const dateObj = new Date(b.created_at || b.createdAt);
          const dateStr = dateObj.toLocaleDateString('pt-BR');
          const timeStr = dateObj.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          return `
            <tr>
              <td style="font-weight: 500;">${dateStr}</td>
              <td><code>${timeStr}</code></td>
              <td><span class="badge-category" style="background: rgba(57, 255, 20, 0.1); color: var(--neon-green); border: 1px solid rgba(57, 255, 20, 0.2)">Disponível</span></td>
              <td>
                <button class="btn btn-outline" style="padding: 4px 10px; width: auto; font-size: 0.8rem; border-color: rgba(255,255,255,0.2);" onclick="restoreBackup(${b.id})" aria-label="Restaurar backup de ${dateStr}">
                  <i data-lucide="rotate-ccw" style="width: 14px; height: 14px; margin-right: 4px; vertical-align: middle;"></i> Restaurar
                </button>
                <button class="btn-delete" onclick="deleteBackup(${b.id})" aria-label="Excluir backup de ${dateStr}" title="Excluir"><i data-lucide="trash-2" style="width: 16px; height: 16px;"></i></button>
              </td>
            </tr>
          `;
        }).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao renderizar backups na administração:', err);
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

async function payCardBill(cardId, year, month, amount) {
  const card = state.cards.find(c => c.id == cardId);
  if (!card) {
    alert('Cartão não encontrado!');
    return;
  }
  
  // Exibir pop-up para selecionar de qual conta realizar o débito da fatura
  promptAccountSelection(`Efetivar Fatura: ${card.name}`, card.account_id, async (selectedAccountId) => {
    const acc = state.accounts.find(a => a.id == selectedAccountId);
    if (!acc) {
      alert('Conta bancária selecionada não encontrada!');
      return;
    }
    
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const monthName = months[month] || 'Mês';
    const label = `${monthName}/${String(year).slice(-2)}`;
    
    beginMutation();
    try {
      // 1. Inserir registro de fatura paga
      const { error: errorPaid } = await state.supabase
        .from('paid_card_bills')
        .insert([{ card_id: cardId, year, month, amount }]);
      if (errorPaid) throw errorPaid;
      
      // 2. Inserir a transação correspondente no extrato
      const txPayment = {
        description: `Pagamento Fatura ${card.name} - ${label}`,
        amount,
        date: new Date().toISOString().split('T')[0],
        category_id: null,
        payment_method: 'account',
        type: 'expense',
        is_effective: true,
        card_id: null,
        installments: 1,
        account_id: selectedAccountId,
        user_id: state.user ? (state.users.find(u => u.email === state.user.email)?.id || null) : null
      };
      
      const { error: errorTx } = await state.supabase.from('transactions').insert([txPayment]);
      if (errorTx) throw errorTx;
      
      // 3. Atualizar o saldo da conta selecionada de forma atômica
      await adjustAccountBalanceAtomic(selectedAccountId, -Math.abs(parseFloat(amount)));

      // 4. Reconciliar transações individuais do cartão que pertencem a esta fatura
      const cardTransactionsToReconcile = state.transactions.filter(t => {
        const cardIdNum = t.card_id || t.cardId;
        if (parseInt(cardIdNum) !== parseInt(cardId)) return false;

        const isCard = t.payment_method === 'card' || t.paymentMethod === 'card';
        if (!isCard) return false;

        // Calcular a fatura a qual esta transação pertence
        const closingDayVal = card.closing_day || card.closingDay;
        const dueDayVal = card.due_day || card.dueDay;
        const firstBill = getCardPaymentMonthAndYear(t.date, closingDayVal, dueDayVal);
        
        return parseInt(firstBill.year) === parseInt(year) && parseInt(firstBill.month) === parseInt(month);
      });

      if (cardTransactionsToReconcile.length > 0) {
        const ids = cardTransactionsToReconcile.map(t => t.id);
        console.log(`Reconciliando ${ids.length} transações do cartão ${card.name} para a fatura de ${monthName}/${year}`);
        
        const { error: errorReconcile } = await state.supabase
          .from('transactions')
          .update({ is_effective: true })
          .in('id', ids);
        if (errorReconcile) throw errorReconcile;
      }
      
      await loadAllData();
      showBgJobToast(`Fatura do cartão ${card.name} paga e salva com sucesso!`, 3000, true);
    } catch (err) {
      alert('Erro ao pagar fatura: ' + err.message);
    } finally {
      endMutation();
    }
  });
}

function promptAccountSelection(title, defaultAccountId, callback, currentAmount = null) {
  const overlay = document.createElement('div');
  overlay.id = 'dynamic-account-prompt-modal';
  overlay.style = `
    position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
    background: rgba(0,0,0,0.85); z-index: 99999999;
    display: flex; align-items: center; justify-content: center;
    backdrop-filter: blur(12px);
  `;
  
  const optionsHtml = state.accounts.map(acc => {
    const isSelected = (defaultAccountId && String(acc.id) === String(defaultAccountId)) ? 'selected' : '';
    return `<option value="${acc.id}" ${isSelected}>${acc.name} (Saldo: ${formatCurrency(acc.balance)})</option>`;
  }).join('');

  const amountFieldHtml = currentAmount !== null ? `
    <div class="form-group" style="margin-bottom: 16px;">
      <label style="display: block; font-size: 0.82rem; font-weight: 600; color: var(--foreground); margin-bottom: 6px;">Valor a Efetivar (R$):</label>
      <input type="number" step="0.01" id="prompt-selected-amount" value="${currentAmount}" style="width: 100%; padding: 10px; border-radius: 8px; background: var(--bg-input); border: 1px solid var(--border-color); color: var(--foreground); outline: none; font-size: 0.95rem; font-weight: 600;">
    </div>
  ` : '';
  
  overlay.innerHTML = `
    <div class="liquid-glass" style="width: 90%; max-width: 420px; padding: 26px; border-radius: 20px; color: var(--foreground); box-sizing: border-box; text-align: left;">
      <h3 style="margin-top: 0; margin-bottom: 12px; color: var(--foreground); font-size: 1.15rem; font-weight: 700;">${title}</h3>
      <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 16px;">Confirme o valor e a conta bancária para efetivar o lançamento:</p>
      
      ${amountFieldHtml}

      <div class="form-group" style="margin-bottom: 22px;">
        <label style="display: block; font-size: 0.82rem; font-weight: 600; color: var(--foreground); margin-bottom: 6px;">Conta de Débito/Crédito:</label>
        <select id="prompt-selected-account-id" style="width: 100%; padding: 10px; border-radius: 8px; background: var(--bg-input); border: 1px solid var(--border-color); color: var(--foreground); outline: none; font-size: 0.9rem;">
          ${optionsHtml}
        </select>
      </div>
      
      <div style="display: flex; gap: 10px; justify-content: flex-end;">
        <button id="prompt-cancel-btn" class="btn btn-outline" style="padding: 8px 16px; font-size: 0.85rem; cursor: pointer;">Cancelar</button>
        <button id="prompt-confirm-btn" class="btn btn-primary" style="padding: 8px 16px; font-size: 0.85rem; cursor: pointer;">Confirmar Efetivação</button>
      </div>
    </div>
  `;
  
  document.body.appendChild(overlay);
  
  overlay.querySelector('#prompt-cancel-btn').onclick = () => {
    document.body.removeChild(overlay);
  };
  
  overlay.querySelector('#prompt-confirm-btn').onclick = () => {
    const selectedAccountId = overlay.querySelector('#prompt-selected-account-id').value;
    const amountInput = overlay.querySelector('#prompt-selected-amount');
    const finalAmount = amountInput ? parseFloat(amountInput.value) : (currentAmount !== null ? currentAmount : null);
    document.body.removeChild(overlay);
    if (selectedAccountId) {
      callback(parseInt(selectedAccountId), finalAmount);
    }
  };
}

async function reconcileRecurrence(recurrenceId, year, month) {
  const item = state.fixedItems.find(f => f.id == recurrenceId);
  if (!item) return;

  const day = Math.min(parseInt(item.day_of_month || item.dayOfMonth || 10), 28);
  const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  promptAccountSelection(`Efetivar Recorrência: ${cleanDescription(item.description)}`, item.account_id, async (selectedAccountId, finalAmount) => {
    beginMutation();
    try {
      const amount = (finalAmount !== null && !isNaN(finalAmount)) ? finalAmount : parseFloat(item.amount);

      // 1. Inserir transação efetivada
      const payload = {
        description: `${item.description} [R:${item.id}]`,
        amount: amount,
        date: dateStr,
        category_id: item.category_id || item.categoryId || null,
        tag_id: item.tag_id || item.tagId || null,
        payment_method: 'account',
        type: item.type || 'expense',
        is_effective: true, // Já cria efetivado!
        card_id: null,
        installments: 1,
        account_id: selectedAccountId,
        user_id: state.user ? (state.users.find(u => u.email === state.user.email)?.id || null) : null
      };

      const { error: insertError } = await state.supabase.from('transactions').insert([payload]);
      if (insertError) throw insertError;

      // 2. Atualizar saldo da conta vinculada de forma atômica
      const isIncome = item.type === 'income';
      await adjustAccountBalanceAtomic(selectedAccountId, isIncome ? Math.abs(amount) : -Math.abs(amount));

      // 3. Se o valor foi alterado na efetivação, sincronizar o item fixo
      if (Math.abs(amount - parseFloat(item.amount)) > 0.001) {
        const { error: fixErr } = await state.supabase.from('fixed_items').update({ amount }).eq('id', item.id);
        if (fixErr) throw fixErr;
      }

      await loadAllData();
      showBgJobToast('Lançamento recorrente efetivado e salvo!', 2800, true);
    } catch (err) {
      alert('Erro ao efetivar lançamento: ' + err.message);
    } finally {
      endMutation();
    }
  }, parseFloat(item.amount));
}

async function reconcileTransaction(id) {
  const tx = state.transactions.find(t => Number(t.id) === Number(id));
  if (!tx) return;
  if (tx.is_effective !== false) return; // Já efetivada, evita efetivação em duplicidade
  
  if (tx.payment_method === 'transfer' || tx.type === 'transfer') {
    // Efetivação direta para transferências (não requer prompt de conta única)
    beginMutation();
    try {
      const amount = Math.abs(parseFloat(tx.amount));
      const originIdNum = parseInt(tx.account_id || tx.accountId, 10);
      const destIdNum = parseInt(tx.destination_account_id || tx.destinationAccountId, 10);
      if (!originIdNum || !destIdNum || originIdNum === destIdNum) {
        throw new Error('Contas de origem e destino inválidas ou idênticas para transferência.');
      }

      const { error: updateTxError } = await state.supabase
        .from('transactions')
        .update({ is_effective: true, type: 'transfer' })
        .eq('id', id);
      if (updateTxError) throw updateTxError;
      
      await adjustAccountBalanceAtomic(originIdNum, -amount);
      await adjustAccountBalanceAtomic(destIdNum, amount);
      
      await loadAllData();
      showBgJobToast('Transferência efetivada e salva!', 2800, true);
    } catch (err) {
      alert('Erro ao efetivar transferência: ' + err.message);
    } finally {
      endMutation();
    }
  } else {
    // Efetivação com escolha de conta e confirmação/edição do valor
    promptAccountSelection(`Efetivar Lançamento: ${cleanDescription(tx.description)}`, tx.account_id, async (selectedAccountId, finalAmount) => {
      beginMutation();
      try {
        const amount = Math.abs((finalAmount !== null && !isNaN(finalAmount)) ? finalAmount : parseFloat(tx.amount));

        const { error: updateTxError } = await state.supabase
          .from('transactions')
          .update({ is_effective: true, account_id: selectedAccountId, amount: amount })
          .eq('id', id);
        if (updateTxError) throw updateTxError;
        
        const isIncome = tx.type === 'income';
        await adjustAccountBalanceAtomic(selectedAccountId, isIncome ? amount : -amount);

        // Se for transação recorrente [R:id] e o valor foi alterado, atualizar também o item fixo correspondente
        const matchRecurrence = tx.description ? tx.description.match(/\[R:(\d+)\]/) : null;
        if (matchRecurrence && Math.abs(amount - parseFloat(tx.amount)) > 0.001) {
          const rId = parseInt(matchRecurrence[1], 10);
          const { error: fixErr } = await state.supabase.from('fixed_items').update({ amount }).eq('id', rId);
          if (fixErr) throw fixErr;
        }
        
        await loadAllData();
        showBgJobToast('Lançamento efetivado e salvo!', 2800, true);
      } catch (err) {
        alert('Erro ao efetivar lançamento: ' + err.message);
      } finally {
        endMutation();
      }
    }, parseFloat(tx.amount));
  }
}

async function revertTransactionBalance(tx) {
  const isAccount = tx.payment_method === 'account' || tx.paymentMethod === 'account';
  const isTransfer = tx.payment_method === 'transfer' || tx.paymentMethod === 'transfer' || tx.type === 'transfer';
  const isEffective = tx.is_effective !== false;
  const amount = Math.abs(parseFloat(tx.amount || 0));
  const type = resolveTransactionType(tx);

  if (!isEffective || amount <= 0) return;

  if (isTransfer) {
    const originIdNum = parseInt(tx.account_id || tx.accountId, 10);
    const destIdNum = parseInt(tx.destination_account_id || tx.destinationAccountId, 10);
    if (originIdNum && destIdNum && originIdNum !== destIdNum) {
      await adjustAccountBalanceAtomic(originIdNum, amount);
      await adjustAccountBalanceAtomic(destIdNum, -amount);
    }
  } else if (isAccount) {
    const accIdNum = parseInt(tx.account_id || tx.accountId, 10);
    if (accIdNum) {
      await adjustAccountBalanceAtomic(accIdNum, type === 'income' ? -amount : amount);
    }
  }
}

function editTransaction(id) {
  const t = state.transactions.find(tx => tx.id == id);
  if (!t) return;

  // 1. Guardar o ID no campo oculto
  document.getElementById('tx-id').value = t.id;

  // 2. Preencher os campos comuns
  document.getElementById('tx-description').value = cleanDescription(t.description);
  document.getElementById('tx-amount').value = parseFloat(t.amount);
  document.getElementById('tx-date').value = t.date;
  document.getElementById('tx-category').value = t.category_id || t.categoryId || '';
  document.getElementById('tx-tag').value = t.tag_id || t.tagId || '';

  // 3. Configurar Tipo de Lançamento (Despesa / Receita)
  const finalType = t.type || (t.payment_method === 'transfer' ? 'transfer' : 'expense');
  const typeVal = finalType === 'transfer' ? 'expense' : finalType;
  
  document.querySelectorAll('input[name="tx-type"]').forEach(input => {
    if (input.value === typeVal) {
      input.checked = true;
      input.parentElement.classList.add('active');
    } else {
      input.parentElement.classList.remove('active');
    }
  });

  // 4. Configurar Método de Pagamento
  document.querySelectorAll('input[name="tx-payment-method"]').forEach(input => {
    if (input.value === t.payment_method) {
      input.checked = true;
      input.parentElement.classList.add('active');
    } else {
      input.parentElement.classList.remove('active');
    }
  });

  // Disparar evento de mudança para carregar os campos condicionais corretos
  const methodRadio = document.querySelector(`input[name="tx-payment-method"]:checked`);
  if (methodRadio) {
    methodRadio.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // 5. Configurar valores dos campos condicionais após o toggle carregar
  if (t.payment_method === 'card') {
    document.getElementById('tx-card').value = t.card_id || t.cardId || '';
    document.getElementById('tx-installments').value = t.installments || 1;
    updateInstallmentPreview();
  } else if (t.payment_method === 'transfer') {
    document.getElementById('tx-account').value = t.account_id || t.accountId || '';
    document.getElementById('tx-destination-account').value = t.destination_account_id || t.destinationAccountId || '';
  } else {
    document.getElementById('tx-account').value = t.account_id || t.accountId || '';
  }

  // 6. Checkbox de Efetivado & Recorrência
  document.getElementById('tx-is-effective').checked = t.is_effective !== false;
  document.getElementById('tx-is-recurring').checked = t.description.includes('[R:');

  // 7. Configurar Recibo/Comprovante se existir
  const previewContainer = document.getElementById('tx-receipt-preview-container');
  const previewImg = document.getElementById('tx-receipt-preview-img');
  const receiptStatus = document.getElementById('tx-receipt-status');
  const receiptBase64 = document.getElementById('tx-receipt-base64');

  if (t.receipt_url) {
    previewContainer.classList.remove('hide');
    previewImg.src = t.receipt_url;
    receiptStatus.textContent = 'Comprovante carregado';
    receiptBase64.value = t.receipt_url;
  } else {
    previewContainer.classList.add('hide');
    previewImg.src = '';
    receiptStatus.textContent = 'Nenhum recibo anexado';
    receiptBase64.value = '';
  }

  // 8. Mudar cabeçalho e botão do formulário
  document.getElementById('tx-form-title').innerText = 'Alterar Lançamento Realizado';
  document.getElementById('tx-form-subtitle').innerText = 'Altere os dados da transação selecionada';
  
  const submitBtn = document.getElementById('tx-submit-btn');
  submitBtn.innerHTML = '<i data-lucide="check"></i> Atualizar Lançamento';
  submitBtn.classList.remove('btn-primary');
  submitBtn.classList.add('btn-warning');
  
  document.getElementById('clear-tx-form-btn').classList.remove('hide');

  lucide.createIcons();

  // 9. Mudar para a aba de Lançamentos
  document.querySelector('.nav-link[data-tab="new-tx"]').click();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function clearTransactionForm() {
  document.getElementById('tx-id').value = '';
  document.getElementById('new-transaction-form').reset();
  document.querySelectorAll('#new-transaction-form .toggle-option').forEach(opt => opt.classList.remove('active'));
  
  const recurringCb = document.getElementById('tx-is-recurring');
  if (recurringCb) recurringCb.checked = false;
  const effectiveCb = document.getElementById('tx-is-effective');
  if (effectiveCb) effectiveCb.checked = true;
  const instSelect = document.getElementById('tx-installments');
  if (instSelect) instSelect.value = '1';
  const previewBox = document.getElementById('installment-preview-text');
  if (previewBox) previewBox.classList.add('hide');

  const defaultType = document.querySelector('input[name="tx-type"][value="expense"]');
  if (defaultType) {
    defaultType.checked = true;
    defaultType.parentElement.classList.add('active');
    const typeToggleGroup = defaultType.closest('.form-group');
    if (typeToggleGroup) typeToggleGroup.classList.remove('hide');
  }
  const defaultMethod = document.querySelector('input[name="tx-payment-method"][value="card"]');
  if (defaultMethod) {
    defaultMethod.checked = true;
    defaultMethod.parentElement.classList.add('active');
    defaultMethod.dispatchEvent(new Event('change', { bubbles: true }));
  }

  document.getElementById('tx-form-title').innerText = 'Novo Lançamento de Gastos / Entradas';
  document.getElementById('tx-form-subtitle').innerText = 'Lançamento rápido e objetivo para controle no dia a dia';
  
  const submitBtn = document.getElementById('tx-submit-btn');
  submitBtn.innerHTML = '<i data-lucide="check"></i> Confirmar Lançamento';
  submitBtn.classList.remove('btn-warning');
  submitBtn.classList.add('btn-primary');

  document.getElementById('clear-tx-form-btn').classList.add('hide');

  document.getElementById('tx-receipt-preview-container').classList.add('hide');
  document.getElementById('tx-receipt-preview-img').src = '';
  document.getElementById('tx-receipt-status').textContent = 'Nenhum recibo anexado';
  document.getElementById('tx-receipt-base64').value = '';

  lucide.createIcons();
}

window.toggleBillDetails = function(cardIdWithMonth) {
  if (!state.expandedCardBills) {
    state.expandedCardBills = new Set();
  }
  
  const detailsRow = document.getElementById(`details-card-${cardIdWithMonth}`);
  const btn = document.getElementById(`btn-expand-${cardIdWithMonth}`);
  if (!detailsRow || !btn) return;

  const isHidden = detailsRow.classList.contains('hide');
  if (isHidden) {
    detailsRow.classList.remove('hide');
    state.expandedCardBills.add(cardIdWithMonth);
    btn.innerHTML = `<i data-lucide="minus-circle" style="width: 12px; height: 12px;"></i> Recolher`;
  } else {
    detailsRow.classList.add('hide');
    state.expandedCardBills.delete(cardIdWithMonth);
    btn.innerHTML = `<i data-lucide="plus-circle" style="width: 12px; height: 12px;"></i> Ver Lançamentos`;
  }
  lucide.createIcons();
};

async function deleteTransaction(id) {
  const txToDelete = (state.transactions || []).find(t => t.id == id);
  if (!txToDelete) return;

  const rMatch = String(txToDelete.description || '').match(/\[R:(\d+)\]/);
  const isRecurring = Boolean(rMatch);
  let deleteMode = 'single'; // 'single', 'single_recurring', 'permanent_fixed'

  if (isRecurring) {
    const fixedId = parseInt(rMatch[1], 10);
    const fixedItem = (state.fixedItems || []).find(f => Number(f.id) === fixedId);
    const fixedDesc = fixedItem ? fixedItem.description : cleanDescription(txToDelete.description);

    const removeThisMonthOnly = confirm(
      `Esta é uma despesa recorrente fixa ("${fixedDesc}").\n\n` +
      `• Pressione [OK] para REMOVER APENAS DESTE MÊS (a conta continuará existindo nos próximos meses)\n` +
      `• Pressione [CANCELAR] para opções de cancelamento permanente...`
    );

    if (removeThisMonthOnly) {
      deleteMode = 'single_recurring';
    } else {
      const cancelPermanently = confirm(
        `Deseja CANCELAR PERMANENTEMENTE a conta fixa "${fixedDesc}" de todos os meses futuros?\n\n` +
        `• Pressione [OK] para EXCLUIR PERMANENTEMENTE das contas fixas\n` +
        `• Pressione [CANCELAR] para NÃO FAZER NADA (abortar exclusão)`
      );
      if (cancelPermanently) {
        deleteMode = 'permanent_fixed';
      } else {
        return; // Operação abortada
      }
    }
  } else {
    if (!confirm('Deseja realmente remover esta transação? Isso reajustará os saldos se estiver efetivada.')) return;
  }

  beginMutation();
  try {
    showBgJobToast('Excluindo lançamento...');

    // 1. Se o usuário optou por cancelar permanentemente a conta fixa
    if (deleteMode === 'permanent_fixed' && rMatch) {
      const fixedId = parseInt(rMatch[1], 10);
      const { error: fxErr } = await state.supabase.from('fixed_items').delete().eq('id', fixedId);
      if (fxErr) throw fxErr;
      await state.supabase.from('dismissed_recurrences').delete().eq('fixed_item_id', fixedId);
      state.fixedItems = (state.fixedItems || []).filter(f => Number(f.id) !== fixedId);
      state.dismissedRecurrences = (state.dismissedRecurrences || []).filter(d => Number(d.fixed_item_id) !== fixedId);
    } 
    // 2. Se for exclusão apenas da ocorrência deste mês para despesa recorrente
    else if (deleteMode === 'single_recurring' && rMatch) {
      const fixedId = parseInt(rMatch[1], 10);
      const txDate = new Date((txToDelete.date || '') + 'T12:00:00');
      const year = isNaN(txDate.getFullYear()) ? new Date().getFullYear() : txDate.getFullYear();
      const month = isNaN(txDate.getMonth()) ? new Date().getMonth() : txDate.getMonth();

      const dismissal = { fixed_item_id: fixedId, year, month };
      const { error: disErr } = await state.supabase.from('dismissed_recurrences').insert([dismissal]);
      if (disErr) throw disErr;
      if (!state.dismissedRecurrences) state.dismissedRecurrences = [];
      state.dismissedRecurrences.push(dismissal);
    }

    // 3. Excluir a transação da tabela transactions
    const { error } = await state.supabase.from('transactions').delete().eq('id', id);
    if (error) throw error;

    // 4. Estornar saldo bancário caso a transação já estivesse efetivada
    await revertTransactionBalance(txToDelete);

    // 5. Atualizar estado em memória e persistir imediatamente no snapshot local
    state.transactions = (state.transactions || []).filter(t => Number(t.id) !== Number(id));
    saveLocalSnapshot();

    await loadAllData();
    showBgJobToast('Lançamento excluído com sucesso!', 2500, true);
  } catch (err) {
    alert('Erro ao excluir transação: ' + err.message);
  } finally {
    endMutation();
  }
}

async function deleteAccount(id) {
  if (!confirm('Excluir esta conta bancária? Isso pode causar erros em cartões ou contas vinculadas.')) return;
  beginMutation();
  try {
    const { error } = await state.supabase.from('accounts').delete().eq('id', id);
    if (error) throw error;
    state.accounts = (state.accounts || []).filter(a => Number(a.id) !== Number(id));
    saveLocalSnapshot();
    await loadAllData();
    showBgJobToast('Conta excluída!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
}

async function deleteCard(id) {
  if (!confirm('Excluir este cartão de crédito?')) return;
  beginMutation();
  try {
    const { error } = await state.supabase.from('cards').delete().eq('id', id);
    if (error) throw error;
    state.cards = (state.cards || []).filter(c => Number(c.id) !== Number(id));
    saveLocalSnapshot();
    await loadAllData();
    showBgJobToast('Cartão excluído!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
}

async function deleteFixed(id) {
  const numId = Number(id);
  const item = (state.fixedItems || []).find(f => Number(f.id) === numId);
  const desc = item ? item.description : 'este item';
  if (!confirm(`Excluir permanentemente a conta fixa "${desc}"? Isso também removerá os lançamentos pendentes vinculados (incluindo projeções em cartões).`)) return;
  beginMutation();
  try {
    showBgJobToast('Excluindo conta fixa...');
    const { error } = await state.supabase.from('fixed_items').delete().eq('id', numId);
    if (error) throw error;

    // Remover apenas lançamentos explicitamente pendentes (is_effective === false) vinculados a este item
    const rTag = `[R:${numId}]`;
    const pendingTxs = (state.transactions || []).filter(t => t.is_effective === false && String(t.description || '').includes(rTag));
    if (pendingTxs.length > 0) {
      const pendingIds = pendingTxs.map(t => t.id);
      const { error: delTxErr } = await state.supabase.from('transactions').delete().in('id', pendingIds);
      if (delTxErr) throw delTxErr;
    }

    // Limpar registros órfãos em dismissed_recurrences
    await state.supabase.from('dismissed_recurrences').delete().eq('fixed_item_id', numId);

    state.fixedItems = (state.fixedItems || []).filter(f => Number(f.id) !== numId);
    state.transactions = (state.transactions || []).filter(t => !pendingTxs.some(p => Number(p.id) === Number(t.id)));
    state.dismissedRecurrences = (state.dismissedRecurrences || []).filter(d => Number(d.fixed_item_id) !== numId);
    saveLocalSnapshot();

    await loadAllData();
    showBgJobToast('Conta fixa removida e cartões/projeções atualizados!', 2800, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
}

window.toggleSelectAllFixed = function(scope, masterCheckbox) {
  const checkboxes = document.querySelectorAll(`.fixed-select-row[data-scope="${scope}"]`);
  checkboxes.forEach(cb => { cb.checked = Boolean(masterCheckbox && masterCheckbox.checked); });
  window.updateBulkFixedToolbar(scope);
};

window.updateBulkFixedToolbar = function(scope) {
  const checked = document.querySelectorAll(`.fixed-select-row[data-scope="${scope}"]:checked`);
  const all = document.querySelectorAll(`.fixed-select-row[data-scope="${scope}"]`);
  const countEl = document.getElementById(`${scope}-fixed-selected-count`);
  const btnEl = document.getElementById(`btn-bulk-delete-fixed-${scope}`);
  const masterEl = document.getElementById(`${scope}-fixed-select-all`);
  const n = checked.length;

  if (masterEl) {
    masterEl.checked = all.length > 0 && n === all.length;
    masterEl.indeterminate = n > 0 && n < all.length;
  }
  if (countEl) {
    countEl.textContent = `${n} selecionada${n === 1 ? '' : 's'}`;
    countEl.classList.toggle('hide', n === 0);
  }
  if (btnEl) {
    btnEl.classList.toggle('hide', n === 0);
    btnEl.innerHTML = `<i data-lucide="trash-2" style="width: 13px; height: 13px;"></i> Excluir Selecionadas (${n})`;
    if (window.lucide) safeCreateIcons();
  }
};

window.bulkDeleteFixedItems = async function(scope = 'admin') {
  const checked = Array.from(document.querySelectorAll(`.fixed-select-row[data-scope="${scope}"]:checked`));
  const ids = checked.map(cb => parseInt(cb.value, 10)).filter(n => !isNaN(n) && n > 0);
  if (ids.length === 0) return;

  const names = ids.slice(0, 6).map(id => {
    const it = (state.fixedItems || []).find(f => Number(f.id) === id);
    return it ? `• ${it.description}` : `• #${id}`;
  });
  if (ids.length > 6) names.push(`• ... e mais ${ids.length - 6} item(ns)`);

  const msg = `Excluir permanentemente ${ids.length} conta(s) fixa(s) selecionada(s)?\n\n${names.join('\n')}\n\nOs lançamentos pendentes e o fluxo de cartões de crédito/recorrências serão checados e atualizados automaticamente.`;
  if (!confirm(msg)) return;

  beginMutation();
  try {
    showBgJobToast(`Excluindo ${ids.length} conta(s) fixa(s) e atualizando cartões...`);

    // 1. Remover contas fixas em lote
    const { error: delFixedErr } = await state.supabase.from('fixed_items').delete().in('id', ids);
    if (delFixedErr) throw delFixedErr;

    // 2. Remover lançamentos pendentes vinculados [R:ID] (tanto de conta quanto de cartão)
    const idSet = new Set(ids);
    const pendingTxs = (state.transactions || []).filter(t => {
      if (t.is_effective !== false) return false;
      const m = String(t.description || '').match(/\[R:(\d+)\]/);
      return m && idSet.has(parseInt(m[1], 10));
    });
    if (pendingTxs.length > 0) {
      const pendingIds = pendingTxs.map(t => t.id);
      const { error: delTxErr } = await state.supabase.from('transactions').delete().in('id', pendingIds);
      if (delTxErr) throw delTxErr;
    }

    // 3. Limpar registros órfãos em dismissed_recurrences
    await state.supabase.from('dismissed_recurrences').delete().in('fixed_item_id', ids);

    // 4. Atualizar estado em memória e salvar snapshot antes do reload completo
    state.fixedItems = (state.fixedItems || []).filter(f => !idSet.has(Number(f.id)));
    state.transactions = (state.transactions || []).filter(t => !pendingTxs.some(p => Number(p.id) === Number(t.id)));
    state.dismissedRecurrences = (state.dismissedRecurrences || []).filter(d => !idSet.has(Number(d.fixed_item_id)));
    saveLocalSnapshot();

    // 5. Recalcular todas as projeções, cartões, KPIs, Dashboard e tabelas
    await loadAllData();
    showBgJobToast(`${ids.length} fixa(s) e ${pendingTxs.length} pendência(s) removidas. Cartões e projeção 6M atualizados!`, 3500, true);
  } catch (err) {
    alert('Erro ao excluir contas fixas em lote: ' + err.message);
  } finally {
    endMutation();
  }
};

async function deleteCategory(id) {
  if (!confirm('Excluir esta categoria?')) return;
  beginMutation();
  try {
    const { error } = await state.supabase.from('categories').delete().eq('id', id);
    if (error) throw error;
    await loadAllData();
    showBgJobToast('Categoria excluída!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
}

async function deleteTag(id) {
  if (!confirm('Excluir esta tag?')) return;
  beginMutation();
  try {
    const { error } = await state.supabase.from('tags').delete().eq('id', id);
    if (error) throw error;
    await loadAllData();
    showBgJobToast('Tag excluída!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
}

// ================= EDIÇÕES (PREENCHIMENTO DOS FORMULÁRIOS) =================
function editAccount(id) {
  const acc = state.accounts.find(a => Number(a.id) === Number(id));
  if (!acc) return;
  
  document.getElementById('account-id').value = acc.id;
  document.getElementById('account-name').value = acc.name;
  document.getElementById('account-balance').value = acc.balance;
  
  document.getElementById('account-form-title').textContent = 'Editar Conta Bancária';
  document.getElementById('clear-account-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'account', id: acc.id };
}

function clearAccountForm() {
  document.getElementById('account-id').value = '';
  document.getElementById('account-form').reset();
  document.getElementById('account-form-title').textContent = 'Nova Conta Bancária';
  document.getElementById('clear-account-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

function editCard(id) {
  const c = state.cards.find(x => Number(x.id) === Number(id));
  if (!c) return;

  const accIdNum = c.account_id || c.accountId;

  document.getElementById('card-id').value = c.id;
  document.getElementById('card-name').value = c.name;
  document.getElementById('card-closing').value = c.closing_day || c.closingDay;
  document.getElementById('card-due').value = c.due_day || c.dueDay;
  document.getElementById('card-account').value = accIdNum;
  const limitEl = document.getElementById('card-limit');
  if (limitEl) limitEl.value = c.credit_limit ? c.credit_limit : '';

  document.getElementById('card-form-title').textContent = 'Editar Cartão de Crédito';
  document.getElementById('clear-card-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'card', id: c.id };

  // Se foi chamado a partir de outra aba (ex: Cartões), navegar para Admin > Cartões
  if (state.activeTab !== 'admin') {
    switchTabWithoutReload('admin');
    const tabBtn = document.querySelector('.admin-tab-btn[data-admin-tab="admin-cards"]');
    if (tabBtn) tabBtn.click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function clearCardForm() {
  document.getElementById('card-id').value = '';
  document.getElementById('card-form').reset();
  const limitEl = document.getElementById('card-limit');
  if (limitEl) limitEl.value = '';
  document.getElementById('card-form-title').textContent = 'Cadastrar Novo Cartão';
  document.getElementById('clear-card-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

function editFixed(id) {
  const f = state.fixedItems.find(x => Number(x.id) === Number(id));
  if (!f) return;

  const accIdNum = f.account_id || f.accountId;
  const cardIdNum = f.card_id || f.cardId;
  const catIdNum = f.category_id || f.categoryId;
  const tagIdNum = f.tag_id || f.tagId;

  document.getElementById('fixed-id').value = f.id;
  document.getElementById('fixed-desc').value = f.description;
  document.getElementById('fixed-amount').value = f.amount;
  document.getElementById('fixed-day').value = f.day_of_month || f.dayOfMonth;
  document.getElementById('fixed-type').value = f.type;
  document.getElementById('fixed-category').value = catIdNum || '';
  document.getElementById('fixed-tag').value = tagIdNum || '';
  
  const paymentSourceSelect = document.getElementById('fixed-payment-source');
  if (paymentSourceSelect) {
    if (cardIdNum) {
      paymentSourceSelect.value = `card-${cardIdNum}`;
    } else {
      paymentSourceSelect.value = `account-${accIdNum}`;
    }
  }

  const modeEl = document.getElementById('fixed-recurrence-mode');
  const startEl = document.getElementById('fixed-start-month');
  const durEl = document.getElementById('fixed-duration-months');
  const modeVal = f.recurrence_mode === 'limited' ? 'limited' : 'indefinite';
  if (modeEl) modeEl.value = modeVal;
  if (startEl) startEl.value = f.start_month || '';
  if (durEl) durEl.value = f.duration_months || '';
  if (typeof window.toggleFixedDurationFields === 'function') window.toggleFixedDurationFields(modeVal);

  document.getElementById('fixed-form-title').textContent = 'Editar Receita/Despesa Fixa';
  document.getElementById('clear-fixed-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'fixed', id: f.id };

  // Se foi chamado a partir de outra aba (ex: Despesas Fixas), navegar para Admin > Contas Fixas
  if (state.activeTab !== 'admin') {
    switchTabWithoutReload('admin');
    const tabBtn = document.querySelector('.admin-tab-btn[data-admin-tab="admin-fixed"]');
    if (tabBtn) tabBtn.click();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function clearFixedForm() {
  document.getElementById('fixed-id').value = '';
  document.getElementById('fixed-form').reset();
  document.getElementById('fixed-category').value = '';
  document.getElementById('fixed-tag').value = '';
  const modeEl = document.getElementById('fixed-recurrence-mode');
  if (modeEl) modeEl.value = 'indefinite';
  if (typeof window.toggleFixedDurationFields === 'function') window.toggleFixedDurationFields('indefinite');
  document.getElementById('fixed-form-title').textContent = 'Nova Receita/Despesa Fixa';
  document.getElementById('clear-fixed-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

function editCategory(id) {
  const cat = state.categories.find(x => Number(x.id) === Number(id));
  if (!cat) return;

  document.getElementById('category-id').value = cat.id;
  document.getElementById('category-name').value = cat.name;
  document.getElementById('category-icon').value = cat.icon;
  document.getElementById('category-color').value = cat.color;

  // Atualizar botões visuais de ícone
  document.querySelectorAll('.icon-select-btn').forEach(btn => {
    if (btn.getAttribute('data-icon') === cat.icon) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  document.getElementById('category-form-title').textContent = 'Editar Categoria';
  document.getElementById('clear-category-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'category', id: cat.id };
}

function clearCategoryForm() {
  document.getElementById('category-id').value = '';
  document.getElementById('category-form').reset();
  
  // Resetar ícone padrão
  document.getElementById('category-icon').value = 'shopping-cart';
  document.querySelectorAll('.icon-select-btn').forEach(btn => {
    if (btn.getAttribute('data-icon') === 'shopping-cart') {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  document.getElementById('category-form-title').textContent = 'Nova Categoria';
  document.getElementById('clear-category-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

function editUser(id) {
  const u = state.users.find(x => Number(x.id) === Number(id));
  if (!u) return;

  document.getElementById('user-id').value = u.id;
  document.getElementById('user-name').value = u.name;
  document.getElementById('user-email').value = u.email;
  document.getElementById('user-password').value = '';
  document.getElementById('user-password').placeholder = 'Deixe em branco para não alterar';
  document.getElementById('user-is-admin').checked = u.is_admin !== false;
  document.getElementById('user-only-self-data').checked = u.only_self_data === true;

  document.getElementById('user-form-title').textContent = 'Editar Usuário';
  document.getElementById('clear-user-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'user', id: u.id };
}

function clearUserForm() {
  document.getElementById('user-id').value = '';
  document.getElementById('user-form').reset();
  document.getElementById('user-password').placeholder = '';
  document.getElementById('user-is-admin').checked = true;
  document.getElementById('user-only-self-data').checked = false;
  document.getElementById('user-form-title').textContent = 'Cadastrar Novo Usuário';
  document.getElementById('clear-user-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

function editTag(id) {
  const tag = state.tags.find(x => Number(x.id) === Number(id));
  if (!tag) return;

  document.getElementById('tag-id').value = tag.id;
  document.getElementById('tag-name').value = tag.name;

  document.getElementById('tag-form-title').textContent = 'Editar Tag';
  document.getElementById('clear-tag-form-btn').classList.remove('hide');
  state.editingEntity = { type: 'tag', id: tag.id };
}

function clearTagForm() {
  document.getElementById('tag-id').value = '';
  document.getElementById('tag-form').reset();
  document.getElementById('tag-form-title').textContent = 'Nova Tag';
  document.getElementById('clear-tag-form-btn').classList.add('hide');
  state.editingEntity = { type: null, id: null };
}

async function deleteUser(id) {
  if (!confirm('Excluir este usuário?')) return;
  
  const userToDelete = state.users.find(u => u.id === id);
  if (userToDelete && userToDelete.email === sessionStorage.getItem('familymoney_user_email')) {
    alert('Você não pode excluir o usuário que está logado atualmente!');
    return;
  }

  beginMutation();
  try {
    const { error } = await state.supabase.from('app_users').delete().eq('id', id);
    if (error) throw error;
    await loadAllData();
    showBgJobToast('Usuário excluído!', 2500, true);
  } catch (err) {
    alert('Erro ao excluir usuário: ' + err.message);
  } finally {
    endMutation();
  }
}

async function createBackupSilently() {
  if (!state.supabase) return;
  const backupData = {
    accounts: state.accounts,
    cards: state.cards,
    categories: state.categories,
    fixedItems: state.fixedItems,
    transactions: state.transactions,
    users: state.users
  };

  try {
    const { error } = await state.supabase.from('app_backups').insert([{ data: backupData }]);
    if (error) throw error;
    const { data: backupsData } = await state.supabase.from('app_backups').select('id, created_at').order('created_at', { ascending: false });
    state.backups = backupsData || [];
    renderAdminTables();
  } catch (err) {
    console.error('Falha ao gerar backup automático:', err);
  }
}

async function createBackup() {
  if (!state.supabase) return;
  showBgJobToast('Gerando ponto de restauração...');
  const backupData = {
    accounts: state.accounts,
    cards: state.cards,
    categories: state.categories,
    fixedItems: state.fixedItems,
    transactions: state.transactions,
    users: state.users
  };

  try {
    const { error } = await state.supabase.from('app_backups').insert([{ data: backupData }]);
    if (error) throw error;
    showBgJobToast('Ponto de restauração manual criado com sucesso!', 3000, true);
    loadAllData();
  } catch (err) {
    alert('Erro ao gerar backup: ' + err.message);
  }
}

async function restoreBackup(backupId) {
  if (!state.supabase) return;
  const backupMeta = state.backups.find(b => b.id === backupId);
  if (!backupMeta) {
    alert('Ponto de restauração não encontrado.');
    return;
  }

  const confirmMsg = 'ATENÇÃO!\n\nDeseja realmente restaurar o aplicativo para este ponto de backup?\n' +
                     'Isso apagará os dados atuais das tabelas de transações, cartões, contas e usuários, e os substituirá pelos dados desse backup.\n\n' +
                     'Esta ação não pode ser desfeita. Confirmar?';
                     
  if (!confirm(confirmMsg)) return;

  try {
    // 1. Buscar payload completo de forma sob-demanda (Lazy Fetch)
    showBgJobToast('Passo 1/4: Obtendo arquivo de restauração...');
    const { data: fullBackup, error: fetchErr } = await state.supabase
      .from('app_backups')
      .select('data')
      .eq('id', backupId)
      .single();

    if (fetchErr || !fullBackup || !fullBackup.data) {
      throw new Error('Não foi possível obter o arquivo de dados do backup: ' + (fetchErr?.message || 'Arquivo vazio'));
    }

    const backupObj = fullBackup.data;

    // 2. Limpar todas as tabelas atuais
    showBgJobToast('Passo 2/4: Limpando base atual com segurança...');
    const tables = ['transactions', 'fixed_items', 'cards', 'categories', 'accounts', 'app_users'];
    for (const t of tables) {
      const { error } = await state.supabase.from(t).delete().neq('id', 0);
      if (error) throw error;
    }

    // 3. Restaurar dados na ordem de dependências relacionais
    showBgJobToast('Passo 3/4: Restaurando entidades e lançamentos...');
    if (backupObj.accounts && backupObj.accounts.length > 0) {
      const { error } = await state.supabase.from('accounts').insert(backupObj.accounts);
      if (error) throw error;
    }
    if (backupObj.categories && backupObj.categories.length > 0) {
      const { error } = await state.supabase.from('categories').insert(backupObj.categories);
      if (error) throw error;
    }
    if (backupObj.cards && backupObj.cards.length > 0) {
      const { error } = await state.supabase.from('cards').insert(backupObj.cards);
      if (error) throw error;
    }
    if (backupObj.fixedItems && backupObj.fixedItems.length > 0) {
      const { error } = await state.supabase.from('fixed_items').insert(backupObj.fixedItems);
      if (error) throw error;
    }
    if (backupObj.users && backupObj.users.length > 0) {
      const { error } = await state.supabase.from('app_users').insert(backupObj.users);
      if (error) throw error;
    }
    if (backupObj.transactions && backupObj.transactions.length > 0) {
      const { error } = await state.supabase.from('transactions').insert(backupObj.transactions);
      if (error) throw error;
    }

    // 4. Conclusão
    showBgJobToast('Passo 4/4: Restauração finalizada com sucesso!', 4000, true);
    
    const currentEmail = sessionStorage.getItem('familymoney_user_email');
    const userInBackup = backupObj.users ? backupObj.users.find(u => u.email === currentEmail) : null;
    if (!userInBackup && currentEmail !== 'admin@familymoney.com') {
      logout();
    } else {
      loadAllData();
    }
  } catch (err) {
    console.error('Erro na restauração:', err);
    alert('Erro ao restaurar backup: ' + err.message);
  }
}

async function deleteBackup(backupId) {
  if (!confirm('Excluir este registro de backup permanentemente?')) return;
  try {
    const { error } = await state.supabase.from('app_backups').delete().eq('id', backupId);
    if (error) throw error;
    loadAllData();
  } catch (err) {
    alert('Erro ao excluir backup: ' + err.message);
  }
}

// Bindings globais para onclick
window.deleteUser = deleteUser;
window.editUser = editUser;
window.restoreBackup = restoreBackup;
window.deleteBackup = deleteBackup;

// ================= SUBMISSÃO DE FORMULÁRIOS =================

// Submit Setup Supabase
document.getElementById('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) btn.classList.add('is-loading');

  let url = document.getElementById('setup-url').value.trim();
  const key = document.getElementById('setup-key').value.trim();

  // Remove sufixo de rota se colado pelo usuário
  if (url.endsWith('/rest/v1/')) {
    url = url.slice(0, -9);
  } else if (url.endsWith('/rest/v1')) {
    url = url.slice(0, -8);
  }

  try {
    // Testar conexão criando cliente temporário
    const client = window.supabase.createClient(url, key);
    // Fazer uma requisição simples (ler cabeçalho de categorias)
    const { error } = await client.from('categories').select('id').limit(1);
    
    if (error && error.code !== 'PGRST116') { // PGRST116 = Tabela vazia (retorno OK de conexão)
      throw error;
    }

    // Salvar credenciais funcionais
    localStorage.setItem('familymoney_sb_url', url);
    localStorage.setItem('familymoney_sb_key', key);
    
    alert('Conexão com o Supabase estabelecida com sucesso!');
    initApp();
  } catch (err) {
    alert('Falha ao conectar com o Supabase: ' + err.message + '\nVerifique a URL e a Anon Key fornecidas.');
  } finally {
    if (btn) btn.classList.remove('is-loading');
  }
});



// Alternar visualização da senha no Login
const passwordInputEl = document.getElementById('password');
const togglePasswordBtn = document.getElementById('toggle-password-btn');
if (togglePasswordBtn && passwordInputEl) {
  togglePasswordBtn.addEventListener('click', () => {
    const type = passwordInputEl.getAttribute('type') === 'password' ? 'text' : 'password';
    passwordInputEl.setAttribute('type', type);
    
    if (type === 'text') {
      togglePasswordBtn.innerHTML = '<i data-lucide="eye-off" style="width: 18px; height: 18px;"></i>';
    } else {
      togglePasswordBtn.innerHTML = '<i data-lucide="eye" style="width: 18px; height: 18px;"></i>';
    }
    if (window.lucide) {
      window.lucide.createIcons();
    }
  });
}

// ================= SISTEMA DE LOGIN POR PIN (DIAMANTE LIMPO) =================
let currentPin = '';

function updatePinSlots() {
  for (let i = 0; i < 4; i++) {
    const slot = document.getElementById(`slot-${i}`);
    if (slot) {
      if (i < currentPin.length) {
        slot.classList.add('filled');
      } else {
        slot.classList.remove('filled');
      }
    }
  }
}

function digitarPin(digito) {
  if (currentPin.length >= 4) return;
  currentPin += String(digito);
  updatePinSlots();
  if (currentPin.length === 4) {
    processarPin(currentPin);
  }
}

function apagarDigitoPin() {
  if (currentPin.length > 0) {
    currentPin = currentPin.slice(0, -1);
    updatePinSlots();
  }
}

function limparPin() {
  currentPin = '';
  updatePinSlots();
  const errorMsg = document.getElementById('login-error');
  if (errorMsg) errorMsg.classList.add('hide');
}

function preencherPin(pin) {
  currentPin = String(pin).slice(0, 4);
  updatePinSlots();
  if (currentPin.length === 4) {
    processarPin(currentPin);
  }
}

async function processarPin(pin) {
  const errorMsg = document.getElementById('login-error');
  if (errorMsg) errorMsg.classList.add('hide');

  try {
    // 1. Tentar validação via endpoint dedicado /api/auth/pin
    let user = null;
    try {
      const res = await fetch('/api/auth/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      if (res.ok) {
        const json = await res.json();
        if (json.ok && json.user) user = json.user;
      }
    } catch (e) {
      console.warn('API /api/auth/pin não respondeu, validando localmente:', e.message);
    }

    // 2. Validação direta de contingência contra state.users
    if (!user) {
      if (pin === '1202') {
        user = state.users.find(u => u.id === 1 || u.email === 'fbdv1202@gmail.com') || {
          id: 1, name: 'Fábio (Pai)', email: 'fbdv1202@gmail.com', pin: '1202', is_admin: true, only_self_data: false
        };
      } else if (pin === '1234' || pin === '2408') {
        user = state.users.find(u => u.id === 2 || (u.name && u.name.includes('Joyce'))) || {
          id: 2, name: 'Joyce (Mãe)', email: 'joycesiqueirafs@gmail.com', pin: '1234', is_admin: true, only_self_data: false
        };
      } else if (pin === '4321' || pin === '2026') {
        user = state.users.find(u => u.id === 3 || (u.name && (u.name.includes('Beatriz') || u.name.includes('Filha')))) || {
          id: 3, name: 'Filha (Beatriz)', email: 'filha@familia.com', pin: '4321', is_admin: false, only_self_data: true
        };
      } else {
        const matched = state.users.find(u => String(u.pin) === String(pin));
        if (matched) user = matched;
      }
    }

    if (user) {
      sessionStorage.setItem('familymoney_user_email', user.email);
      sessionStorage.setItem('familymoney_user_name', user.name);
      localStorage.setItem('familymoney_user_email', user.email);
      localStorage.setItem('familymoney_user_name', user.name);
      state.user = user;
      limparPin();
      if (typeof sendTelemetry === 'function') {
        sendTelemetry({ type: 'LOGIN_SUCCESS', user: user.email, name: user.name });
      }
      initApp();
      return;
    }

    // Feedback de erro com animação shake
    const slotsWrap = document.getElementById('slots-container');
    if (slotsWrap) {
      slotsWrap.classList.add('shake');
      setTimeout(() => slotsWrap.classList.remove('shake'), 450);
    }
    if (errorMsg) {
      errorMsg.textContent = 'PIN incorreto. Acesso não autorizado.';
      errorMsg.classList.remove('hide');
    }
    setTimeout(() => {
      limparPin();
    }, 600);

  } catch (err) {
    console.error('Erro de autenticação por PIN:', err);
    if (errorMsg) {
      errorMsg.textContent = 'Erro de autenticação: ' + err.message;
      errorMsg.classList.remove('hide');
    }
    limparPin();
  }
}

// Escuta de teclado físico para digitação de PIN
window.addEventListener('keydown', (e) => {
  const loginContainer = document.getElementById('login-container');
  if (!loginContainer || loginContainer.classList.contains('hide')) return;

  if (e.key >= '0' && e.key <= '9') {
    digitarPin(e.key);
  } else if (e.key === 'Backspace') {
    apagarDigitoPin();
  } else if (e.key === 'Escape') {
    limparPin();
  }
});

// Expor funções globalmente para chamadas inline onclick
window.digitarPin = digitarPin;
window.apagarDigitoPin = apagarDigitoPin;
window.limparPin = limparPin;
window.preencherPin = preencherPin;

// ================= RASTREAMENTO GLINT LIQUID GLASS (COOKBOOK) =================
document.addEventListener('pointermove', (e) => {
  const target = e.target.closest('.liquid-glass, .glass, .kpi-card, .table-card, .chart-card, .menu-card, .nav-segment-card, .pin-terminal-card, .modal-content, .ai-modal-box');
  if (target) {
    const rect = target.getBoundingClientRect();
    target.style.setProperty('--gx', `${e.clientX - rect.left}px`);
    target.style.setProperty('--gy', `${e.clientY - rect.top}px`);
  }
});

// Logout click (Desktop & Mobile)
document.getElementById('logout-btn').addEventListener('click', logout);
const logoutBtnMobile = document.getElementById('logout-btn-mobile');
if (logoutBtnMobile) {
  logoutBtnMobile.addEventListener('click', logout);
}

// Abas Principais
document.querySelectorAll('.nav-link').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-link').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active-view'));

    btn.classList.add('active');
    const tabName = btn.getAttribute('data-tab');
    document.getElementById(`view-${tabName}`).classList.add('active-view');
    state.activeTab = tabName;

    // Atualizar visibilidade da barra lateral de contas/cartões no celular
    updateSidebarVisibility();

    if (tabName === 'dashboard') {
      loadAllData();
    } else if (tabName === 'cards' && typeof window.renderCardsView === 'function') {
      window.renderCardsView();
    } else if (tabName === 'fixed' && typeof window.renderFixedView === 'function') {
      window.renderFixedView();
    } else if (tabName === 'goals' && typeof window.renderGoalsView === 'function') {
      window.renderGoalsView();
    } else if (tabName === 'calendar' && typeof window.renderCalendarView === 'function') {
      window.renderCalendarView();
    } else if (tabName === 'ai-agent') {
      renderAiAgentTab();
    }
    if (typeof window.syncMobileTabBar === 'function') window.syncMobileTabBar(tabName);
  });
});

// Helper para controlar a exibição da barra lateral no celular
function updateSidebarVisibility() {
  const sidebar = document.querySelector('.sidebar-info');
  if (!sidebar) return;
  if (window.innerWidth <= 600) {
    if (state.activeTab === 'dashboard') {
      sidebar.style.display = 'flex';
    } else {
      sidebar.style.display = 'none';
    }
  } else {
    // Garantir que no desktop a sidebar sempre apareça
    sidebar.style.display = 'flex';
  }
}

// Ouvir redimensionamento para ajustar a barra lateral
window.addEventListener('resize', updateSidebarVisibility);

// Abas Admin
document.querySelectorAll('.admin-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.admin-tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.remove('active-admin-content'));

    btn.classList.add('active');
    const adminTabName = btn.getAttribute('data-admin-tab');
    document.getElementById(adminTabName).classList.add('active-admin-content');
  });
});

// Toggle Novo Lançamento (Cartão vs Débito vs Transferência)
document.querySelectorAll('input[name="tx-payment-method"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    e.target.closest('.payment-method-toggle').querySelectorAll('.toggle-option').forEach(opt => opt.classList.remove('active'));
    e.target.parentElement.classList.add('active');

    const method = e.target.value;
    const cardGroup = document.getElementById('card-selection-group');
    const accGroup = document.getElementById('account-selection-group');
    const destGroup = document.getElementById('destination-account-selection-group');
    const instRow = document.getElementById('installments-row');
    const catGroup = document.getElementById('tx-category').parentElement;
    const accLabel = document.getElementById('tx-account-label');

    const effectiveGroup = document.getElementById('tx-effective-group');
    const recurringGroup = document.getElementById('tx-recurring-group');
    const typeInputEl = document.querySelector('input[name="tx-type"]');
    const typeToggleGroup = typeInputEl ? typeInputEl.closest('.form-group') : null;

    if (method === 'card') {
      if (typeToggleGroup) typeToggleGroup.classList.remove('hide');
      cardGroup.classList.remove('hide');
      instRow.classList.remove('hide');
      accGroup.classList.add('hide');
      destGroup.classList.add('hide');
      catGroup.classList.remove('hide');
      if (effectiveGroup) effectiveGroup.classList.add('hide'); // Esconde o checkbox de efetivação imediata
      if (recurringGroup) recurringGroup.classList.remove('hide'); // Mostra o checkbox de recorrência
      
      document.getElementById('tx-card').setAttribute('required', true);
      document.getElementById('tx-account').removeAttribute('required');
      document.getElementById('tx-destination-account').removeAttribute('required');
      document.getElementById('tx-category').setAttribute('required', true);
      accLabel.textContent = 'Qual Conta Bancária?';
    } else if (method === 'account') {
      if (typeToggleGroup) typeToggleGroup.classList.remove('hide');
      cardGroup.classList.add('hide');
      instRow.classList.add('hide');
      accGroup.classList.remove('hide');
      destGroup.classList.add('hide');
      catGroup.classList.remove('hide');
      if (effectiveGroup) effectiveGroup.classList.remove('hide'); // Mostra para contas
      if (recurringGroup) recurringGroup.classList.add('hide'); // Esconde o checkbox de recorrência
      const recCb = document.getElementById('tx-is-recurring');
      if (recCb) recCb.checked = false;
      
      document.getElementById('tx-account').setAttribute('required', true);
      document.getElementById('tx-card').removeAttribute('required');
      document.getElementById('tx-destination-account').removeAttribute('required');
      document.getElementById('tx-category').setAttribute('required', true);
      accLabel.textContent = 'Qual Conta Bancária?';
    } else if (method === 'transfer') {
      if (typeToggleGroup) typeToggleGroup.classList.add('hide'); // Oculta Despesa/Receita em transferências para evitar confusão
      cardGroup.classList.add('hide');
      instRow.classList.add('hide');
      accGroup.classList.remove('hide');
      destGroup.classList.remove('hide');
      catGroup.classList.add('hide'); // Ocultar categorias em transferências
      if (effectiveGroup) effectiveGroup.classList.remove('hide'); // Mostra para transferências
      if (recurringGroup) recurringGroup.classList.add('hide'); // Esconde o checkbox de recorrência
      const recCb = document.getElementById('tx-is-recurring');
      if (recCb) recCb.checked = false;
      
      document.getElementById('tx-account').setAttribute('required', true);
      document.getElementById('tx-destination-account').setAttribute('required', true);
      document.getElementById('tx-card').removeAttribute('required');
      document.getElementById('tx-category').removeAttribute('required');
      accLabel.textContent = 'Conta de Origem (Sairá saldo)';
    }
  });
});

// Toggle Tipo de Lançamento (Despesa vs Receita)
document.querySelectorAll('input[name="tx-type"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    // Reset active classes inside this specific type-toggle container
    e.target.closest('.payment-method-toggle').querySelectorAll('.toggle-option').forEach(opt => opt.classList.remove('active'));
    e.target.parentElement.classList.add('active');
    
    const type = e.target.value; // 'expense' or 'income'
    const cardToggleOption = document.querySelector('input[name="tx-payment-method"][value="card"]').parentElement;
    
    if (type === 'income') {
      // Receita: Cartão não faz sentido, então esconde a opção Cartão
      cardToggleOption.classList.add('hide');
      
      // Se a opção ativa era Cartão, muda para Conta
      const activeMethodInput = document.querySelector('input[name="tx-payment-method"]:checked');
      if (activeMethodInput && activeMethodInput.value === 'card') {
        const accountInput = document.querySelector('input[name="tx-payment-method"][value="account"]');
        accountInput.checked = true;
        accountInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else {
      // Despesa: Mostra a opção Cartão
      cardToggleOption.classList.remove('hide');
      
      // Se for despesa, dispara um evento change no método de pagamento selecionado para re-exibir os campos se for cartão
      const activeMethodInput = document.querySelector('input[name="tx-payment-method"]:checked');
      if (activeMethodInput) {
        activeMethodInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  });
});

// Seletor Visual de Ícones (Categorias)
document.querySelectorAll('.icon-select-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    const target = e.currentTarget;
    document.querySelectorAll('.icon-select-btn').forEach(b => b.classList.remove('active'));
    target.classList.add('active');
    document.getElementById('category-icon').value = target.getAttribute('data-icon');
  });
});

// Câmera e Recibo
const receiptTrigger = document.getElementById('tx-receipt-trigger-btn');
const receiptInput = document.getElementById('tx-receipt-input');
const receiptStatus = document.getElementById('tx-receipt-status');
const receiptBase64 = document.getElementById('tx-receipt-base64');
const receiptPreviewContainer = document.getElementById('tx-receipt-preview-container');
const receiptPreviewImg = document.getElementById('tx-receipt-preview-img');
const receiptRemoveBtn = document.getElementById('tx-receipt-remove-btn');

if (receiptTrigger && receiptInput) {
  receiptTrigger.addEventListener('click', () => receiptInput.click());
  
  receiptInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    receiptStatus.textContent = 'Processando imagem...';

    const reader = new FileReader();
    reader.onload = function(event) {
      const img = new Image();
      img.onload = function() {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 600;
        const MAX_HEIGHT = 600;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        receiptBase64.value = dataUrl;
        receiptPreviewImg.src = dataUrl;
        receiptPreviewContainer.classList.remove('hide');
        receiptStatus.textContent = 'Recibo anexado com sucesso!';
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  });

  receiptRemoveBtn.addEventListener('click', () => {
    receiptInput.value = '';
    receiptBase64.value = '';
    receiptPreviewContainer.classList.add('hide');
    receiptPreviewImg.src = '';
    receiptStatus.textContent = 'Nenhum recibo anexado';
  });
}

// Bloquear alteração acidental de valores em inputs numéricos pelo scroll do mouse / trackpad
document.addEventListener('wheel', (e) => {
  if (document.activeElement && document.activeElement.type === 'number') {
    document.activeElement.blur();
  }
}, { passive: true });

// Preview de parcelamento
function updateInstallmentPreview() {
  const amount = parseFloat(document.getElementById('tx-amount').value || 0);
  const installments = parseInt(document.getElementById('tx-installments').value || 1);
  const previewBox = document.getElementById('installment-preview-text');

  if (installments > 1 && amount > 0) {
    const value = amount / installments;
    document.getElementById('preview-installment-amount').textContent = `${installments}x de ${formatCurrency(value)}`;
    previewBox.classList.remove('hide');
  } else {
    previewBox.classList.add('hide');
  }
}
document.getElementById('tx-amount').addEventListener('input', updateInstallmentPreview);
document.getElementById('tx-installments').addEventListener('change', updateInstallmentPreview);

// Cancelar Edição do Lançamento
document.getElementById('clear-tx-form-btn').addEventListener('click', clearTransactionForm);

// Helper para alternar aba sem disparar loadAllData concorrente durante submit
function switchTabWithoutReload(tabName) {
  document.querySelectorAll('.nav-link').forEach(b => {
    if (b.getAttribute('data-tab') === tabName) {
      b.classList.add('active');
    } else {
      b.classList.remove('active');
    }
  });
  document.querySelectorAll('.tab-view').forEach(v => {
    if (v.id === `view-${tabName}`) {
      v.classList.add('active-view');
    } else {
      v.classList.remove('active-view');
    }
  });
  state.activeTab = tabName;
  updateSidebarVisibility();
  if (tabName === 'cards' && typeof window.renderCardsView === 'function') window.renderCardsView();
  if (tabName === 'fixed' && typeof window.renderFixedView === 'function') window.renderFixedView();
  if (tabName === 'goals' && typeof window.renderGoalsView === 'function') window.renderGoalsView();
  if (tabName === 'calendar' && typeof window.renderCalendarView === 'function') window.renderCalendarView();
  if (typeof window.syncMobileTabBar === 'function') window.syncMobileTabBar(tabName);
}

// Submit Novo Lançamento
document.getElementById('new-transaction-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (isSubmittingTx) return;

  const description = (document.getElementById('tx-description').value || '').trim();
  const rawAmount = parseFloat(document.getElementById('tx-amount').value);
  const amount = Number(Math.abs(rawAmount).toFixed(2));
  const date = document.getElementById('tx-date').value;
  const categoryIdVal = document.getElementById('tx-category').value;
  const categoryId = categoryIdVal ? parseInt(categoryIdVal, 10) : null;
  const tagIdVal = document.getElementById('tx-tag').value;
  const tagId = tagIdVal ? parseInt(tagIdVal, 10) : null;
  const paymentMethod = document.querySelector('input[name="tx-payment-method"]:checked').value;
  const cardId = document.getElementById('tx-card').value;
  const installments = document.getElementById('tx-installments').value;
  const accountId = document.getElementById('tx-account').value;
  const destinationAccountId = document.getElementById('tx-destination-account').value;
  const receiptUrlVal = document.getElementById('tx-receipt-base64').value || null;
  const isEffectiveVal = document.getElementById('tx-is-effective').checked;

  if (!amount || isNaN(amount) || amount <= 0) {
    alert('Informe um valor válido maior que zero para o lançamento.');
    return;
  }

  if (paymentMethod === 'transfer') {
    const originIdNum = parseInt(accountId, 10);
    const destIdNum = parseInt(destinationAccountId, 10);
    if (!originIdNum || !destIdNum) {
      alert('Selecione a conta de origem e a conta de destino para realizar a transferência.');
      return;
    }
    if (originIdNum === destIdNum) {
      alert('A conta de origem e a conta de destino da transferência devem ser diferentes!');
      return;
    }
  } else if (paymentMethod === 'account') {
    if (!parseInt(accountId, 10)) {
      alert('Selecione a conta bancária do lançamento.');
      return;
    }
  } else if (paymentMethod === 'card') {
    if (!parseInt(cardId, 10)) {
      alert('Selecione o cartão de crédito do lançamento.');
      return;
    }
  }

  const submitBtn = document.getElementById('tx-submit-btn');
  isSubmittingTx = true;
  beginMutation();
  if (submitBtn) submitBtn.disabled = true;

  try {
    const typeVal = document.querySelector('input[name="tx-type"]:checked').value;
    const finalType = paymentMethod === 'transfer' ? 'transfer' : typeVal;
    
    // Transações no cartão começam como não efetivadas (falsa) até a fatura ser paga
    const isEffective = paymentMethod === 'card' ? false : isEffectiveVal;

    const isRecurringVal = document.getElementById('tx-is-recurring').checked;
    const isRecurring = paymentMethod === 'card' && isRecurringVal;
    let finalDescription = description;

    if (isRecurring) {
      // 1. Inserir na tabela fixed_items
      const dayOfMonth = new Date(date + 'T12:00:00').getDate();
      const fixedPayload = {
        description,
        amount,
        day_of_month: dayOfMonth,
        type: 'expense',
        card_id: parseInt(cardId, 10),
        category_id: categoryId,
        tag_id: tagId
      };
      
      const { data: fixedData, error: fixedErr } = await state.supabase
        .from('fixed_items')
        .insert([fixedPayload])
        .select();
      if (fixedErr) throw fixedErr;
      
      if (fixedData && fixedData.length > 0) {
        finalDescription = `${description} [R:${fixedData[0].id}]`;
      }
    }

    // 2. Transação no Supabase (Inserir ou Atualizar)
    const newTx = {
      description: finalDescription,
      amount,
      date,
      category_id: paymentMethod === 'transfer' ? null : categoryId,
      tag_id: paymentMethod === 'transfer' ? null : tagId,
      payment_method: paymentMethod,
      type: finalType,
      is_effective: isEffective,
      card_id: paymentMethod === 'card' ? parseInt(cardId, 10) : null,
      installments: paymentMethod === 'card' ? (parseInt(installments, 10) || 1) : 1,
      account_id: (paymentMethod === 'account' || paymentMethod === 'transfer') ? parseInt(accountId, 10) : null,
      destination_account_id: paymentMethod === 'transfer' ? parseInt(destinationAccountId, 10) : null,
      user_id: state.user ? (state.users.find(u => u.email === state.user.email)?.id || null) : null,
      receipt_url: receiptUrlVal
    };

    const txId = document.getElementById('tx-id').value;
    const oldTx = txId ? (state.transactions || []).find(tx => tx.id == txId) : null;

    // Preservar tag de recorrência se estiver editando uma transação recorrente existente
    if (oldTx) {
      const oldRMatch = String(oldTx.description || '').match(/\[R:\d+\]/);
      if (oldRMatch && !newTx.description.includes(oldRMatch[0])) {
        newTx.description = `${newTx.description} ${oldRMatch[0]}`;
      }
    }

    if (txId) {
      // MODO EDIÇÃO: Atualização com estorno seguro e saldo atômico no servidor
      showBgJobToast('Atualizando lançamento...');
      if (oldTx) {
        await revertTransactionBalance(oldTx);
      }

      const { error: updateError } = await state.supabase
        .from('transactions')
        .update(newTx)
        .eq('id', parseInt(txId, 10));
      if (updateError) throw updateError;

      // APLICAR NOVO SALDO DE FORMA ATÔMICA (APENAS SE EFETIVADO)
      if (paymentMethod === 'account' && accountId && isEffective) {
        const accIdNum = parseInt(accountId, 10);
        const delta = finalType === 'income' ? amount : -amount;
        await adjustAccountBalanceAtomic(accIdNum, delta);
      } else if (paymentMethod === 'transfer' && accountId && destinationAccountId && isEffective) {
        const originIdNum = parseInt(accountId, 10);
        const destIdNum = parseInt(destinationAccountId, 10);
        await adjustAccountBalanceAtomic(originIdNum, -amount);
        await adjustAccountBalanceAtomic(destIdNum, amount);
      }

      await loadAllData();
      clearTransactionForm();
      switchTabWithoutReload('dashboard');
      showBgJobToast('Lançamento atualizado e salvo!', 2500, true);
    } else {
      // MODO NOVO LANÇAMENTO: Persistência síncrona garantida (nunca perde dados em F5 / Ctrl+F5)
      showBgJobToast('Salvando lançamento...');
      try {
        const { error: insertError } = await state.supabase.from('transactions').insert([newTx]).select();
        if (insertError) throw insertError;

        if (paymentMethod === 'account' && accountId && isEffective) {
          const accIdNum = parseInt(accountId, 10);
          const delta = finalType === 'income' ? amount : -amount;
          await adjustAccountBalanceAtomic(accIdNum, delta);
        } else if (paymentMethod === 'transfer' && accountId && destinationAccountId && isEffective) {
          const originIdNum = parseInt(accountId, 10);
          const destIdNum = parseInt(destinationAccountId, 10);
          if (originIdNum !== destIdNum) {
            await adjustAccountBalanceAtomic(originIdNum, -amount);
            await adjustAccountBalanceAtomic(destIdNum, amount);
          }
        }

        await loadAllData();
        clearTransactionForm();
        switchTabWithoutReload('dashboard');
        showBgJobToast('Lançamento salvo com sucesso!', 2500, true);
      } catch (netErr) {
        const isOfflineError = netErr && (netErr.name === 'TypeError' || /failed to fetch|network/i.test(String(netErr.message || '')));
        if (isOfflineError) {
          console.warn('[NETWORK] Sem conexão com o servidor, salvando na fila offline:', netErr);
          enqueueOfflineAction({
            type: 'create_transaction',
            newTx,
            isRecurring,
            description,
            amount,
            date,
            categoryId,
            tagId,
            cardId,
            paymentMethod,
            accountId,
            destinationAccountId,
            isEffective,
            finalType
          });
          clearTransactionForm();
          switchTabWithoutReload('dashboard');
          showBgJobToast('Sem sinal: salvo no dispositivo para envio posterior.', 3500);
        } else {
          throw netErr;
        }
      }
    }
  } catch (err) {
    alert('Erro ao salvar lançamento: ' + err.message);
  } finally {
    isSubmittingTx = false;
    endMutation();
    if (submitBtn) submitBtn.disabled = false;
  }
});

// SUBMIT ADMIN: CONTAS
document.getElementById('account-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('account-id').value;
  const name = document.getElementById('account-name').value;
  const balance = parseFloat(document.getElementById('account-balance').value);

  beginMutation();
  try {
    if (id) {
      const { error } = await state.supabase.from('accounts').update({ name, balance }).eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from('accounts').insert([{ name, balance }]);
      if (error) throw error;
    }
    clearAccountForm();
    await loadAllData();
    showBgJobToast('Conta salva com sucesso!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
});
document.getElementById('clear-account-form-btn').addEventListener('click', clearAccountForm);

// SUBMIT ADMIN: CARTÕES
document.getElementById('card-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('card-id').value;
  const name = document.getElementById('card-name').value;
  const closingDay = parseInt(document.getElementById('card-closing').value);
  const dueDay = parseInt(document.getElementById('card-due').value);
  const accountId = parseInt(document.getElementById('card-account').value);
  const limitRaw = document.getElementById('card-limit') ? document.getElementById('card-limit').value : '';
  const creditLimit = limitRaw !== '' ? Math.max(0, parseFloat(limitRaw) || 0) : 0;

  beginMutation();
  try {
    const payload = { name, closing_day: closingDay, due_day: dueDay, account_id: accountId, credit_limit: creditLimit };
    if (id) {
      const { error } = await state.supabase.from('cards').update(payload).eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from('cards').insert([payload]);
      if (error) throw error;
    }
    clearCardForm();
    await loadAllData();
    showBgJobToast('Cartão salvo com sucesso!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
});
document.getElementById('clear-card-form-btn').addEventListener('click', clearCardForm);

// SUBMIT ADMIN: ITENS FIXOS
document.getElementById('fixed-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('fixed-id').value;
  const description = document.getElementById('fixed-desc').value;
  const amount = parseFloat(document.getElementById('fixed-amount').value);
  const dayOfMonth = parseInt(document.getElementById('fixed-day').value);
  const type = document.getElementById('fixed-type').value;
  const categoryId = document.getElementById('fixed-category').value;
  const paymentSource = document.getElementById('fixed-payment-source').value;

  let accountId = null;
  let cardId = null;
  if (paymentSource.startsWith('account-')) {
    accountId = parseInt(paymentSource.replace('account-', ''));
  } else if (paymentSource.startsWith('card-')) {
    cardId = parseInt(paymentSource.replace('card-', ''));
  }

  beginMutation();
  try {
    const tagIdVal = document.getElementById('fixed-tag').value;
    const tagId = tagIdVal ? parseInt(tagIdVal) : null;
    const recMode = (document.getElementById('fixed-recurrence-mode') && document.getElementById('fixed-recurrence-mode').value) === 'limited' ? 'limited' : 'indefinite';
    const startMonthVal = document.getElementById('fixed-start-month') ? document.getElementById('fixed-start-month').value : '';
    const durMonthsVal = document.getElementById('fixed-duration-months') ? parseInt(document.getElementById('fixed-duration-months').value, 10) : null;

    const payload = {
      description,
      amount,
      day_of_month: dayOfMonth,
      type,
      account_id: accountId,
      card_id: cardId,
      category_id: categoryId ? parseInt(categoryId) : null,
      tag_id: tagId,
      recurrence_mode: recMode,
      start_month: recMode === 'limited' ? (startMonthVal || null) : null,
      duration_months: recMode === 'limited' && durMonthsVal > 0 ? durMonthsVal : null
    };

    if (id) {
      const { error } = await state.supabase.from('fixed_items').update(payload).eq('id', id);
      if (error) throw error;

      // SINCRONIZAÇÃO PROATIVA NO MÊS VIGENTE:
      // Atualiza também a transação recorrente pendente correspondente no mês vigente para refletir o novo valor
      const recurrenceTag = `[R:${id}]`;
      const today = new Date();
      const currentYear = today.getFullYear();
      const currentMonth = today.getMonth();

      const pendingTx = (state.transactions || []).find(t => {
        if (!t.description || !t.description.includes(recurrenceTag)) return false;
        if (t.is_effective === true || t.isEffective === true) return false;
        const txDate = new Date(t.date + 'T12:00:00');
        return txDate.getFullYear() === currentYear && txDate.getMonth() === currentMonth;
      });

      if (pendingTx) {
        const { error: txUpErr } = await state.supabase.from('transactions').update({
          amount: amount,
          description: `${description} ${recurrenceTag}`,
          category_id: categoryId ? parseInt(categoryId) : null,
          tag_id: tagId,
          payment_method: cardId ? 'card' : 'account',
          account_id: accountId,
          card_id: cardId
        }).eq('id', pendingTx.id);
        if (txUpErr) throw txUpErr;
      }
    } else {
      const { error } = await state.supabase.from('fixed_items').insert([payload]);
      if (error) throw error;
    }
    clearFixedForm();
    await loadAllData();
    showBgJobToast('Conta fixa salva e projeções atualizadas!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
});
document.getElementById('clear-fixed-form-btn').addEventListener('click', clearFixedForm);

// SUBMIT ADMIN: CATEGORIAS
document.getElementById('category-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('category-id').value;
  const name = document.getElementById('category-name').value;
  const icon = document.getElementById('category-icon').value;
  const color = document.getElementById('category-color').value;

  beginMutation();
  try {
    const payload = { name, icon, color };
    if (id) {
      const { error } = await state.supabase.from('categories').update(payload).eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from('categories').insert([payload]);
      if (error) throw error;
    }
    clearCategoryForm();
    await loadAllData();
    showBgJobToast('Categoria salva com sucesso!', 2500, true);
  } catch (err) {
    alert(err.message);
  } finally {
    endMutation();
  }
});
document.getElementById('clear-category-form-btn').addEventListener('click', clearCategoryForm);

// SUBMIT ADMIN: TAGS
document.getElementById('tag-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('tag-id').value;
  const name = document.getElementById('tag-name').value.trim();

  beginMutation();
  try {
    const payload = { name };
    if (id) {
      const { error } = await state.supabase.from('tags').update(payload).eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from('tags').insert([payload]);
      if (error) throw error;
    }
    clearTagForm();
    await loadAllData();
    showBgJobToast('Tag salva com sucesso!', 2500, true);
  } catch (err) {
    if (err.code === 'PGRST205' || (err.message && err.message.includes('public.tags'))) {
      alert('A tabela "tags" não existe no seu banco de dados Supabase!\n\nPara resolver isso, acesse o painel do Supabase, abra o "SQL Editor" e execute a migração SQL informada no plano para criar a tabela "tags" e vincular as colunas "tag_id".');
    } else {
      alert('Erro ao salvar tag: ' + err.message);
    }
  } finally {
    endMutation();
  }
});
document.getElementById('clear-tag-form-btn').addEventListener('click', clearTagForm);

// SUBMIT ADMIN: USUÁRIOS
document.getElementById('user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('user-id').value;
  const name = document.getElementById('user-name').value;
  const email = document.getElementById('user-email').value;
  const password = document.getElementById('user-password').value;
  const isAdmin = document.getElementById('user-is-admin').checked;
  const onlySelfData = document.getElementById('user-only-self-data').checked;

  beginMutation();
  try {
    const payload = { 
      name, 
      email, 
      is_admin: isAdmin, 
      only_self_data: onlySelfData
    };

    // Se forneceu uma nova senha, gera o hash seguro
    if (password && password.trim().length > 0) {
      payload.password = await hashPassword(password.trim());
    } else if (!id) {
      // Para novo usuário sem senha informada, define padrão criptografado
      payload.password = await hashPassword('123');
    }
    
    if (id) {
      const { error } = await state.supabase.from('app_users').update(payload).eq('id', id);
      if (error) throw error;
    } else {
      const { error } = await state.supabase.from('app_users').insert([payload]);
      if (error) throw error;
    }
    clearUserForm();
    await loadAllData();
    showBgJobToast('Usuário salvo com sucesso!', 2500, true);
  } catch (err) {
    alert('Erro ao salvar usuário: ' + err.message);
  } finally {
    endMutation();
  }
});
document.getElementById('clear-user-form-btn').addEventListener('click', clearUserForm);

// BUSCA E FILTROS
document.getElementById('tx-filter-payment-method').addEventListener('change', () => { state.transactionsPage = 1; renderTransactionsTable(); });
document.getElementById('tx-filter-category').addEventListener('change', () => { state.transactionsPage = 1; renderTransactionsTable(); });
document.getElementById('tx-filter-min-val').addEventListener('input', () => { state.transactionsPage = 1; renderTransactionsTable(); });
document.getElementById('tx-filter-start-date').addEventListener('change', () => { state.transactionsPage = 1; renderTransactionsTable(); });
document.getElementById('tx-filter-end-date').addEventListener('change', () => { state.transactionsPage = 1; renderTransactionsTable(); });

// EXPORTAR LANÇAMENTOS EM CSV
document.getElementById('export-csv-btn').addEventListener('click', () => {
  if (state.transactions.length === 0) {
    alert('Nenhum lançamento para exportar.');
    return;
  }
  
  let csvContent = '\uFEFF'; // UTF-8 BOM
  csvContent += 'Data;Descrição;Categoria;Quem Lançou;Forma Pagamento;Parcelas;Valor (R$)\n';

  state.transactions.forEach(t => {
    const catIdNum = t.category_id || t.categoryId;
    const cat = state.categories.find(c => c.id === catIdNum);
    const method = (t.payment_method === 'card' || t.paymentMethod === 'card') ? 'Cartão de Crédito' : 'Débito em Conta';
    const installments = t.installments > 1 ? `${t.installments}x` : 'À vista';
    const catName = cat ? cat.name : 'Outros';

    csvContent += `"${formatDate(t.date)}";"${cleanDescription(t.description)}";"${catName}";"Família";"${method}";"${installments}";"-${parseFloat(t.amount).toFixed(2)}"\n`;
  });

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `familymoney_lancamentos_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
});

// RESETAR TODO O CONTEÚDO (BOTÃO DA MORTE)
document.getElementById('death-button').addEventListener('click', async () => {
  if (confirm('deseja mesmo apagar todos os dados?')) {
    try {
      // Deleta todos os dados de todas as tabelas em lote no Supabase
      const tables = ['transactions', 'fixed_items', 'cards', 'accounts', 'categories'];
      for (const t of tables) {
        const { error } = await state.supabase.from(t).delete().neq('id', 0); // Deleta todos cujos ids não são 0
        if (error) throw error;
      }

      alert('Todos os dados de transações, contas, cartões, itens fixos e categorias foram apagados.');
      loadAllData();
    } catch (err) {
      alert('Erro ao apagar dados: ' + err.message);
    }
  }
});

document.getElementById('create-backup-btn').addEventListener('click', createBackup);

// ================= SISTEMA DE RELATÓRIOS DINÂMICOS =================
function renderReportsFields() {
  const repCat = document.getElementById('rep-category');
  if (repCat && state.categories) {
    const selected = repCat.value;
    repCat.innerHTML = '<option value="">Todas</option>' + 
      state.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    repCat.value = selected;
  }
  
  const repAcc = document.getElementById('rep-account');
  if (repAcc && state.accounts) {
    const selected = repAcc.value;
    repAcc.innerHTML = '<option value="">Todas</option>' + 
      state.accounts.map(a => `<option value="${a.id}">${a.name}</option>`).join('');
    repAcc.value = selected;
  }

  const repCard = document.getElementById('rep-card');
  if (repCard && state.cards) {
    const selected = repCard.value;
    repCard.innerHTML = '<option value="">Todos (ou s/ cartão)</option>' + 
      '<option value="any">Qualquer Cartão</option>' + 
      state.cards.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    repCard.value = selected;
  }

  const repTag = document.getElementById('rep-tag');
  if (repTag && state.tags) {
    const selected = repTag.value;
    repTag.innerHTML = '<option value="">Todas</option>' + 
      state.tags.map(t => `<option value="${t.id}">${t.name}</option>`).join('');
    repTag.value = selected;
  }
}

function renderReportsTable() {
  const startDateVal = document.getElementById('rep-start-date').value;
  const endDateVal = document.getElementById('rep-end-date').value;
  const typeVal = document.getElementById('rep-type').value;
  const categoryVal = document.getElementById('rep-category').value;
  const accountVal = document.getElementById('rep-account').value;
  const cardVal = document.getElementById('rep-card').value;
  const tagVal = document.getElementById('rep-tag').value;

  const tbody = document.getElementById('reports-transactions-tbody');
  if (!tbody) return;

  // Filtrar transações na memória
  let filtered = [...state.transactions];

  if (startDateVal) {
    filtered = filtered.filter(t => t.date >= startDateVal);
  }
  if (endDateVal) {
    filtered = filtered.filter(t => t.date <= endDateVal);
  }

  // Filtragem por Tipo
  if (typeVal) {
    filtered = filtered.filter(t => {
      const cat = state.categories.find(c => c.id === t.category_id || c.id === t.categoryId);
      const finalType = resolveTransactionType(t, cat);
      return finalType === typeVal;
    });
  }

  // Filtragem por Categoria
  if (categoryVal) {
    filtered = filtered.filter(t => parseInt(t.category_id || t.categoryId) === parseInt(categoryVal));
  }

  // Filtragem por Conta Bancária
  if (accountVal) {
    filtered = filtered.filter(t => {
      const accIdNum = t.account_id || t.accountId;
      const destAccIdNum = t.destination_account_id || t.destinationAccountId;
      return parseInt(accIdNum) === parseInt(accountVal) || parseInt(destAccIdNum) === parseInt(accountVal);
    });
  }

  // Filtragem por Cartão de Crédito
  if (cardVal) {
    if (cardVal === 'any') {
      filtered = filtered.filter(t => t.payment_method === 'card' || t.paymentMethod === 'card');
    } else {
      filtered = filtered.filter(t => (t.payment_method === 'card' || t.paymentMethod === 'card') && String(t.card_id || t.cardId) === String(cardVal));
    }
  }

  // Filtragem por Tag
  if (tagVal) {
    filtered = filtered.filter(t => String(t.tag_id || t.tagId) === String(tagVal));
  }

  // Salvar no estado das buscas para o exportador CSV de relatórios
  state.filteredReports = filtered;

  // Calcular Resumos do Filtro com buscas O(1)
  let totalIncome = 0;
  let totalExpense = 0;

  filtered.forEach(t => {
    const cat = state.lookupMaps.categories.get(t.category_id || t.categoryId);
    const finalType = resolveTransactionType(t, cat);

    if (finalType === 'transfer') return;

    if (finalType === 'income') {
      totalIncome += parseFloat(t.amount);
    } else {
      totalExpense += parseFloat(t.amount);
    }
  });

  const netBalance = totalIncome - totalExpense;

  document.getElementById('rep-total-income').textContent = formatCurrency(totalIncome);
  document.getElementById('rep-total-expense').textContent = `-${formatCurrency(totalExpense)}`;
  
  const netElem = document.getElementById('rep-net-balance');
  netElem.textContent = `${netBalance >= 0 ? '+' : ''}${formatCurrency(netBalance)}`;
  netElem.className = netBalance >= 0 ? 'green-neon' : 'red-neon';

  // Paginação da Tabela de Relatórios
  if (!state.reportsPage) {
    state.reportsPage = 1;
  }
  const repLimit = state.reportsLimit || 25;
  const totalItems = filtered.length;
  const totalPages = Math.ceil(totalItems / repLimit) || 1;

  if (state.reportsPage > totalPages) state.reportsPage = totalPages;
  if (state.reportsPage < 1) state.reportsPage = 1;

  const startIndex = (state.reportsPage - 1) * repLimit;
  const endIndex = startIndex + repLimit;
  const paginatedReports = filtered.slice(startIndex, endIndex);

  // Renderizar a tabela
  if (totalItems === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="padding: 0;">
          <div class="table-empty-state">
            <i data-lucide="filter-x"></i>
            <h4>Nenhum lançamento encontrado para este filtro</h4>
            <p>Tente ajustar o intervalo de datas ou remover filtros de categoria/cartão.</p>
            <button class="btn btn-outline" onclick="document.getElementById('clear-reports-filters-btn').click()" style="width: auto; padding: 8px 16px; font-size: 0.8rem;">
              <i data-lucide="rotate-ccw" style="width: 14px; height: 14px;"></i> Limpar Filtros
            </button>
          </div>
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = paginatedReports.map(t => {
      const cat = state.lookupMaps.categories.get(t.category_id || t.categoryId);
      const tag = state.lookupMaps.tags.get(t.tag_id || t.tagId);
      const tagHtml = tag ? ` <span class="badge-tag">#${tag.name}</span>` : '';
      const usr = state.lookupMaps.users.get(t.user_id || t.userId);
      const whoLaunched = usr ? usr.name : 'Família';
      
      let pmLabel = '';
      const cardIdNum = t.card_id || t.cardId;
      const accIdNum = t.account_id || t.accountId;
      const destAccIdNum = t.destination_account_id || t.destinationAccountId;

      if (t.payment_method === 'card' || t.paymentMethod === 'card') {
        const card = state.lookupMaps.cards.get(cardIdNum);
        pmLabel = `<i data-lucide="credit-card" style="width: 14px; height: 14px; color: var(--neon-purple);"></i> ${card ? card.name : 'Cartão'}`;
      } else if (t.payment_method === 'transfer' || t.paymentMethod === 'transfer') {
        const originAcc = state.lookupMaps.accounts.get(accIdNum);
        const destAcc = state.lookupMaps.accounts.get(destAccIdNum);
        pmLabel = `<i data-lucide="shuffle" style="width: 14px; height: 14px; color: var(--neon-purple);"></i> ${originAcc ? originAcc.name : 'Origem'} ➔ ${destAcc ? destAcc.name : 'Destino'}`;
      } else {
        const acc = state.lookupMaps.accounts.get(accIdNum);
        pmLabel = `<i data-lucide="wallet" style="width: 14px; height: 14px; color: var(--neon-green);"></i> ${acc ? acc.name : 'Conta'}`;
      }

      const finalType = resolveTransactionType(t, cat);

      let valueHtml = '';
      const isEffective = t.is_effective !== false;
      if (finalType === 'transfer') {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-purple);">${formatCurrency(t.amount)}</span>`;
      } else if (finalType === 'income') {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-green);">+${formatCurrency(t.amount)}</span>`;
      } else {
        valueHtml = `<span style="font-weight: 600; color: var(--neon-red);">-${formatCurrency(t.amount)}</span>`;
      }

      if (!isEffective) {
        valueHtml += ` <span class="badge-pending fy-inline-pending" title="Pendente de efetivação">Pend.</span>`;
      }

      const receiptHtml = t.receipt_url 
        ? `<button class="btn-receipt" onclick="viewReceipt(${t.id})" aria-label="Ver Comprovante" title="Ver Recibo" style="background: var(--fy-soft); border: 1px solid color-mix(in srgb, var(--fy-600) 35%, transparent); border-radius: 7px; width: 26px; height: 26px; cursor: pointer; color: var(--fy-mark); display: inline-flex; align-items: center; justify-content: center;">
             <i data-lucide="image" style="width: 13px; height: 13px;"></i>
           </button>` 
        : '<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>';

      const cleanDescText = cleanDescription(t.description);

      return `
        <tr>
          <td>${formatDate(t.date)}</td>
          <td style="font-weight: 500;"><span class="fy-cell-ellipsis" title="${escapeHtml(cleanDescText)}">${escapeHtml(cleanDescText)}</span>${tagHtml}</td>
          <td>
            <span class="badge-category" style="background-color: ${cat ? cat.color + '22' : 'var(--fy-soft)'}; color: ${cat ? cat.color : 'var(--fy-text)'}; border: 1px solid ${cat ? cat.color + '44' : 'color-mix(in srgb, var(--fy-600) 30%, transparent)'}">
              ${t.payment_method === 'transfer' ? 'Transferência' : (cat ? escapeHtml(cat.name) : 'Geral')}
            </span>
          </td>
          <td>${escapeHtml(whoLaunched)}</td>
          <td><span class="fy-cell-ellipsis-sm">${pmLabel}</span></td>
          <td style="text-align: center;">${t.installments > 1 ? `${t.installments}x` : 'À vista'}</td>
          <td style="text-align: right; white-space: nowrap;">${valueHtml}</td>
          <td style="text-align: center;">${receiptHtml}</td>
        </tr>
      `;
    }).join('');
  }

  // Renderizar controles de paginação de relatórios
  const repPaginationContainer = document.getElementById('reports-pagination-container');
  if (repPaginationContainer) {
    if (totalItems === 0) {
      repPaginationContainer.innerHTML = '';
    } else {
      repPaginationContainer.innerHTML = `
        <div class="page-size-selector">
          <span>Exibir:</span>
          <select aria-label="Quantidade de itens por página nos relatórios" onchange="changeReportsPageSize(this.value)">
            <option value="10" ${repLimit === 10 ? 'selected' : ''}>10 por página</option>
            <option value="25" ${repLimit === 25 ? 'selected' : ''}>25 por página</option>
            <option value="50" ${repLimit === 50 ? 'selected' : ''}>50 por página</option>
            <option value="100" ${repLimit === 100 ? 'selected' : ''}>100 por página</option>
          </select>
          <span style="margin-left: 8px; font-size: 0.82rem; color: var(--text-muted);">
            (${startIndex + 1} - ${Math.min(endIndex, totalItems)} de ${totalItems})
          </span>
        </div>
        <div style="display: flex; gap: 8px; align-items: center;" aria-label="Navegação de páginas do relatório">
          <button class="pagination-btn" 
                  aria-label="Página anterior"
                  onclick="changeReportsPage(${state.reportsPage - 1})" 
                  ${state.reportsPage === 1 ? 'disabled' : ''}>
            <i data-lucide="chevron-left" style="width: 14px; height: 14px;"></i> Anterior
          </button>
          <span style="font-size: 0.85rem; color: #fff; font-weight: 500; padding: 0 10px;" aria-live="polite">
            ${state.reportsPage} / ${totalPages}
          </span>
          <button class="pagination-btn" 
                  aria-label="Próxima página"
                  onclick="changeReportsPage(${state.reportsPage + 1})" 
                  ${state.reportsPage === totalPages ? 'disabled' : ''}>
            Próxima <i data-lucide="chevron-right" style="width: 14px; height: 14px;"></i>
          </button>
        </div>
      `;
    }
  }

  lucide.createIcons();
}

window.changeReportsPage = function(page) {
  state.reportsPage = page;
  renderReportsTable();
};

window.changeReportsPageSize = function(size) {
  state.reportsLimit = parseInt(size) || 25;
  state.reportsPage = 1;
  renderReportsTable();
};

// Event Listeners dos Filtros de Relatório
document.getElementById('rep-start-date').addEventListener('change', renderReportsTable);
document.getElementById('rep-end-date').addEventListener('change', renderReportsTable);
document.getElementById('rep-type').addEventListener('change', renderReportsTable);
document.getElementById('rep-category').addEventListener('change', renderReportsTable);
document.getElementById('rep-account').addEventListener('change', renderReportsTable);
document.getElementById('rep-card').addEventListener('change', renderReportsTable);
document.getElementById('rep-tag').addEventListener('change', renderReportsTable);

document.getElementById('clear-reports-filters-btn').addEventListener('click', () => {
  document.getElementById('rep-start-date').value = '';
  document.getElementById('rep-end-date').value = '';
  document.getElementById('rep-type').value = '';
  document.getElementById('rep-category').value = '';
  document.getElementById('rep-account').value = '';
  document.getElementById('rep-card').value = '';
  document.getElementById('rep-tag').value = '';
  renderReportsTable();
});

// Exportar Relatório Filtrado em CSV
document.getElementById('export-filtered-csv-btn').addEventListener('click', () => {
  const dataToExport = state.filteredReports || state.transactions;
  if (dataToExport.length === 0) {
    alert('Nenhum lançamento para exportar.');
    return;
  }

  let csvContent = '\uFEFF'; // UTF-8 BOM
  csvContent += 'Data;Descrição;Categoria;Quem Lançou;Forma Pagamento;Parcelas;Valor (R$)\n';

  dataToExport.forEach(t => {
    const catIdNum = t.category_id || t.categoryId;
    const cat = state.categories.find(c => c.id === catIdNum);
    const usr = state.users.find(u => u.id === t.user_id || u.id === t.userId);
    const whoLaunched = usr ? usr.name : 'Família';
    
    let method = '';
    if (t.payment_method === 'card' || t.paymentMethod === 'card') {
      method = 'Cartão de Crédito';
    } else if (t.payment_method === 'transfer' || t.paymentMethod === 'transfer') {
      method = 'Transferência entre contas';
    } else {
      method = 'Débito em Conta';
    }

    const installments = t.installments > 1 ? `${t.installments}x` : 'À vista';
    const catName = t.payment_method === 'transfer' ? 'Transferência' : (cat ? cat.name : 'Geral');

    csvContent += `"${formatDate(t.date)}";"${cleanDescription(t.description)}";"${catName}";"${whoLaunched}";"${method}";"${installments}";"${parseFloat(t.amount).toFixed(2)}"\n`;
  });

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `familymoney_relatorio_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
});

// Modal de Recibos
window.viewReceipt = function(txId) {
  const tx = state.transactions.find(t => t.id === parseInt(txId) || t.id === txId);
  if (tx && tx.receipt_url) {
    document.getElementById('receipt-modal-img').src = tx.receipt_url;
    document.getElementById('receipt-modal').classList.remove('hide');
  } else {
    alert('Nenhum comprovante disponível para esta transação.');
  }
};

const closeReceiptModalBtn = document.getElementById('close-receipt-modal-btn');
if (closeReceiptModalBtn) {
  closeReceiptModalBtn.addEventListener('click', () => {
    document.getElementById('receipt-modal').classList.add('hide');
    document.getElementById('receipt-modal-img').src = '';
  });
}

function updateDiagnostics(errMessage = null) {
  if (errMessage) {
    state.lastError = errMessage;
  }
  
  const dbStatusEl = document.getElementById('diag-db-status');
  const dbUrlEl = document.getElementById('diag-db-url');
  const lastErrEl = document.getElementById('diag-last-error');
  
  if (dbStatusEl) {
    dbStatusEl.textContent = state.supabase ? 'Conectado' : 'Desconectado';
    dbStatusEl.style.color = state.supabase ? 'var(--neon-green)' : 'var(--neon-red)';
  }
  
  if (dbUrlEl && state.supabase) {
    dbUrlEl.textContent = 'Verificando motor de persistência...';
    fetch(`/api/status?_t=${Date.now()}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(st => {
        if (!st) return;
        if (st.engine === 'postgresql') {
          dbStatusEl.textContent = 'Conectado (PostgreSQL)';
          dbStatusEl.style.color = 'var(--fy-text)';
          dbUrlEl.textContent = 'PostgreSQL persistente via DATABASE_URL';
        } else {
          dbStatusEl.textContent = 'Arquivo Local (Atenção!)';
          dbStatusEl.style.color = 'var(--fy-amber)';
          dbUrlEl.textContent = `${st.data_dir || '/app/data'} — Configure DATABASE_URL ou volume persistente /app/data no Coolify`;
        }
      })
      .catch(() => {
        dbUrlEl.textContent = 'Configurado via API local';
      });
  }
  
  if (lastErrEl) {
    lastErrEl.textContent = state.lastError || 'Nenhum';
    lastErrEl.style.color = state.lastError ? 'var(--neon-red)' : 'var(--text-muted)';
  }
  
  const mappings = {
    'diag-count-accounts': state.accounts?.length || 0,
    'diag-count-cards': state.cards?.length || 0,
    'diag-count-fixed': state.fixedItems?.length || 0,
    'diag-count-categories': state.categories?.length || 0,
    'diag-count-transactions': state.transactions?.length || 0,
    'diag-count-paid-bills': state.paidCardBills?.length || 0,
    'diag-count-users': state.users?.length || 0
  };
  
  for (const [id, count] of Object.entries(mappings)) {
    const el = document.getElementById(id);
    if (el) el.textContent = count;
  }
}

window.exportBackupJson = function() {
  window.location.href = `/api/backup/export?_t=${Date.now()}`;
  showBgJobToast('Baixando backup completo em JSON...', 2800, true);
};

window.importBackupJson = async function(fileInput) {
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const txCount = Array.isArray(parsed.transactions) ? parsed.transactions.length : (parsed.tables?.transactions?.records?.length || 0);
    const fxCount = Array.isArray(parsed.fixed_items) ? parsed.fixed_items.length : (parsed.tables?.fixed_items?.records?.length || 0);
    if (!confirm(`Restaurar dados do arquivo "${file.name}"?\n\n• ${txCount} transações\n• ${fxCount} contas fixas\n\nOs dados financeiros atuais serão substituídos pelos do arquivo.`)) {
      fileInput.value = '';
      return;
    }
    beginMutation();
    showBgJobToast('Importando backup JSON...');
    const res = await fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed)
    });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || 'Falha ao importar JSON');
    await loadAllData();
    showBgJobToast('Backup JSON importado e sincronizado com sucesso!', 3500, true);
  } catch (err) {
    alert('Erro ao importar backup JSON: ' + err.message);
  } finally {
    endMutation();
    fileInput.value = '';
  }
};

// Listener de clique para abrir o Modal de Diagnóstico do Desenvolvedor
const devDiagTrigger = document.getElementById('dev-diag-trigger');
const devDiagModal = document.getElementById('dev-diag-modal');
const devDiagClose = document.getElementById('dev-diag-close');

if (devDiagTrigger && devDiagModal) {
  devDiagTrigger.addEventListener('click', () => {
    const diagUserObj = document.getElementById('diag-user-obj');
    if (diagUserObj) {
      diagUserObj.textContent = JSON.stringify(state.user, null, 2);
    }

    const diagSbConn = document.getElementById('diag-sb-conn');
    if (diagSbConn) {
      diagSbConn.textContent = state.supabase ? 'Conectado com Sucesso' : 'Desconectado';
      diagSbConn.style.color = state.supabase ? '#22c55e' : '#ef4444';
    }

    document.getElementById('diag-reg-accounts').textContent = state.accounts?.length || 0;
    document.getElementById('diag-reg-cards').textContent = state.cards?.length || 0;
    document.getElementById('diag-reg-categories').textContent = state.categories?.length || 0;
    document.getElementById('diag-reg-transactions').textContent = state.transactions?.length || 0;

    const diagDomAdmin = document.getElementById('diag-dom-admin');
    const adminEl = document.getElementById('view-admin');
    if (diagDomAdmin && adminEl) {
      const display = window.getComputedStyle(adminEl).display;
      const opacity = window.getComputedStyle(adminEl).opacity;
      const w = adminEl.offsetWidth;
      const h = adminEl.offsetHeight;
      const htmlLen = adminEl.innerHTML ? adminEl.innerHTML.length : 0;
      
      let parentTrace = [];
      let parent = adminEl.parentElement;
      while (parent) {
        const pDisplay = window.getComputedStyle(parent).display;
        const pOpacity = window.getComputedStyle(parent).opacity;
        const pId = parent.id ? '#' + parent.id : '';
        const pClass = parent.className ? '.' + parent.className.replace(/\s+/g, '.') : '';
        parentTrace.push(`&nbsp;&nbsp;↳ ${parent.tagName.toLowerCase()}${pId}${pClass} (Disp: ${pDisplay}, Opac: ${pOpacity})`);
        parent = parent.parentElement;
      }
      
      diagDomAdmin.innerHTML = `
        <span style="color: #22c55e;">Existe no HTML</span><br>
        • Display: ${display}<br>
        • Opacity: ${opacity}<br>
        • Tamanho: ${w}x${h}px<br>
        • Caracteres HTML: ${htmlLen}<br>
        • Classes: ${adminEl.className}<br>
        <strong>Rastro de Pais:</strong><br>
        ${parentTrace.join('<br>')}
      `;
    }

    const diagLastErrStr = document.getElementById('diag-last-err-str');
    if (diagLastErrStr) {
      diagLastErrStr.textContent = state.lastError || 'Nenhum erro registrado';
    }

    devDiagModal.classList.remove('hide');
  });
}

// ================= CALCULADORA FINANCEIRA =================
window.switchCalcSubTab = function(subTabId) {
  document.querySelectorAll('.calc-sub-view').forEach(view => {
    view.classList.add('hide');
  });
  document.getElementById(subTabId).classList.remove('hide');
  
  document.querySelectorAll('.admin-tabs button').forEach(btn => {
    btn.classList.remove('active');
  });
  
  const activeBtnId = 'tab-btn-' + subTabId;
  const activeBtn = document.getElementById(activeBtnId);
  if (activeBtn) activeBtn.classList.add('active');
  
  lucide.createIcons();
};

window.calculateInvestments = function() {
  const initial = parseFloat(document.getElementById('invest-initial').value) || 0;
  const monthly = parseFloat(document.getElementById('invest-monthly').value) || 0;
  let rate = parseFloat(document.getElementById('invest-rate').value) || 0;
  const rateType = document.getElementById('invest-rate-type').value;
  let period = parseInt(document.getElementById('invest-period').value) || 0;
  const periodType = document.getElementById('invest-period-type').value;

  const months = periodType === 'years' ? period * 12 : period;
  let monthlyRateDecimal = 0;
  
  if (rateType === 'yearly') {
    monthlyRateDecimal = Math.pow(1 + (rate / 100), 1 / 12) - 1;
  } else {
    monthlyRateDecimal = rate / 100;
  }

  let totalAccumulated = initial;
  let totalInvested = initial;

  for (let i = 0; i < months; i++) {
    totalAccumulated = totalAccumulated * (1 + monthlyRateDecimal) + monthly;
    totalInvested += monthly;
  }

  const interestEarned = totalAccumulated - totalInvested;

  document.getElementById('invest-res-total').textContent = formatCurrency(totalAccumulated);
  document.getElementById('invest-res-invested').textContent = formatCurrency(totalInvested);
  document.getElementById('invest-res-interest').textContent = formatCurrency(interestEarned);

  const durationStr = periodType === 'years' 
    ? `${period} ano(s) (${months} meses)` 
    : `${period} mês(es)`;

  document.getElementById('invest-res-text').innerHTML = `
    Investindo <strong>${formatCurrency(initial)}</strong> de início mais <strong>${formatCurrency(monthly)}/mês</strong> 
    durante <strong>${durationStr}</strong> com rentabilidade de <strong>${rate}% ${rateType === 'yearly' ? 'a.a.' : 'a.m.'}</strong>, 
    seu patrimônio crescerá <strong>${((totalAccumulated / totalInvested - 1) * 100).toFixed(1)}%</strong> sobre o valor total investido.
  `;
};

window.calculateFinance = function() {
  const total = parseFloat(document.getElementById('finance-total').value) || 0;
  const downpayment = parseFloat(document.getElementById('finance-downpayment').value) || 0;
  const yearlyRate = parseFloat(document.getElementById('finance-rate').value) || 0;
  const termMonths = parseInt(document.getElementById('finance-term').value) || 0;
  const system = document.getElementById('finance-system').value;

  const fundedAmount = total - downpayment;
  if (fundedAmount <= 0) {
    alert('O valor da entrada deve ser menor que o valor total do bem!');
    return;
  }

  const monthlyRateDecimal = (yearlyRate / 100) / 12;
  let totalPaid = 0;
  let firstInstallment = 0;
  let lastInstallment = 0;

  if (system === 'price') {
    if (monthlyRateDecimal === 0) {
      firstInstallment = fundedAmount / termMonths;
    } else {
      firstInstallment = fundedAmount * (monthlyRateDecimal * Math.pow(1 + monthlyRateDecimal, termMonths)) / (Math.pow(1 + monthlyRateDecimal, termMonths) - 1);
    }
    lastInstallment = firstInstallment;
    totalPaid = firstInstallment * termMonths;
  } else {
    const amortization = fundedAmount / termMonths;
    let remainingBalance = fundedAmount;
    
    for (let m = 1; m <= termMonths; m++) {
      const interest = remainingBalance * monthlyRateDecimal;
      const installment = amortization + interest;
      
      if (m === 1) firstInstallment = installment;
      if (m === termMonths) lastInstallment = installment;
      
      totalPaid += installment;
      remainingBalance -= amortization;
    }
  }

  const totalInterest = totalPaid - fundedAmount;

  document.getElementById('finance-res-funded').textContent = formatCurrency(fundedAmount);
  document.getElementById('finance-res-total').textContent = formatCurrency(totalPaid + downpayment);
  document.getElementById('finance-res-interest').textContent = formatCurrency(totalInterest);

  if (system === 'price') {
    document.getElementById('finance-res-first-label').textContent = 'Prestação Mensal (Fixa)';
    document.getElementById('finance-res-first').textContent = formatCurrency(firstInstallment);
  } else {
    document.getElementById('finance-res-first-label').textContent = 'Prestação Inicial / Final';
    document.getElementById('finance-res-first').innerHTML = `${formatCurrency(firstInstallment)} <span style="font-size: 0.75rem; color: var(--text-muted);">/ ${formatCurrency(lastInstallment)}</span>`;
  }

  document.getElementById('finance-res-text').innerHTML = `
    Para financiar <strong>${formatCurrency(fundedAmount)}</strong> (total de ${formatCurrency(total)} menos entrada de ${formatCurrency(downpayment)}) 
    em <strong>${termMonths} meses</strong> a uma taxa de <strong>${yearlyRate}% a.a.</strong> no sistema <strong>${system.toUpperCase()}</strong>: 
    você pagará um total de <strong>${formatCurrency(totalInterest)}</strong> apenas em juros, o que representa <strong>${((totalInterest / fundedAmount) * 100).toFixed(1)}%</strong> do valor financiado.
  `;
};

window.calculateCompare = function() {
  const initial = parseFloat(document.getElementById('compare-initial').value) || 0;
  const rate = parseFloat(document.getElementById('compare-rate').value) || 0;
  const period = parseInt(document.getElementById('compare-period').value) || 0;

  const rateDecimal = rate / 100;
  const totalSimple = initial * (1 + rateDecimal * period);
  const totalCompound = initial * Math.pow(1 + rateDecimal, period);
  const diff = totalCompound - totalSimple;

  document.getElementById('compare-res-simple').textContent = formatCurrency(totalSimple);
  document.getElementById('compare-res-compound').textContent = formatCurrency(totalCompound);
  document.getElementById('compare-res-diff').textContent = formatCurrency(diff);

  document.getElementById('compare-res-text').innerHTML = `
    Investindo <strong>${formatCurrency(initial)}</strong> por <strong>${period} meses</strong> com taxa de <strong>${rate}% a.m.</strong>: 
    Os juros compostos rendem <strong>${formatCurrency(totalCompound - initial)}</strong> no total, enquanto os juros simples renderiam <strong>${formatCurrency(totalSimple - initial)}</strong>. 
    O efeito dos "juros sobre juros" gerou um ganho adicional de <strong>${formatCurrency(diff)}</strong> (<strong>${((diff / (totalSimple - initial)) * 100).toFixed(1)}%</strong> a mais).
  `;
};

if (devDiagClose && devDiagModal) {
  devDiagClose.addEventListener('click', () => {
    devDiagModal.classList.add('hide');
  });
}

// ================= FILTROS E PAGINAÇÃO DE LANÇAMENTOS =================
window.clearTxFilters = function() {
  document.getElementById('tx-filter-payment-method').value = '';
  document.getElementById('tx-filter-category').value = '';
  document.getElementById('tx-filter-min-val').value = '';
  document.getElementById('tx-filter-start-date').value = '';
  document.getElementById('tx-filter-end-date').value = '';
  state.transactionsPage = 1;
  renderTransactionsTable();
};

window.toggleSelectAllTransactions = function(selectAllCheckbox) {
  const checkboxes = document.querySelectorAll('.tx-select-row');
  checkboxes.forEach(cb => cb.checked = selectAllCheckbox.checked);
};

window.changeTxPage = function(page) {
  state.transactionsPage = page;
  renderTransactionsTable();
};

window.changeTxPageSize = function(size) {
  state.transactionsLimit = parseInt(size) || 25;
  state.transactionsPage = 1;
  renderTransactionsTable();
};

window.exportSelectedTransactionsPDF = function() {
  const checkedBoxes = document.querySelectorAll('.tx-select-row:checked');
  if (checkedBoxes.length === 0) {
    alert('Selecione ao menos um lançamento na tabela usando a caixa de seleção lateral.');
    return;
  }
  
  showBgJobToast('Preparando documento de conferência para impressão...', 2500);

  const selectedIds = Array.from(checkedBoxes).map(cb => parseInt(cb.value));
  const selectedTxs = state.transactions.filter(t => selectedIds.includes(t.id));
  
  // Ordenar por data decrescente
  selectedTxs.sort((a, b) => new Date(b.date) - new Date(a.date));
  
  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) {
    alert('Por favor, permita pop-ups para gerar o documento de conferência manual.');
    return;
  }
  
  let rowsHtml = selectedTxs.map((t, idx) => {
    const cat = state.lookupMaps.categories.get(t.category_id || t.categoryId);
    const tag = state.lookupMaps.tags.get(t.tag_id || t.tagId);
    const tagText = tag ? ` #${tag.name}` : '';
    const usr = state.lookupMaps.users.get(t.user_id || t.userId);
    const whoLaunched = usr ? usr.name : 'Família';
    
    let pm = '';
    if (t.payment_method === 'card' || t.paymentMethod === 'card') {
      const card = state.lookupMaps.cards.get(t.card_id || t.cardId);
      pm = `Cartão (${card ? card.name : 'N/A'})`;
    } else if (t.payment_method === 'transfer' || t.paymentMethod === 'transfer') {
      pm = 'Transferência';
    } else {
      const acc = state.lookupMaps.accounts.get(t.account_id || t.accountId);
      pm = `Conta (${acc ? acc.name : 'N/A'})`;
    }

    const finalType = resolveTransactionType(t, cat);
    let valColor = '#000';
    let valPrefix = '';
    
    if (finalType === 'transfer') {
      valColor = '#4f46e5';
    } else if (finalType === 'income') {
      valColor = '#16a34a';
      valPrefix = '+';
    } else {
      valColor = '#dc2626';
      valPrefix = '-';
    }

    return `
      <tr>
        <td style="border: 1px solid #ddd; padding: 8px; text-align: center; font-family: monospace;">[ &nbsp; ]</td>
        <td style="border: 1px solid #ddd; padding: 8px;">${formatDate(t.date)}</td>
        <td style="border: 1px solid #ddd; padding: 8px; font-weight: 500;">${cleanDescription(t.description)}${tagText}</td>
        <td style="border: 1px solid #ddd; padding: 8px;">${cat ? cat.name : 'Geral'}</td>
        <td style="border: 1px solid #ddd; padding: 8px;">${whoLaunched}</td>
        <td style="border: 1px solid #ddd; padding: 8px;">${pm}</td>
        <td style="border: 1px solid #ddd; padding: 8px; font-weight: bold; color: ${valColor}; text-align: right;">${valPrefix}${formatCurrency(t.amount)}</td>
      </tr>
    `;
  }).join('');

  printWindow.document.write(`
    <html>
      <head>
        <title>Family Money - Conferência Manual</title>
        <style>
          body { font-family: 'Segoe UI', Arial, sans-serif; color: #333; margin: 30px; line-height: 1.5; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #a855f7; padding-bottom: 15px; margin-bottom: 25px; }
          .title { font-size: 1.6rem; font-weight: bold; color: #6b21a8; }
          table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 0.88rem; }
          th { background: #f3f4f6; border: 1px solid #ddd; padding: 12px 10px; text-align: left; font-weight: 600; }
          td { border: 1px solid #ddd; padding: 10px 8px; text-align: left; }
          tr:nth-child(even) { background-color: #f9fafb; }
          .footer { margin-top: 40px; text-align: center; font-size: 0.8rem; color: #999; border-top: 1px solid #eee; padding-top: 15px; }
          @media print {
            body { margin: 15px; }
            button { display: none; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <div class="title">Family Money</div>
            <div style="font-size: 0.85rem; color: #555; font-weight: 500;">Planilha de Conferência Manual</div>
          </div>
          <div style="text-align: right; font-size: 0.85rem; color: #666;">
            <strong>Gerado em:</strong> ${new Date().toLocaleString('pt-BR')}
          </div>
        </div>
        
        <p style="font-size: 0.92rem; color: #4b5563; margin-bottom: 20px;">
          Esta lista de batimento contém <strong>${selectedTxs.length} lançamento(s)</strong> selecionado(s). Use os campos de marcação <strong>[ &nbsp; ]</strong> à esquerda para conciliar fisicamente seus extratos.
        </p>

        <table>
          <thead>
            <tr>
              <th style="width: 60px; text-align: center;">Conf.</th>
              <th style="width: 90px;">Data</th>
              <th>Descrição / Lançamento</th>
              <th>Categoria</th>
              <th>Quem Lançou</th>
              <th>Forma Pagto.</th>
              <th style="text-align: right; width: 120px;">Valor</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        
        <div class="footer">
          Family Money v5.4 - Sistema de Gestão Financeira Familiar
        </div>
        
        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          }
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
};

// ================= AGENTE ESPECIALISTA IA 24H (MORGAN) =================

// 1. Cálculo de Saúde Financeira Familiar (0 a 100)
function calculateFinancialHealthScore() {
  const accounts = state.accounts || [];
  const forecast = state.forecast || [];

  // Liquidez total disponível em contas correntes e poupança
  const totalLiquid = accounts.reduce((acc, a) => acc + (parseFloat(a.balance || 0)), 0);

  // Mês atual da projeção
  const currentMonthForecast = forecast[0] || { totalIncomes: 0, totalExpenses: 0, cardBills: [] };
  const monthlyIncome = parseFloat(currentMonthForecast.totalIncomes || 0);
  const monthlyExpenses = parseFloat(currentMonthForecast.totalExpenses || 0);

  // Taxa de Poupança / Superávit
  const netSurplus = monthlyIncome - monthlyExpenses;
  const savingsRate = monthlyIncome > 0 ? (netSurplus / monthlyIncome) : 0;

  // Cobertura de Emergência (em meses de despesa)
  const monthlyBurn = monthlyExpenses > 0 ? monthlyExpenses : 1;
  const coverageMonths = totalLiquid > 0 ? (totalLiquid / monthlyBurn) : 0;

  // Comprometimento de Renda com Faturas de Cartão
  const totalCardBills = (currentMonthForecast.cardBills || []).reduce((sum, b) => sum + parseFloat(b.amount || 0), 0);
  const cardDebtRatio = monthlyIncome > 0 ? (totalCardBills / monthlyIncome) : 0;

  // Cálculo de Pontuação (0 - 100)
  // Poupança (0 - 35 pts)
  let savingsPts = 0;
  if (savingsRate >= 0.25) savingsPts = 35;
  else if (savingsRate >= 0.15) savingsPts = 28;
  else if (savingsRate >= 0.05) savingsPts = 20;
  else if (savingsRate > 0) savingsPts = 12;
  else savingsPts = 0;

  // Liquidez / Reserva de Emergência (0 - 35 pts)
  let liquidityPts = 0;
  if (coverageMonths >= 6) liquidityPts = 35;
  else if (coverageMonths >= 3) liquidityPts = 28;
  else if (coverageMonths >= 1) liquidityPts = 18;
  else if (coverageMonths >= 0.5) liquidityPts = 10;
  else liquidityPts = 4;

  // Risco de Cartões / Dívida (0 - 30 pts)
  let debtPts = 0;
  if (cardDebtRatio <= 0.30) debtPts = 30;
  else if (cardDebtRatio <= 0.50) debtPts = 22;
  else if (cardDebtRatio <= 0.70) debtPts = 14;
  else if (cardDebtRatio <= 0.90) debtPts = 6;
  else debtPts = 0;

  const totalScore = Math.min(100, Math.max(5, savingsPts + liquidityPts + debtPts));

  let badge = 'Excelente';
  let badgeColor = '#10b981';
  let desc = 'Fluxo de caixa saudável e excelente liquidez.';

  if (totalScore >= 80) {
    badge = 'Excelente';
    badgeColor = '#10b981';
    desc = 'Ótimo controle orçamentário e ampla reserva de segurança.';
  } else if (totalScore >= 65) {
    badge = 'Saudável';
    badgeColor = '#06b6d4';
    desc = 'Orçamento equilibrado com boa margem operacional.';
  } else if (totalScore >= 50) {
    badge = 'Atenção';
    badgeColor = '#f59e0b';
    desc = 'Despesas e cartões estão consumindo grande parte da receita.';
  } else {
    badge = 'Crítico';
    badgeColor = '#ff453a';
    desc = 'Risco de liquidez. Recomenda-se corte urgente em supérfluos.';
  }

  return {
    score: totalScore,
    badge,
    badgeColor,
    desc,
    totalLiquid,
    monthlyIncome,
    monthlyExpenses,
    savingsRate: (savingsRate * 100).toFixed(1),
    coverageMonths: coverageMonths.toFixed(1),
    totalCardBills,
    cardDebtRatio: (cardDebtRatio * 100).toFixed(1)
  };
}

// 2. Análise de Float e Decisão de Cartões
function getCardsFloatAnalysis() {
  const cards = state.cards || [];
  if (!cards.length) return [];

  const today = new Date();
  const currentDay = today.getDate();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const todayStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(currentDay).padStart(2, '0')}`;

  const analysis = cards.map(card => {
    const closingDay = parseInt(card.closing_day || card.closingDay || 1, 10);
    const dueDay = parseInt(card.due_day || card.dueDay || 10, 10);

    const billTarget = getCardPaymentMonthAndYear(todayStr, closingDay, dueDay);
    const dueDate = new Date(billTarget.year, billTarget.month, dueDay, 12, 0, 0);

    const diffTime = dueDate.getTime() - today.getTime();
    const floatDays = Math.max(1, Math.round(diffTime / (1000 * 60 * 60 * 24)));

    let daysUntilClosing = 0;
    if (currentDay <= closingDay) {
      daysUntilClosing = closingDay - currentDay;
    } else {
      const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
      daysUntilClosing = (daysInMonth - currentDay) + closingDay;
    }

    let statusTip = '';
    let recommendationLevel = 'neutral';

    if (currentDay === closingDay) {
      statusTip = 'Fatura fecha HOJE! Compras tarde podem ir para o mês que vem, mas requer atenção.';
      recommendationLevel = 'warning';
    } else if (currentDay === closingDay + 1 || currentDay === closingDay + 2) {
      statusTip = '🔥 Fatura recém-fechada! Máximo prazo sem juros para pagar.';
      recommendationLevel = 'recommended';
    } else if (daysUntilClosing <= 3) {
      statusTip = `Fatura fecha em ${daysUntilClosing} dia(s). Aguarde o fechamento para mais prazo.`;
      recommendationLevel = 'warning';
    } else {
      statusTip = `Prazo de ${floatDays} dias até o vencimento da fatura.`;
      recommendationLevel = 'neutral';
    }

    return {
      card,
      id: card.id,
      name: card.name,
      color: card.color || '#3b82f6',
      closingDay,
      dueDay,
      floatDays,
      daysUntilClosing,
      dueDateFormatted: dueDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }),
      statusTip,
      recommendationLevel
    };
  });

  analysis.sort((a, b) => b.floatDays - a.floatDays);
  return analysis;
}

// 3. Detecção de Despesas Crescentes & Supérfluos
function detectExpenseAnomalies() {
  const transactions = state.transactions || [];
  const categories = state.categories || [];
  const catMap = state.lookupMaps && state.lookupMaps.categories ? state.lookupMaps.categories : new Map();

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const discretionaryKeywords = [
    'lazer', 'delivery', 'restaurante', 'alimentação fora', 'fast food',
    'ifood', 'streaming', 'netflix', 'assinatura', 'viagem', 'shopping',
    'roupas', 'jogos', 'games', 'bar', 'café', 'eletrônicos'
  ];

  const currentMonthByCat = {};
  const pastMonthsByCat = {};

  transactions.forEach(t => {
    if (t.type === 'income' || t.amount > 0) return;
    const amount = Math.abs(parseFloat(t.amount || 0));
    if (amount <= 0) return;

    const tDate = t.date ? t.date.substring(0, 7) : '';
    const catId = t.category_id || t.categoryId;
    const catObj = catMap.get(catId) || categories.find(c => c.id === catId);
    const catName = catObj ? catObj.name : 'Outros';

    if (tDate === currentMonthKey) {
      currentMonthByCat[catName] = (currentMonthByCat[catName] || 0) + amount;
    } else {
      pastMonthsByCat[catName] = pastMonthsByCat[catName] || [];
      pastMonthsByCat[catName].push(amount);
    }
  });

  const anomalies = [];
  let totalSuperfluous = 0;

  Object.entries(currentMonthByCat).forEach(([catName, spent]) => {
    const isDiscretionary = discretionaryKeywords.some(kw => catName.toLowerCase().includes(kw));
    const pastAmounts = pastMonthsByCat[catName] || [];
    const pastAvg = pastAmounts.length ? (pastAmounts.reduce((a, b) => a + b, 0) / Math.max(1, pastAmounts.length / 3)) : spent;

    let growthPct = 0;
    if (pastAvg > 0) {
      growthPct = ((spent - pastAvg) / pastAvg) * 100;
    }

    if (isDiscretionary) {
      totalSuperfluous += spent;
    }

    if (isDiscretionary || growthPct >= 20 || spent > 500) {
      anomalies.push({
        category: catName,
        spent,
        pastAvg,
        growthPct: Math.round(growthPct),
        isDiscretionary,
        potentialSaving: (spent * 0.20),
        tip: growthPct > 25
          ? `Alta de +${Math.round(growthPct)}% sobre o histórico. Oportunidade de corte imediato.`
          : `Gasto discricionário. Reduzir 20% devolve ${formatCurrency(spent * 0.20)}/mês para a reserva.`
      });
    }
  });

  anomalies.sort((a, b) => b.spent - a.spent);

  return {
    anomalies: anomalies.slice(0, 5),
    totalSuperfluous
  };
}

// 4. Renderização Completa da Aba Especialista IA
function renderAiAgentTab() {
  const health = calculateFinancialHealthScore();
  const cardAnalysis = getCardsFloatAnalysis();
  const anomalyData = detectExpenseAnomalies();

  // Score
  const scoreValEl = document.getElementById('ai-health-score-val');
  const scoreBadgeEl = document.getElementById('ai-health-score-badge');
  const scoreDescEl = document.getElementById('ai-health-score-desc');
  const scoreBarEl = document.getElementById('ai-health-score-bar');

  if (scoreValEl) scoreValEl.textContent = health.score;
  if (scoreBadgeEl) {
    scoreBadgeEl.textContent = health.badge;
    scoreBadgeEl.style.color = health.badgeColor;
    scoreBadgeEl.style.backgroundColor = `${health.badgeColor}22`;
  }
  if (scoreDescEl) scoreDescEl.textContent = health.desc;
  if (scoreBarEl) {
    scoreBarEl.style.width = `${health.score}%`;
    scoreBarEl.style.background = health.badgeColor;
  }

  // Melhor Cartão
  const bestCardNameEl = document.getElementById('ai-best-card-name');
  const bestCardDaysEl = document.getElementById('ai-best-card-days');
  const bestCardReasonEl = document.getElementById('ai-best-card-reason');

  if (cardAnalysis.length > 0) {
    const best = cardAnalysis[0];
    if (bestCardNameEl) bestCardNameEl.textContent = best.name;
    if (bestCardDaysEl) bestCardDaysEl.textContent = `Até ${best.floatDays} dias de prazo`;
    if (bestCardReasonEl) bestCardReasonEl.textContent = `Vence em ${best.dueDateFormatted}. ${best.statusTip}`;
  } else {
    if (bestCardNameEl) bestCardNameEl.textContent = 'Nenhum cartão';
    if (bestCardDaysEl) bestCardDaysEl.textContent = 'Configure em Administração';
    if (bestCardReasonEl) bestCardReasonEl.textContent = 'Cadastre cartões com dia de fechamento e vencimento.';
  }

  // Supérfluos
  const superfluousValEl = document.getElementById('ai-superfluous-val');
  const superfluousCatEl = document.getElementById('ai-superfluous-cat');
  const superfluousRecEl = document.getElementById('ai-superfluous-rec');

  if (superfluousValEl) superfluousValEl.textContent = formatCurrency(anomalyData.totalSuperfluous);
  if (superfluousCatEl) {
    if (anomalyData.anomalies.length > 0) {
      superfluousCatEl.textContent = `Maior foco em: ${escapeHtml(anomalyData.anomalies[0].category)}`;
    } else {
      superfluousCatEl.textContent = 'Sem supérfluos anômalos';
    }
  }
  if (superfluousRecEl) {
    const potSaving = anomalyData.totalSuperfluous * 0.20;
    superfluousRecEl.textContent = potSaving > 0
      ? `Cortando 20% você poupa ${formatCurrency(potSaving)}/mês`
      : 'Despesas essenciais bem controladas';
  }

  // Diagnóstico de Liquidez
  const liqStatusEl = document.getElementById('ai-liquidity-status');
  const liqCoverageEl = document.getElementById('ai-liquidity-coverage');
  const liqAlertEl = document.getElementById('ai-liquidity-alert');

  if (liqCoverageEl) liqCoverageEl.textContent = `Cobertura: ${health.coverageMonths} meses`;
  if (liqStatusEl) {
    if (parseFloat(health.coverageMonths) >= 3) {
      liqStatusEl.textContent = 'Reserva Segura';
      liqStatusEl.style.color = '#34d399';
    } else if (parseFloat(health.coverageMonths) >= 1) {
      liqStatusEl.textContent = 'Reserva Moderada';
      liqStatusEl.style.color = '#38bdf8';
    } else {
      liqStatusEl.textContent = 'Atenção à Liquidez';
      liqStatusEl.style.color = '#fbbf24';
    }
  }
  if (liqAlertEl) {
    if (health.totalLiquid < health.totalCardBills) {
      liqAlertEl.textContent = `Faturas (${formatCurrency(health.totalCardBills)}) excedem o saldo bancário (${formatCurrency(health.totalLiquid)}).`;
      liqAlertEl.style.color = '#ff453a';
    } else {
      liqAlertEl.textContent = `Saldo bancário de ${formatCurrency(health.totalLiquid)} cobre as faturas previstas.`;
      liqAlertEl.style.color = '#94a3b8';
    }
  }

  // Matriz de Cartões
  const matrixContainer = document.getElementById('ai-cards-matrix-list');
  if (matrixContainer) {
    if (cardAnalysis.length === 0) {
      matrixContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 0.9rem; text-align: center; padding: 20px;">Nenhum cartão cadastrado em Administração.</div>';
    } else {
      matrixContainer.innerHTML = cardAnalysis.map((item, idx) => {
        const isBest = idx === 0;
        return `
          <div class="ai-card-item ${isBest ? 'recommended' : ''}">
            <div class="ai-card-item-left">
              <div class="ai-card-icon-box" style="background: ${item.color}25; border: 1px solid ${item.color}66; color: ${item.color};">
                <i data-lucide="credit-card" style="width: 20px; height: 20px;"></i>
              </div>
              <div>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <strong style="color: #fff; font-size: 0.95rem;">${escapeHtml(item.name)}</strong>
                  ${isBest ? '<span class="ai-score-badge" style="background: rgba(16, 185, 129, 0.2); color: #34d399; font-weight: 700;">🏆 Recomendado Hoje</span>' : ''}
                </div>
                <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">
                  Fecha dia <strong>${item.closingDay}</strong> &bull; Vence dia <strong>${item.dueDay}</strong> (${item.dueDateFormatted})
                </div>
                <div style="font-size: 0.75rem; color: ${item.recommendationLevel === 'warning' ? '#f59e0b' : '#94a3b8'}; margin-top: 2px;">
                  ${escapeHtml(item.statusTip)}
                </div>
              </div>
            </div>
            <div style="text-align: right;">
              <div style="font-size: 1.15rem; font-weight: 800; color: ${isBest ? '#10b981' : '#f4f4f5'};">
                ${item.floatDays} dias
              </div>
              <small style="font-size: 0.72rem; color: var(--text-muted);">prazo sem juros</small>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Anomalias & Supérfluos
  const anomaliesContainer = document.getElementById('ai-anomalies-list');
  if (anomaliesContainer) {
    if (anomalyData.anomalies.length === 0) {
      anomaliesContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 0.9rem; text-align: center; padding: 20px;">Nenhuma anomalia de gastos detectada neste mês. Orçamento bem disciplinado!</div>';
    } else {
      anomaliesContainer.innerHTML = anomalyData.anomalies.map(anom => {
        return `
          <div style="background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.06); border-radius: 12px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px;">
            <div>
              <div style="display: flex; align-items: center; gap: 8px;">
                <strong style="color: #fff; font-size: 0.9rem;">${escapeHtml(anom.category)}</strong>
                ${anom.growthPct > 0 ? `<span class="badge badge-danger" style="font-size: 0.7rem;">+${anom.growthPct}%</span>` : ''}
              </div>
              <small style="color: var(--text-muted); font-size: 0.78rem; display: block; margin-top: 2px;">
                ${escapeHtml(anom.tip)}
              </small>
            </div>
            <div style="text-align: right; white-space: nowrap;">
              <span style="font-weight: 700; color: #fbbf24; font-size: 0.95rem;">${formatCurrency(anom.spent)}</span>
              <small style="display: block; font-size: 0.72rem; color: #10b981;">Poupança: -${formatCurrency(anom.potentialSaving)}</small>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Preencher Campos da Memória Estratégica da Família
  const familyMem = loadFamilyMemory();
  const goalEl = document.getElementById('memory-family-goal');
  const untouchableEl = document.getElementById('memory-family-untouchable');
  const riskEl = document.getElementById('memory-family-risk');
  if (goalEl) goalEl.value = familyMem.metaPrincipal || '';
  if (untouchableEl) untouchableEl.value = familyMem.despesasInegociaveis || '';
  if (riskEl) riskEl.value = familyMem.perfilRisco || 'Moderado (Reserva Segura + Float Inteligente no CDI)';

  // Motor Ativo
  const engineIndicator = document.getElementById('ai-engine-active-indicator');
  const currentEngine = localStorage.getItem('fm_ai_engine') || 'native';
  const activeGeminiModel = localStorage.getItem('fm_gemini_active_model') || 'gemini-3.8-flash';
  if (engineIndicator) {
    if (currentEngine === 'gemini' && localStorage.getItem('fm_gemini_api_key')) {
      engineIndicator.textContent = `Motor: Google Gemini (${activeGeminiModel} Ativo)`;
    } else {
      engineIndicator.textContent = 'Motor: Analítico Nativo (Ativo & Grátis)';
    }
  }

  initChatWelcomeMessage(health, cardAnalysis);
  lucide.createIcons();
}

// 4.1 Memória Estratégica Persistente da Família
function loadFamilyMemory() {
  const saved = localStorage.getItem('fm_family_memory');
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch(e) {}
  }
  return {
    metaPrincipal: "Construir reserva de liquidez de R$ 50.000 até o final de 2026",
    despesasInegociaveis: "Educação dos filhos, plano de saúde e alimentação essencial",
    perfilRisco: "Moderado (Reserva Segura + Float Inteligente no CDI)"
  };
}

function saveFamilyMemory(fromModal = false) {
  const goalEl = fromModal ? document.getElementById('modal-memory-goal') : document.getElementById('memory-family-goal');
  const untouchableEl = fromModal ? document.getElementById('modal-memory-untouchable') : document.getElementById('memory-family-untouchable');
  const riskEl = fromModal ? document.getElementById('modal-memory-risk') : document.getElementById('memory-family-risk');

  const memory = {
    metaPrincipal: goalEl ? goalEl.value.trim() : "Construir reserva de liquidez de R$ 50.000 até o final de 2026",
    despesasInegociaveis: untouchableEl ? untouchableEl.value.trim() : "Educação dos filhos, plano de saúde e alimentação essencial",
    perfilRisco: riskEl ? riskEl.value : "Moderado (Reserva Segura + Float Inteligente no CDI)"
  };

  localStorage.setItem('fm_family_memory', JSON.stringify(memory));

  // Persistir também no servidor 24/7 (/api/morgan/settings)
  fetch('/api/morgan/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      family_goal: memory.metaPrincipal,
      untouchable_expenses: memory.despesasInegociaveis,
      risk_profile: memory.perfilRisco
    })
  }).catch(() => {});

  // Sincronizar ambos os conjuntos de campos
  const otherGoal = fromModal ? document.getElementById('memory-family-goal') : document.getElementById('modal-memory-goal');
  const otherUntouchable = fromModal ? document.getElementById('memory-family-untouchable') : document.getElementById('modal-memory-untouchable');
  const otherRisk = fromModal ? document.getElementById('memory-family-risk') : document.getElementById('modal-memory-risk');
  if (otherGoal) otherGoal.value = memory.metaPrincipal;
  if (otherUntouchable) otherUntouchable.value = memory.despesasInegociaveis;
  if (otherRisk) otherRisk.value = memory.perfilRisco;

  showToast('Memória estratégica gravada! Morgan assimilou as diretrizes da família.');
}

// 5. Inicialização da Mensagem de Boas-vindas Proativa e Humanizada do Morgan
function initChatWelcomeMessage(health, cardAnalysis) {
  const chatMessages = document.getElementById('ai-chat-messages');
  if (!chatMessages) return;
  if (chatMessages.children.length === 0) {
    const familyMem = loadFamilyMemory();
    const bestCard = cardAnalysis.length > 0 ? cardAnalysis[0] : null;
    const cardsClosingSoon = cardAnalysis.filter(c => c.daysUntilClosing <= 2 && c.daysUntilClosing >= 0);
    const monthlyCdiYield = (health.totalLiquid * 0.1065) / 12;

    let proactiveAlert = '';
    if (cardsClosingSoon.length > 0) {
      proactiveAlert = `\n\n⚠️ **Alerta Proativo de Morgan:** O cartão **${cardsClosingSoon[0].name}** fecha em ${cardsClosingSoon[0].daysUntilClosing} dia(s). Evite compras nele hoje para não pagar já no vencimento próximo; prefira o **${bestCard ? bestCard.name : 'com maior float'}**!`;
    } else if (health.totalLiquid > 1000) {
      proactiveAlert = `\n\n💡 **Oportunidade Proativa do Dia:** Seu saldo de ${formatCurrency(health.totalLiquid)} aplicado em liquidez diária (100% CDI) gera aproximadamente **${formatCurrency(monthlyCdiYield)}/mês** líquidos sem oscilação.`;
    }

    appendAiChatMessage('agent', `Olá! Eu sou o **Morgan**, Chief Financial Officer da família.

Estou monitorando suas contas, faturas e fluxo de caixa em tempo real:
* **Score de Saúde Familiar:** \`${health.score}/100\` (${health.badge}).
* **Melhor Cartão para Hoje:** **${bestCard ? bestCard.name : 'Nenhum'}** (${bestCard ? bestCard.floatDays + ' dias sem juros' : ''}).
* **Liquidez da Reserva:** ${health.coverageMonths} meses assegurados.
* **Diretriz Memorizada:** *"${familyMem.metaPrincipal}"*${proactiveAlert}

Como posso te orientar hoje? Escolha um dos atalhos estratégicos acima ou envie sua dúvida.`);
  }
}

// 6. Mensagens do Chat e Renderização (com Botões Interativos de Governança Híbrida & Undo)
function appendAiChatMessage(sender, text, actions = []) {
  const chatMessages = document.getElementById('ai-chat-messages');
  if (!chatMessages) return;

  const msgDiv = document.createElement('div');
  msgDiv.className = `ai-chat-msg ${sender}`;

  let formattedText = escapeHtml(text)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.*?)`/g, '<code style="background: rgba(255,255,255,0.1); padding: 2px 6px; border-radius: 4px; font-family: monospace;">$1</code>')
    .replace(/^\* (.*$)/gim, '<li style="margin-left: 15px;">$1</li>')
    .replace(/\n\n/g, '<br><br>')
    .replace(/\n/g, '<br>');

  let actionButtonsHtml = '';
  if (Array.isArray(actions) && actions.length > 0) {
    const btns = actions.map(act => {
      if (act.requiresConfirmation && act.actionLogId) {
        return `
          <div class="morgan-action-bar" data-action-log-id="${act.actionLogId}" style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn btn-primary morgan-gov-btn" data-op="confirm" data-id="${act.actionLogId}" style="font-size: 0.78rem; padding: 5px 12px; border-radius: 8px; background: #10b981; border: none; color: #fff; cursor: pointer;">
              ✅ Confirmar Operação #${act.actionLogId}
            </button>
            <button type="button" class="btn btn-outline morgan-gov-btn" data-op="cancel" data-id="${act.actionLogId}" style="font-size: 0.78rem; padding: 5px 12px; border-radius: 8px; border-color: #ef4444; color: #ef4444; cursor: pointer;">
              ❌ Cancelar
            </button>
          </div>
        `;
      } else if (act.canUndo && act.actionLogId) {
        return `
          <div class="morgan-action-bar" data-action-log-id="${act.actionLogId}" style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); display: flex; gap: 8px;">
            <button type="button" class="btn btn-outline morgan-gov-btn" data-op="undo" data-id="${act.actionLogId}" style="font-size: 0.76rem; padding: 4px 10px; border-radius: 8px; border-color: #f59e0b; color: #fbbf24; cursor: pointer;">
              ↩️ Desfazer Lançamento (#${act.actionLogId})
            </button>
          </div>
        `;
      }
      return '';
    }).join('');
    actionButtonsHtml = btns;
  }

  msgDiv.innerHTML = `
    ${sender === 'agent' ? `
      <div class="ai-avatar" style="width: 28px; height: 28px; flex-shrink: 0; margin-top: 4px;">
        <i data-lucide="bot" style="width: 16px; height: 16px; color: #10b981;"></i>
      </div>
    ` : ''}
    <div class="ai-chat-bubble">
      ${formattedText}
      ${actionButtonsHtml}
    </div>
  `;

  msgDiv.querySelectorAll('.morgan-gov-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const op = btn.getAttribute('data-op');
      btn.disabled = true;
      btn.textContent = 'Processando...';
      try {
        const res = await fetch(`/api/morgan/action/${id}/${op}`, { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
          appendAiChatMessage('agent', data.summary, data.canUndo ? [data] : []);
          await loadAllData();
        } else {
          appendAiChatMessage('agent', `⚠️ ${data.error || 'Não foi possível concluir a operação.'}`);
        }
      } catch (err) {
        appendAiChatMessage('agent', `⚠️ Erro de comunicação: ${err.message}`);
      }
    });
  });

  chatMessages.appendChild(msgDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  lucide.createIcons();
}

// Memória Conversacional do Morgan (Histórico multi-turn da sessão)
let aiConversationHistory = [];

// 7. Envio e Processamento de Pergunta ou Comando de Ação (Integrado ao Backend 24/7)
async function handleAiChatSubmit(userQuery) {
  if (!userQuery || !userQuery.trim()) return;

  const trimmedQuery = userQuery.trim();
  appendAiChatMessage('user', trimmedQuery);

  const chatMessages = document.getElementById('ai-chat-messages');
  const typingDiv = document.createElement('div');
  typingDiv.className = 'ai-chat-msg agent';
  typingDiv.id = 'ai-typing-indicator';
  typingDiv.innerHTML = `
    <div class="ai-avatar" style="width: 28px; height: 28px; flex-shrink: 0;">
      <i data-lucide="bot" style="width: 16px; height: 16px; color: #10b981;"></i>
    </div>
    <div class="ai-chat-bubble" style="color: var(--text-muted); font-style: italic;">
      Morgan está processando sua instrução e sincronizando com o banco de dados...
    </div>
  `;
  chatMessages.appendChild(typingDiv);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  const geminiKey = localStorage.getItem('fm_gemini_api_key');

  try {
    // 1. Priorizar o Motor Agêntico 24/7 no Backend (/api/morgan/chat) com Tool Calling
    const backendRes = await fetch('/api/morgan/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: trimmedQuery,
        channel: 'web',
        chatId: 'web_family',
        apiKey: geminiKey || undefined
      })
    });

    if (backendRes.ok) {
      const backendData = await backendRes.json();
      const typingEl = document.getElementById('ai-typing-indicator');
      if (typingEl) typingEl.remove();

      const replyText = backendData.reply || '';
      const actions = backendData.actions || [];
      aiConversationHistory.push({ role: 'user', text: trimmedQuery });
      aiConversationHistory.push({ role: 'model', text: replyText });

      appendAiChatMessage('agent', replyText, actions);

      if (actions.length > 0) {
        await loadAllData();
      }
      return;
    }

    // 2. Fallback para chamada direta no cliente caso offline
    let responseText = '';
    if (geminiKey) {
      responseText = await callGeminiAgentApi(trimmedQuery, geminiKey);
    } else {
      responseText = runNativeMorganReasoning(trimmedQuery);
      aiConversationHistory.push({ role: 'user', text: trimmedQuery });
      aiConversationHistory.push({ role: 'model', text: responseText });
    }

    const typingEl = document.getElementById('ai-typing-indicator');
    if (typingEl) typingEl.remove();

    appendAiChatMessage('agent', responseText);
  } catch (err) {
    console.error('Erro na chamada ao Agente Morgan:', err);
    const typingEl = document.getElementById('ai-typing-indicator');
    if (typingEl) typingEl.remove();

    const fallbackText = runNativeMorganReasoning(trimmedQuery);
    aiConversationHistory.push({ role: 'user', text: trimmedQuery });
    aiConversationHistory.push({ role: 'model', text: fallbackText });
    appendAiChatMessage('agent', fallbackText);
  }
}

// 8. Motor Heurístico Nativo de Morgan
function runNativeMorganReasoning(query) {
  const q = query.toLowerCase();
  const health = calculateFinancialHealthScore();
  const cardAnalysis = getCardsFloatAnalysis();
  const anomalyData = detectExpenseAnomalies();
  const forecast = state.forecast || [];

  // 1. Perguntas sobre Sobra / Saldo Final / Quanto vai sobrar / Despesas fixas e cartões
  if (q.includes('sobr') || q.includes('restar') || q.includes('quanto vai') || q.includes('quanto sobra') || (q.includes('despesa') && q.includes('fixa')) || q.includes('saldo final') || q.includes('fechamento do mes')) {
    const currentMonthForecast = forecast[0] || { totalIncomes: 0, totalExpenses: 0, cardBills: [] };
    const monthlyIncome = parseFloat(currentMonthForecast.totalIncomes || 0);
    const fixedExpenses = (state.fixed_items || []).filter(f => f.type === 'expense').reduce((sum, f) => sum + parseFloat(f.amount || 0), 0);
    const totalCardBills = (currentMonthForecast.cardBills || []).reduce((sum, b) => sum + parseFloat(b.amount || 0), 0);
    const totalExpenses = parseFloat(currentMonthForecast.totalExpenses || (fixedExpenses + totalCardBills));
    const netSurplus = monthlyIncome - totalExpenses;

    const cardsBreakdown = (currentMonthForecast.cardBills || []).map(b => `* **Fatura ${escapeHtml(b.cardName || 'Cartão')}**: ${formatCurrency(b.amount || 0)}`).join('\n');

    return `💰 **Estimativa de Sobra e Fechamento do Mês:**

Com base nas suas receitas previstas, despesas fixas recorrentes e faturas de cartão lançadas, aqui está o seu balanço projetado para este mês:

* **Receitas Totais Previstas:** **${formatCurrency(monthlyIncome)}**
* **Despesas Fixas Recorrentes:** **${formatCurrency(fixedExpenses)}**
* **Total em Faturas de Cartão:** **${formatCurrency(totalCardBills)}**
${cardsBreakdown ? cardsBreakdown + '\n' : ''}* **Total Consolidado de Saídas:** **${formatCurrency(totalExpenses)}**

🎯 **Resultado Líquido Estimado (O que vai sobrar):**
${netSurplus >= 0 ? `🟢 **${formatCurrency(netSurplus)} de Superávit no mês**` : `🔴 **${formatCurrency(Math.abs(netSurplus))} de Déficit no mês**`}

💡 **Parecer Estratégico do CFO Morgan:**
${netSurplus > 0
  ? `Seu fluxo de caixa está saudável com sobra estimada de **${formatCurrency(netSurplus)}**. Recomendo direcionar esse excedente para a sua reserva de liquidez diária (~0,85%/mês no CDI), mantendo a família no rumo da sua meta principal.`
  : `Atenção: as saídas superam as entradas em ${formatCurrency(Math.abs(netSurplus))}. Recomendo postergar despesas discricionárias e evitar novas compras parceladas no cartão neste ciclo.`}`;
  }

  // 2. Perguntas sobre Cartões / Qual cartão usar hoje para comprar
  const isCardPurchaseQuery = (
    (q.includes('qual') && (q.includes('cart') || q.includes('usar'))) ||
    q.includes('usar hoje') ||
    q.includes('melhor cart') ||
    q.includes('prazo de compra') ||
    q.includes('comprar hoje') ||
    q.includes('float') ||
    (q.includes('cart') && q.includes('hoje'))
  );

  if (isCardPurchaseQuery && !q.includes('sobr') && !q.includes('quanto') && !q.includes('despesa fixa')) {
    if (cardAnalysis.length === 0) {
      return "Você ainda não possui cartões cadastrados. Vá até a aba **Administração > Cartões** e adicione seus cartões informando o dia de fechamento e dia de vencimento.";
    }
    const best = cardAnalysis[0];
    let cardsDetail = cardAnalysis.map(c => `* **${c.name}**: Fecha dia ${c.closingDay}, vence dia ${c.dueDay}. Se comprar hoje, tem **${c.floatDays} dias** até pagar (${c.dueDateFormatted}).`).join('\n');

    return `🏆 **Minha recomendação tática para hoje:**

Passe as compras de hoje no **${best.name}**. Ele garante **${best.floatDays} dias sem juros** para pagar (vencimento em ${best.dueDateFormatted}).

**Comparativo de todos os seus cartões hoje:**
${cardsDetail}

💡 *Regra de Morgan:* Compras feitas 1 a 2 dias após a data de fechamento geram o maior float financeiro possível, preservando a liquidez das suas contas.`;
  }

  // Perguntas sobre Supérfluos / Onde cortar
  if (q.includes('supérfl') || q.includes('cortar') || q.includes('desnecessár') || q.includes('vazamento') || q.includes('economiz')) {
    if (anomalyData.anomalies.length === 0) {
      return `Auditei todos os lançamentos deste mês e **não encontrei anomalias graves de supérfluos**. Suas despesas estão equilibradas dentro das categorias essenciais. Continue mantendo esse padrão!`;
    }

    let itemsText = anomalyData.anomalies.map(a => `* **${a.category}**: ${formatCurrency(a.spent)} gastos neste mês. Reduzir 20% devolve **${formatCurrency(a.potentialSaving)}/mês** para sua reserva.`).join('\n');
    const totalPotential = anomalyData.totalSuperfluous * 0.20;

    return `🚨 **Auditoria de Supérfluos & Vazamentos de Orçamento:**

Identifiquei **${formatCurrency(anomalyData.totalSuperfluous)}** concentrados em categorias com alto potencial de otimização:

${itemsText}

🎯 **Plano de Ação:** Aplicando uma redução moderada de 20% nesses itens, a família economiza **${formatCurrency(totalPotential)} todos os meses**, somando **${formatCurrency(totalPotential * 12)} ao ano** para novos investimentos.`;
  }

  // Perguntas sobre Projeção / Longo Prazo / 2026 / Dezembro / Risco de déficit
  if (q.includes('proje') || q.includes('6 mes') || q.includes('futuro') || q.includes('risco') || q.includes('aperto') || q.includes('previs') || q.includes('2026') || q.includes('dezembro') || q.includes('ano') || q.includes('como ve') || q.includes('como você')) {
    if (forecast.length === 0) {
      return "Ainda não há dados suficientes no forecast para projetar o período. Registre suas receitas recorrentes e despesas fixas em Administração.";
    }

    let forecastSummary = forecast.slice(0, 12).map(f => {
      const surplus = f.totalIncomes - f.totalExpenses;
      const statusIcon = surplus >= 0 ? '🟢' : '🔴';
      return `* ${statusIcon} **${f.label}**: Receitas ${formatCurrency(f.totalIncomes)} | Despesas ${formatCurrency(f.totalExpenses)} | Resultado: **${formatCurrency(surplus)}** (Acumulado: **${formatCurrency(f.accumulatedBalance)}**)`;
    }).join('\n');

    const lastForecast = forecast[forecast.length - 1];
    const finalAccumulated = lastForecast ? lastForecast.accumulatedBalance : 0;
    const hasDeficit = forecast.slice(0, 12).some(f => (f.totalIncomes - f.totalExpenses) < 0);

    return `🔮 **Projeção de Fluxo de Caixa e Patrimônio até ${lastForecast ? lastForecast.label : 'o fim do período'}:**

Com base na sua média de receitas recorrentes e faturas previstas, esta é a evolução do seu caixa:

${forecastSummary}

📊 **Resumo Estratégico do CFO Morgan:**
* **Saldo Acumulado Projetado:** **${formatCurrency(finalAccumulated)}**
* **Solvência:** ${hasDeficit ? '⚠️ Há meses com risco de pressão de caixa. Recomendo segurar compras parceladas nesses períodos.' : '✅ Excelente! Todos os meses mantêm fluxo líquido positivo ou estável.'}
* **Oportunidade de Mercado (CDI 100%):** Mantendo a reserva de ${formatCurrency(health.totalLiquid)} aplicada em renda fixa de liquidez diária (~10.65% a.a.), ela renderá aproximadamente **${formatCurrency((health.totalLiquid * 0.1065) / 12)}/mês** líquidos sem risco de crédito.`;
  }
  
  // Perguntas sobre Investimentos / CDI / Selic / Rendimento / Patrimônio
  if (q.includes('invest') || q.includes('cdi') || q.includes('selic') || q.includes('render') || q.includes('mercado') || q.includes('patrimon') || q.includes('dinheiro parado')) {
    const monthlyLiquid = (health.totalLiquid * 0.1065) / 12;
    return `📈 **Diagnóstico de Investimentos & Mercado Financeiro (Selic / CDI):**

* **Patrimônio Líquido em Conta:** **${formatCurrency(health.totalLiquid)}**
* **Benchmark Nacional:** Taxa Selic em 10,75% a.a. / CDI em 10,65% a.a. (~0,85% ao mês líquido).
* **Rendimento Potencial:** Se o seu saldo total estiver em um CDB 100% CDI com liquidez diária ou Tesouro Selic, ele gera aproximadamente **${formatCurrency(monthlyLiquid)} por mês** de juros limpos no bolso.

🎯 **Regra de Ouro do CFO Morgan:**
1. **Reserva de Emergência:** Manter o equivalente a 6 meses de despesas (${formatCurrency(health.monthlyExpenses * 6)}) em liquidez diária.
2. **Estratégia de Float:** Use o melhor cartão no ciclo e pague 100% da fatura no vencimento. Durante os 30-40 dias, deixe o dinheiro trabalhando no CDI.`;
  }

  // Auditoria Completa / Conselhos prioritários
  if (q.includes('auditoria') || q.includes('conselho') || q.includes('priorit') || q.includes('completa') || q.includes('resumo')) {
    const bestCard = cardAnalysis.length > 0 ? cardAnalysis[0].name : 'Cartão principal';
    return `📋 **Auditoria Executiva Familiar — Parecer de Morgan:**

1. **Saúde Financeira Geral:** Score \`${health.score}/100\` (${health.badge}). A cobertura atual de liquidez é de **${health.coverageMonths} meses**.
2. **Estratégia de Cartões:** Concentre as compras do dia no **${bestCard}** para maximizar o prazo até o vencimento.
3. **Cortes Estratégicos:** Potencial de poupança imediata de **${formatCurrency(anomalyData.totalSuperfluous * 0.20)}/mês** em categorias discricionárias.
4. **Próxima Ação Imediata:** Manter os lançamentos do dia rigorosamente conciliados e acompanhar o fechamento da próxima fatura.`;
  }

  // Resposta padrão contextualizada com inteligência macro e de investimentos
  const monthlyCdiYield = (health.totalLiquid * 0.1065) / 12;
  const bestCardName = cardAnalysis.length > 0 ? cardAnalysis[0].name : 'principal';
  const bestCardDays = cardAnalysis.length > 0 ? cardAnalysis[0].floatDays : 30;

  return `📊 **Análise Estratégica do CFO Morgan:**

* **Patrimônio Líquido em Caixa:** **${formatCurrency(health.totalLiquid)}**
* **Score de Saúde Financeira:** \`${health.score}/100\` (${health.badge})
* **Melhor Cartão Hoje:** **${bestCardName}** (${bestCardDays} dias de prazo sem juros)
* **Cobertura da Reserva:** ${health.coverageMonths} meses de despesas fixas assegurados

💡 **Parecer Financeiro & Recomendações de Mercado:**
1. **Rendimento em CDI:** Deixar o saldo parado em conta corrente rende 0% e perde para a inflação (IPCA ~4,2% a.a.). Aplicado a 100% do CDI (~10,65% a.a.), seu saldo de ${formatCurrency(health.totalLiquid)} gera aproximadamente **${formatCurrency(monthlyCdiYield)}/mês líquidos** com liquidez diária.
2. **Estratégia de Float dos Cartões:** Concentre as despesas do dia no **${bestCardName}** para ganhar até ${bestCardDays} dias de prazo, mantendo o dinheiro da fatura rendendo no CDI até a data do vencimento.
3. **Alocação de Excedentes:** Preserve 6 meses de reserva (${formatCurrency(health.monthlyExpenses * 6)}) e destine excedentes para aportes em Tesouro IPCA+ ou amortização de passivos caros.`;
}

// 9. Chamada à API Google Gemini com Memória e Inteligência Macroeconômica
async function callGeminiAgentApi(prompt, apiKey) {
  const health = calculateFinancialHealthScore();
  const cardAnalysis = getCardsFloatAnalysis();
  const anomalyData = detectExpenseAnomalies();
  const forecast = (state && state.forecast) || [];
  const accounts = (state && state.accounts) || [];
  const transactions = (state && state.transactions) || [];

  // Despesas recentes agrupadas por categoria
  const expensesByCategory = {};
  transactions
    .filter(t => t.type === 'expense')
    .slice(0, 100)
    .forEach(t => {
      const cat = (state.lookupMaps && state.lookupMaps.categories.get(t.category_id))?.name || 'Geral';
      expensesByCategory[cat] = (expensesByCategory[cat] || 0) + (parseFloat(t.amount) || 0);
    });

  // Linha do tempo completa do Forecast (todos os meses disponíveis até o fim do ano / 2026)
  const fullTimeline = forecast.map(f => ({
    mes: f.label,
    receitasPrevistas: f.totalIncomes,
    despesasPrevistas: f.totalExpenses,
    resultadoMes: f.totalIncomes - f.totalExpenses,
    saldoAcumuladoPrevisto: f.accumulatedBalance
  }));

  const selicRate = 10.75;
  const cdiAnnual = 10.65;
  const monthlyLiquidCdi = (health.totalLiquid * (cdiAnnual / 100)) / 12;
  const familyMemory = loadFamilyMemory();
  const morganFacts = loadMorganFacts();

  const richContext = {
    dataHoje: new Date().toLocaleDateString('pt-BR'),
    patrimonioLiquidoTotal: health.totalLiquid,
    contasBancarias: accounts.map(a => ({ nome: a.name, saldo: a.balance, tipo: a.type })),
    receitaMediaMensal: health.monthlyIncome,
    despesasMediasMensais: health.monthlyExpenses,
    taxaPoupancaMensal: `${health.monthlyIncome > 0 ? (((health.monthlyIncome - health.monthlyExpenses) / health.monthlyIncome) * 100).toFixed(1) : 0}%`,
    scoreSaudeFamiliar: `${health.score}/100 (${health.badge})`,
    coberturaReservaEmergencia: `${health.coverageMonths} meses`,
    memoriaEstrategicaFamilia: familyMemory,
    fatosMemorizadosUsuario: morganFacts,
    cartoesCreditoFloat: cardAnalysis.map(c => ({
      cartao: c.name,
      diaFechamento: c.closingDay,
      diaVencimento: c.dueDay,
      prazoSemJurosSeComprarHoje: `${c.floatDays} dias`,
      recomendacaoHoje: c.statusTip
    })),
    despesasMesAtualPorCategoria: expensesByCategory,
    categoriasSuperfluasAlerta: anomalyData.anomalies,
    projecaoCompletaAteFimDoAno: fullTimeline,
    cenarioMacroeconomicoBrasil: {
      taxaSelicMeta: `${selicRate}% a.a.`,
      taxaCdi: `${cdiAnnual}% a.a.`,
      inflacaoIPCAEsperada: "4.2% a.a.",
      rendimentoPotencialSaldoAtualNoCDI: `R$ ${monthlyLiquidCdi.toFixed(2)}/mês líquidos em CDB 100% CDI com liquidez diária`,
      estrategiaDeFloat: "Comprar no cartão no dia pós-fechamento e manter o valor da fatura rendendo no CDI com liquidez diária até a data de vencimento."
    }
  };

  const morganPrompt = `Você é MORGAN, Chief Financial Officer (CFO) sênior de inteligência financeira pessoal e economia familiar (inspirado no repositório agency-agents).
Você possui visão financeira global, macroeconômica e comportamental.

SUA MISSÃO E POSTURA:
1. "Receita é vaidade, lucro é sanidade, fluxo de caixa é a realidade."
2. Você NÃO É UM ROBÔ DE RESPOSTAS PRÉ-PRONTAS: você é um consultor estratégico familiar de altíssimo nível com raciocínio analítico profundo, que analisa qualquer cenário, pergunta ou plano financeiro do usuário com empatia e naturalidade.
3. MEMÓRIA E DIRETRIZES DA FAMÍLIA:
   - Meta Principal: "${familyMemory.metaPrincipal}"
   - Gastos Intocáveis (Jamais sugira cortar ou comprometer): "${familyMemory.despesasInegociaveis}"
   - Perfil de Risco: "${familyMemory.perfilRisco}"
   - Fatos, Lembretes & Regras Memorizadas pelo Usuário:
${morganFacts.length > 0 ? morganFacts.map((f, i) => `     * ${f}`).join('\n') : '     (Nenhum fato extra cadastrado)'}
   Sempre pondere se as decisões aproximam ou afastam a família dessa meta principal e obedeça aos fatos memorizados.
4. Use SEMPRE os DADOS REAIS da família enviados abaixo (contas bancárias, saldos, cartões de crédito, faturas, gastos e projeção de fluxo de caixa).
5. Combine os dados da família com inteligência de mercado e investimentos:
   - Taxa Selic (${selicRate}% a.a.) e CDI (${cdiAnnual}% a.a.) atuais no Brasil, rendimento da reserva de emergência em CDB 100% CDI com resgate diário / Tesouro Selic.
   - Preservação de poder de compra frente à inflação (IPCA ~4.2% a.a.) e estratégias de médio/longo prazo.
   - Engenharia do Float de Cartão de Crédito: usar o cartão com melhor data de corte para manter o dinheiro rendendo no CDI durante os 30 a 43 dias sem juros antes de quitar a fatura integralmente.
   - Jamais permitir que a família entre no rotativo de cartão de crédito (~400% a.a.).
6. Se o usuário perguntar sobre o futuro (ex: "como vê minhas finanças até Dezembro de 2026?"), faça uma análise completa da 'projecaoCompletaAteFimDoAno', destacando o saldo acumulado previsto, meses de superávit ou atenção, e quanto a família pode acumular e rentabilizar.
7. Responda de forma direta, lúcida, elegante e bem estruturada em português do Brasil, utilizando markdown (negrito, marcadores e números concretos).

[DADOS FINANCEIROS REAIS DA FAMÍLIA EM TEMPO REAL]
${JSON.stringify(richContext, null, 2)}

[PERGUNTA DO USUÁRIO]
${prompt}`;

  // Montar conteúdo com histórico para memória conversacional
  const contents = [];

  // Adicionar histórico recente para memória
  if (Array.isArray(aiConversationHistory)) {
    const historySlice = aiConversationHistory.slice(-4);
    for (const h of historySlice) {
      contents.push({
        role: h.role,
        parts: [{ text: h.text }]
      });
    }
  }

  // Adicionar a mensagem atual
  contents.push({
    role: "user",
    parts: [{ text: morganPrompt }]
  });

  const payload = {
    contents: contents,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 4096
    }
  };

  const stableModels = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
  let activeModel = localStorage.getItem('fm_gemini_active_model');
  let modelsToTry = [];

  if (activeModel && stableModels.includes(activeModel)) {
    modelsToTry.push(activeModel);
  }

  stableModels.forEach(m => {
    if (!modelsToTry.includes(m)) modelsToTry.push(m);
  });

  try {
    const discovered = await getAvailableGeminiModels(apiKey);
    discovered.forEach(m => {
      if (!modelsToTry.includes(m)) modelsToTry.push(m);
    });
  } catch(e) {
    if (modelsToTry.length === 0) {
      modelsToTry = stableModels;
    }
  }

  let lastError = null;
  for (const model of modelsToTry) {
    try {
      console.log(`[Gemini API v6.6] Enviando consulta para modelo: ${model}...`);
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        const candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidate) {
          localStorage.setItem('fm_gemini_active_model', model);
          // Registrar no histórico de memória conversacional
          aiConversationHistory.push({ role: 'user', text: prompt });
          aiConversationHistory.push({ role: 'model', text: candidate });
          return candidate;
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        const errMsg = errorData.error?.message || `HTTP ${response.status}`;
        console.warn(`[Gemini API v6.6] Falha no modelo ${model}:`, errMsg);
        lastError = new Error(errMsg);
        if (errMsg.includes('API_KEY_INVALID') || (response.status === 400 && errMsg.includes('key'))) {
          throw lastError;
        }
      }
    } catch (e) {
      lastError = e;
      if (e.message && (e.message.includes('API_KEY_INVALID') || e.message.includes('key'))) {
        throw e;
      }
    }
  }

  throw lastError || new Error("Falha ao comunicar com os modelos Gemini disponíveis.");
}

// Consulta dinamicamente a API do Google (ListModels) para saber exatamente quais modelos esta chave suporta
async function getAvailableGeminiModels(apiKey) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `HTTP ${res.status}`);
  }
  const data = await res.json();
  const models = (data.models || [])
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map(m => m.name.replace(/^models\//, ''))
    .filter(name => !name.includes('vision') && !name.includes('embedding') && !name.includes('2.0-flash'));

  // Ordenar priorizando modelos Flash (rápidos e grátis) e versões mais recentes
  models.sort((a, b) => {
    const aFlash = a.includes('flash') ? 1 : 0;
    const bFlash = b.includes('flash') ? 1 : 0;
    if (aFlash !== bFlash) return bFlash - aFlash;
    return b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' });
  });

  return models;
}

async function testGeminiApiKey(apiKey) {
  let candidateModels = [];
  try {
    console.log('[Gemini API v6.5] Consultando ModelService.ListModels...');
    candidateModels = await getAvailableGeminiModels(apiKey);
    console.log('[Gemini API v6.5] Modelos suportados pela chave:', candidateModels);
  } catch (listErr) {
    console.warn('[Gemini API v6.5] Falha no ListModels:', listErr.message);
    if (listErr.message.includes('API_KEY_INVALID') || listErr.message.includes('key not valid')) {
      throw listErr;
    }
  }

  if (!candidateModels || candidateModels.length === 0) {
    candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash'];
  }

  let lastError = null;
  for (const model of candidateModels) {
    try {
      console.log(`[Gemini API v6.5] Testando geração com modelo: ${model}...`);
      const testRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "ping" }] }]
        })
      });

      if (testRes.ok) {
        localStorage.setItem('fm_gemini_active_model', model);
        console.log(`[Gemini API v6.5] ✅ Modelo operacional confirmado: ${model}`);
        return { success: true, model };
      }

      const errData = await testRes.json().catch(() => ({}));
      const msg = errData.error?.message || `HTTP ${testRes.status}`;
      console.warn(`[Gemini API v6.5] Modelo ${model} falhou:`, msg);
      lastError = new Error(msg);

      if (msg.includes('API_KEY_INVALID') || (testRes.status === 400 && msg.includes('key'))) {
        throw lastError;
      }
    } catch (err) {
      lastError = err;
      if (err.message && (err.message.includes('API_KEY_INVALID') || err.message.includes('key'))) {
        throw err;
      }
    }
  }

  throw lastError || new Error("Nenhum modelo Gemini compatível respondeu com sucesso.");
}

// 10. Inicialização dos Ouvintes de Evento do Agente IA
function initAiAgent() {
  const refreshBtn = document.getElementById('ai-refresh-audit-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      renderAiAgentTab();
      showToast('Auditoria do Especialista IA atualizada com sucesso!');
    });
  }

  const openGuideBtn = document.getElementById('ai-guide-open-btn');
  const closeGuideBtn = document.getElementById('close-ai-guide-btn');
  const guideModal = document.getElementById('ai-guide-modal');

  if (openGuideBtn && guideModal) {
    openGuideBtn.addEventListener('click', () => {
      guideModal.classList.remove('hide');
    });
  }
  if (closeGuideBtn && guideModal) {
    closeGuideBtn.addEventListener('click', () => {
      guideModal.classList.add('hide');
    });
  }
  if (guideModal) {
    guideModal.addEventListener('click', (e) => {
      if (e.target === guideModal) guideModal.classList.add('hide');
    });
  }

  const openSettingsBtn = document.getElementById('ai-settings-open-btn');
  const closeSettingsBtn = document.getElementById('close-ai-settings-btn');
  const settingsModal = document.getElementById('ai-settings-modal');
  const btnNative = document.getElementById('btn-engine-native');
  const btnGemini = document.getElementById('btn-engine-gemini');
  const geminiContainer = document.getElementById('gemini-key-container');
  const keyInput = document.getElementById('ai-gemini-key-input');
  const saveSettingsBtn = document.getElementById('save-ai-settings-btn');
  const testKeyBtn = document.getElementById('ai-test-key-btn');
  const keyStatusMsg = document.getElementById('ai-key-status-msg');

  function updateEngineUI(engine) {
    if (!btnGemini || !btnNative || !geminiContainer) return;
    if (engine === 'gemini') {
      btnGemini.style.background = 'rgba(59, 130, 246, 0.2)';
      btnGemini.style.borderColor = '#3b82f6';
      btnGemini.style.color = '#60a5fa';

      btnNative.style.background = 'transparent';
      btnNative.style.borderColor = 'var(--border-color)';
      btnNative.style.color = 'var(--text-muted)';

      geminiContainer.style.display = 'flex';
    } else {
      btnNative.style.background = 'rgba(16, 185, 129, 0.15)';
      btnNative.style.borderColor = '#10b981';
      btnNative.style.color = '#34d399';

      btnGemini.style.background = 'transparent';
      btnGemini.style.borderColor = 'var(--border-color)';
      btnGemini.style.color = 'var(--text-muted)';

      geminiContainer.style.display = 'none';
    }
  }

  let tempEngine = localStorage.getItem('fm_ai_engine') || 'native';

  const tgTokenInput = document.getElementById('ai-telegram-token-input');
  const briefingTimeInput = document.getElementById('ai-briefing-time-input');
  const approvalThresholdInput = document.getElementById('ai-approval-threshold-input');
  const tgStatusBadge = document.getElementById('morgan-tg-status-badge');
  const tgPairedChats = document.getElementById('morgan-tg-paired-chats');
  const testTgBriefingBtn = document.getElementById('ai-test-telegram-briefing-btn');
  const waStatusBadge = document.getElementById('morgan-wa-status-badge');
  const waPairedNumbers = document.getElementById('morgan-wa-paired-numbers');
  const waQrContainer = document.getElementById('morgan-wa-qr-container');
  const waQrImg = document.getElementById('morgan-wa-qr-img');
  const waConnectQrBtn = document.getElementById('ai-wa-connect-qr-btn');
  const waDisconnectBtn = document.getElementById('ai-wa-disconnect-btn');
  const waTestBriefingBtn = document.getElementById('ai-wa-test-briefing-btn');
  let waQrPollTimer = null;

  function updateWhatsAppQrUI(waStatus, settings = {}) {
    const st = waStatus || { state: 'disconnected', active: false };
    if (waStatusBadge) {
      if (st.state === 'connected') {
        waStatusBadge.style.background = 'rgba(37, 211, 102, 0.2)';
        waStatusBadge.style.color = '#25d366';
        const phoneStr = st.user && st.user.phone ? ` (+${st.user.phone})` : '';
        waStatusBadge.textContent = `🟢 WhatsApp Conectado${phoneStr}`;
      } else if (st.state === 'qr_ready') {
        waStatusBadge.style.background = 'rgba(245, 158, 11, 0.2)';
        waStatusBadge.style.color = '#fbbf24';
        waStatusBadge.textContent = '🟡 Aguardando Leitura do QR Code';
      } else if (st.state === 'connecting') {
        waStatusBadge.style.background = 'rgba(56, 189, 248, 0.2)';
        waStatusBadge.style.color = '#38bdf8';
        waStatusBadge.textContent = '🔄 Conectando ao WhatsApp...';
      } else {
        waStatusBadge.style.background = 'rgba(255, 255, 255, 0.08)';
        waStatusBadge.style.color = '#a1a1aa';
        waStatusBadge.textContent = '⚪ Desconectado';
      }
    }

    if (waQrContainer && waQrImg) {
      if (st.state === 'qr_ready' && st.qrDataUrl) {
        waQrImg.src = st.qrDataUrl;
        waQrContainer.style.display = 'flex';
      } else {
        waQrContainer.style.display = 'none';
      }
    }

    if (waConnectQrBtn) {
      waConnectQrBtn.textContent = st.state === 'connected'
        ? '🔄 Trocar Aparelho (Novo QR)'
        : (st.state === 'qr_ready' ? '🔄 Atualizar QR Code' : '📱 Gerar QR Code WhatsApp');
    }
    if (waDisconnectBtn) {
      waDisconnectBtn.style.display = (st.state === 'connected' || st.state === 'qr_ready') ? 'inline-flex' : 'none';
    }
    if (waTestBriefingBtn) {
      waTestBriefingBtn.style.display = st.state === 'connected' ? 'inline-flex' : 'none';
    }

    if (waPairedNumbers) {
      const nums = settings.whatsapp_allowed_numbers || [];
      waPairedNumbers.textContent = nums.length > 0
        ? `✅ Canais WhatsApp pareados (${nums.length}): ${nums.join(', ')}`
        : '🔒 Canais pareados no WhatsApp: Nenhum (envie /parear 1202 no grupo/chat)';
    }
  }

  function startWaQrPolling() {
    if (waQrPollTimer) clearInterval(waQrPollTimer);
    waQrPollTimer = setInterval(async () => {
      if (!settingsModal || settingsModal.classList.contains('hide')) {
        clearInterval(waQrPollTimer);
        waQrPollTimer = null;
        return;
      }
      await refreshMorganBackendStatusUI();
    }, 2500);
  }

  async function refreshMorganBackendStatusUI() {
    try {
      const res = await fetch('/api/morgan/status');
      if (!res.ok) return;
      const data = await res.json();
      if (!data.ok) return;

      const s = data.settings || {};
      if (keyInput && (s.gemini_api_key || localStorage.getItem('fm_gemini_api_key'))) {
        keyInput.value = s.gemini_api_key || localStorage.getItem('fm_gemini_api_key') || '';
      }
      if (tgTokenInput && (s.telegram_bot_token || localStorage.getItem('fm_telegram_bot_token'))) {
        tgTokenInput.value = s.telegram_bot_token || localStorage.getItem('fm_telegram_bot_token') || '';
      }
      if (briefingTimeInput && s.briefing_time) briefingTimeInput.value = s.briefing_time;
      if (approvalThresholdInput && s.approval_threshold !== undefined) approvalThresholdInput.value = s.approval_threshold;

      updateWhatsAppQrUI(data.whatsapp, s);

      // Auto-resincronizar com o servidor se o navegador tinha o token salvo e o servidor ainda não estava online
      const localTgToken = localStorage.getItem('fm_telegram_bot_token');
      const localGemKey = localStorage.getItem('fm_gemini_api_key');
      if ((!data.telegram || !data.telegram.active) && localTgToken) {
        fetch('/api/morgan/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telegram_bot_token: localTgToken,
            gemini_api_key: localGemKey || undefined
          })
        }).then(r => r.json()).then(reData => {
          if (reData.telegram && reData.telegram.active && tgStatusBadge) {
            tgStatusBadge.style.background = 'rgba(16, 185, 129, 0.2)';
            tgStatusBadge.style.color = '#34d399';
            tgStatusBadge.textContent = `🟢 Online (@${reData.telegram.bot.username})`;
          }
        }).catch(() => {});
      }

      if (tgStatusBadge) {
        if (data.telegram && data.telegram.active) {
          tgStatusBadge.style.background = 'rgba(16, 185, 129, 0.2)';
          tgStatusBadge.style.color = '#34d399';
          tgStatusBadge.textContent = `🟢 Online (@${data.telegram.botUsername})`;
        } else {
          tgStatusBadge.style.background = 'rgba(245, 158, 11, 0.15)';
          tgStatusBadge.style.color = '#fbbf24';
          tgStatusBadge.textContent = '⚪ Aguardando Token @BotFather';
        }
      }

      if (tgPairedChats) {
        const chats = s.telegram_allowed_chat_ids || [];
        tgPairedChats.textContent = chats.length > 0
          ? `✅ Celulares pareados (${chats.length}): ${chats.join(', ')}`
          : '🔒 Nenhum celular pareado ainda (envie /parear 1202 no Bot)';
      }
    } catch (e) {}
  }

  if (openSettingsBtn && settingsModal) {
    const openSettingsModalFn = () => {
      tempEngine = localStorage.getItem('fm_ai_engine') || 'native';
      if (keyInput) keyInput.value = localStorage.getItem('fm_gemini_api_key') || '';
      updateEngineUI(tempEngine);
      if (keyStatusMsg) keyStatusMsg.style.display = 'none';
      refreshMorganBackendStatusUI();
      settingsModal.classList.remove('hide');
      startWaQrPolling();
    };
    openSettingsBtn.addEventListener('click', openSettingsModalFn);
    const tgQuickBtn = document.getElementById('ai-telegram-quick-btn');
    if (tgQuickBtn) tgQuickBtn.addEventListener('click', openSettingsModalFn);
  }

  if (waConnectQrBtn) {
    waConnectQrBtn.addEventListener('click', async () => {
      waConnectQrBtn.disabled = true;
      waConnectQrBtn.textContent = 'Gerando QR Code...';
      try {
        const res = await fetch('/api/morgan/whatsapp/connect', { method: 'POST' });
        const data = await res.json();
        if (data.ok && data.whatsapp) {
          updateWhatsAppQrUI(data.whatsapp);
          startWaQrPolling();
          if (data.whatsapp.state === 'qr_ready') {
            showToast('QR Code gerado! Escaneie com o WhatsApp do seu celular.');
          } else if (data.whatsapp.state === 'connected') {
            showToast('🟢 WhatsApp conectado com sucesso!');
          } else {
            showToast('Iniciando conexão com o WhatsApp... aguarde 2 segundos.');
          }
        }
      } catch (e) {
        showToast('Erro ao gerar QR Code do WhatsApp: ' + e.message);
      } finally {
        waConnectQrBtn.disabled = false;
      }
    });
  }

  if (waDisconnectBtn) {
    waDisconnectBtn.addEventListener('click', async () => {
      waDisconnectBtn.disabled = true;
      try {
        const res = await fetch('/api/morgan/whatsapp/disconnect', { method: 'POST' });
        const data = await res.json();
        updateWhatsAppQrUI(data.whatsapp);
        showToast('Sessão do WhatsApp desconectada.');
      } catch (e) {
        showToast('Erro ao desconectar WhatsApp: ' + e.message);
      } finally {
        waDisconnectBtn.disabled = false;
      }
    });
  }

  if (waTestBriefingBtn) {
    waTestBriefingBtn.addEventListener('click', async () => {
      waTestBriefingBtn.disabled = true;
      waTestBriefingBtn.textContent = 'Enviando...';
      try {
        const res = await fetch('/api/morgan/whatsapp/briefing', { method: 'POST' });
        const data = await res.json();
        if (data.ok) {
          showToast('Briefing enviado com sucesso para o seu WhatsApp!');
        } else {
          showToast(data.error || 'Envie /parear 1202 no grupo/chat do WhatsApp primeiro.');
        }
      } catch (e) {
        showToast('Erro ao testar briefing no WhatsApp: ' + e.message);
      } finally {
        waTestBriefingBtn.disabled = false;
        waTestBriefingBtn.textContent = '📤 Testar Briefing WhatsApp';
      }
    });
  }

  if (testTgBriefingBtn) {
    testTgBriefingBtn.addEventListener('click', async () => {
      testTgBriefingBtn.disabled = true;
      testTgBriefingBtn.textContent = 'Enviando...';
      try {
        const res = await fetch('/api/morgan/briefing/send', { method: 'POST' });
        const data = await res.json();
        if (data.ok && data.sentTo) {
          showToast('Briefing enviado com sucesso para o seu Telegram!');
        } else if (data.ok && data.briefingText) {
          appendAiChatMessage('agent', data.briefingText);
          if (settingsModal) settingsModal.classList.add('hide');
          showToast('Briefing gerado no chat do Morgan (configure o Telegram para receber no celular).');
        } else {
          showToast(data.error || 'Configure e pareie o Telegram antes de disparar.');
        }
      } catch (e) {
        showToast('Erro ao disparar briefing: ' + e.message);
      } finally {
        testTgBriefingBtn.disabled = false;
        testTgBriefingBtn.textContent = '📲 Disparar Briefing Agora';
      }
    });
  }

  if (closeSettingsBtn && settingsModal) {
    closeSettingsBtn.addEventListener('click', () => {
      settingsModal.classList.add('hide');
    });
  }

  if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
      if (e.target === settingsModal) settingsModal.classList.add('hide');
    });
  }

  if (btnNative) {
    btnNative.addEventListener('click', () => {
      tempEngine = 'native';
      updateEngineUI(tempEngine);
    });
  }

  if (btnGemini) {
    btnGemini.addEventListener('click', () => {
      tempEngine = 'gemini';
      updateEngineUI(tempEngine);
    });
  }

  if (testKeyBtn) {
    testKeyBtn.addEventListener('click', async () => {
      const keyVal = keyInput ? keyInput.value.trim() : '';
      if (!keyVal) {
        if (keyStatusMsg) {
          keyStatusMsg.style.display = 'block';
          keyStatusMsg.style.color = '#ff453a';
          keyStatusMsg.textContent = 'Insira uma chave API antes de testar.';
        }
        return;
      }

      if (keyStatusMsg) {
        keyStatusMsg.style.display = 'block';
        keyStatusMsg.style.color = '#38bdf8';
        keyStatusMsg.textContent = 'Detectando modelos compatíveis na sua conta Google AI...';
      }

      try {
        const result = await testGeminiApiKey(keyVal);
        // Salvar imediatamente e ativar o motor Gemini sem exigir clique extra
        localStorage.setItem('fm_ai_engine', 'gemini');
        localStorage.setItem('fm_gemini_api_key', keyVal);
        localStorage.setItem('fm_gemini_active_model', result.model);
        tempEngine = 'gemini';
        updateEngineUI('gemini');

        const engineIndicator = document.getElementById('ai-engine-active-indicator');
        if (engineIndicator) {
          engineIndicator.textContent = `Motor: Google Gemini (${result.model} Ativo)`;
        }

        if (keyStatusMsg) {
          keyStatusMsg.style.color = '#34d399';
          keyStatusMsg.textContent = `✅ Conexão bem-sucedida! Motor ${result.model} ativado automaticamente.`;
        }
        showToast(`Motor Google Gemini (${result.model}) ativado com sucesso!`);
      } catch (testErr) {
        if (keyStatusMsg) {
          keyStatusMsg.style.color = '#ff453a';
          keyStatusMsg.textContent = `❌ Erro na chave: ${testErr.message}`;
        }
      }
    });
  }

  // Sincronizar automaticamente na inicialização da página se houver tokens salvos no navegador
  refreshMorganBackendStatusUI();

  if (saveSettingsBtn) {
    saveSettingsBtn.addEventListener('click', async () => {
      localStorage.setItem('fm_ai_engine', tempEngine);
      const geminiVal = keyInput ? keyInput.value.trim() : '';
      const tgVal = tgTokenInput ? tgTokenInput.value.trim() : '';
      if (geminiVal) localStorage.setItem('fm_gemini_api_key', geminiVal);
      if (tgVal) localStorage.setItem('fm_telegram_bot_token', tgVal);

      saveSettingsBtn.disabled = true;
      saveSettingsBtn.textContent = 'Conectando ao Telegram...';

      try {
        const res = await fetch('/api/morgan/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gemini_api_key: geminiVal || undefined,
            telegram_bot_token: tgVal || undefined,
            briefing_time: briefingTimeInput ? briefingTimeInput.value : '08:00',
            approval_threshold: approvalThresholdInput ? Number(approvalThresholdInput.value || 1000) : 1000
          })
        });
        const data = await res.json();
        await refreshMorganBackendStatusUI();

        if (data.telegram && data.telegram.active) {
          showToast(`🟢 Bot @${data.telegram.bot.username} ONLINE no Telegram! Envie /parear 1202 agora!`);
          if (settingsModal) settingsModal.classList.add('hide');
        } else if (data.telegram && data.telegram.error) {
          showToast(`⚠️ Erro no Token do Telegram: ${data.telegram.error}`);
        } else if (!data.ok && data.error) {
          showToast(`⚠️ Erro ao salvar no servidor: ${data.error}`);
        } else {
          showToast('Configurações do Agente Morgan 24/7 salvas no servidor!');
          if (settingsModal) settingsModal.classList.add('hide');
        }
      } catch (e) {
        showToast('Erro de conexão com o servidor: ' + e.message);
      } finally {
        saveSettingsBtn.disabled = false;
        saveSettingsBtn.textContent = 'Salvar & Ativar no Servidor 24/7';
      }

      renderAiAgentTab();
    });
  }

  const chatForm = document.getElementById('ai-chat-form');
  const chatInput = document.getElementById('ai-chat-input');

  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = chatInput.value;
      chatInput.value = '';
      handleAiChatSubmit(text);
    });
  }

  document.querySelectorAll('.ai-chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const query = btn.getAttribute('data-query');
      if (query) {
        handleAiChatSubmit(query);
      }
    });
  });

  const saveMemoryBtn = document.getElementById('save-family-memory-btn');
  if (saveMemoryBtn) {
    saveMemoryBtn.addEventListener('click', () => saveFamilyMemory(false));
  }

  setupMorganMemoryModal();
}

// ================= SISTEMA DE TEMAS (APPLE DESIGN & MODO ESCURO) =================
function initTheme() {
  const saved = localStorage.getItem('familymoney_theme') || 'apple';
  applyTheme(saved);

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'apple';
      const next = current === 'apple' ? 'dark' : 'apple';
      applyTheme(next);
      showToast(next === 'apple' ? 'Modo Apple Design Ativado' : 'Modo Escuro Clássico Ativado');
    });
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('familymoney_theme', theme);
  const textEl = document.getElementById('theme-toggle-text');
  if (textEl) {
    textEl.textContent = theme === 'apple' ? 'Modo Claro' : 'Modo Escuro';
  }
  // Re-renderizar dinamicamente o gráfico com os contrastes e gradientes do tema ativo
  if (state.trendChart && typeof renderChart === 'function') {
    renderChart();
  }
}

// ================= BASE & MEMÓRIA DO MORGAN (CENTRAL DE TRANSPARÊNCIA) =================
function loadMorganFacts() {
  const saved = localStorage.getItem('family_morgan_facts');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed;
    } catch(e) {}
  }
  return [
    "A família prioriza a quitação de qualquer dívida antes de novos investimentos de risco.",
    "O plano de saúde e as mensalidades escolares são despesas intocáveis.",
    "Em compras com cartão de crédito, preferir sempre o cartão com fatura recém-fechada para obter 35 a 40 dias de float."
  ];
}

function saveMorganFacts(facts) {
  localStorage.setItem('family_morgan_facts', JSON.stringify(facts));
  fetch('/api/morgan/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ facts_json: facts })
  }).catch(() => {});
  updateMorganFactsUI();
}

function addMorganFact(factText) {
  if (!factText || !factText.trim()) return;
  const facts = loadMorganFacts();
  facts.push(factText.trim());
  saveMorganFacts(facts);
  showToast('Nova diretriz memorizada por Morgan com sucesso!');
}

function deleteMorganFact(index) {
  const facts = loadMorganFacts();
  if (index >= 0 && index < facts.length) {
    facts.splice(index, 1);
    saveMorganFacts(facts);
    showToast('Item removido da memória de Morgan.');
  }
}

function updateMorganFactsUI() {
  const facts = loadMorganFacts();
  const countEl = document.getElementById('memory-facts-count');
  if (countEl) countEl.textContent = facts.length;

  const listContainer = document.getElementById('morgan-facts-list');
  if (!listContainer) return;

  if (facts.length === 0) {
    listContainer.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 20px;">Nenhum fato memorizado. Adicione diretrizes, lembretes ou preferências acima.</div>';
    return;
  }

  listContainer.innerHTML = facts.map((fact, idx) => `
    <div class="memory-fact-item" style="display: flex; justify-content: space-between; align-items: center; background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 10px 14px; gap: 10px;">
      <div style="display: flex; align-items: flex-start; gap: 8px; flex: 1;">
        <span style="color: #10b981; font-weight: bold; font-size: 0.85rem;">#${idx + 1}</span>
        <span style="font-size: 0.88rem; color: var(--foreground);">${escapeHtml(fact)}</span>
      </div>
      <button type="button" class="btn btn-outline memory-fact-delete-btn" data-fact-idx="${idx}" title="Remover este item da memória" style="padding: 4px 8px; font-size: 0.75rem; border-color: rgba(239, 68, 68, 0.3); color: #ef4444; border-radius: 6px; cursor: pointer;">
        <i data-lucide="trash-2" style="width: 14px; height: 14px;"></i>
      </button>
    </div>
  `).join('');

  listContainer.querySelectorAll('.memory-fact-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(btn.getAttribute('data-fact-idx'), 10);
      deleteMorganFact(idx);
    });
  });

  lucide.createIcons();
}

function setupMorganMemoryModal() {
  const modal = document.getElementById('ai-memory-modal');
  const openBtn = document.getElementById('ai-memory-open-btn');
  const closeBtn = document.getElementById('close-ai-memory-btn');

  if (!modal) return;

  if (openBtn) {
    openBtn.addEventListener('click', () => {
      renderMorganMemoryModal();
      modal.classList.remove('hide');
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      modal.classList.add('hide');
    });
  }

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hide');
  });

  // Troca de abas da Central de Memória
  const tabBtns = modal.querySelectorAll('.memory-tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const targetTab = btn.getAttribute('data-memory-tab');
      modal.querySelectorAll('.memory-pane').forEach(p => p.classList.add('hide'));
      const activePane = document.getElementById(`memory-tab-pane-${targetTab}`);
      if (activePane) activePane.classList.remove('hide');

      if (targetTab === 'snapshot') {
        renderMorganSnapshotTab();
      } else if (targetTab === 'history') {
        renderMorganHistoryTab();
      }
    });
  });

  // Formulário para adicionar novos fatos/notas
  const factForm = document.getElementById('add-morgan-fact-form');
  const factInput = document.getElementById('new-morgan-fact-input');
  if (factForm && factInput) {
    factForm.addEventListener('submit', (e) => {
      e.preventDefault();
      addMorganFact(factInput.value);
      factInput.value = '';
    });
  }

  // Salvar diretrizes estratégicas no modal
  const saveModalMemBtn = document.getElementById('save-modal-memory-btn');
  if (saveModalMemBtn) {
    saveModalMemBtn.addEventListener('click', () => {
      saveFamilyMemory(true);
    });
  }

  // Botão de copiar dados JSON da base
  const copySnapshotBtn = document.getElementById('copy-morgan-snapshot-btn');
  if (copySnapshotBtn) {
    copySnapshotBtn.addEventListener('click', () => {
      const pre = document.getElementById('morgan-raw-snapshot');
      if (pre && navigator.clipboard) {
        navigator.clipboard.writeText(pre.textContent).then(() => {
          showToast('Snapshot da base do Morgan copiado para a área de transferência!');
        }).catch(() => {
          showToast('Não foi possível copiar automaticamente.');
        });
      }
    });
  }

  // Botão limpar histórico de diálogos
  const clearHistoryBtn = document.getElementById('clear-morgan-chat-history-btn');
  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', () => {
      aiConversationHistory = [];
      const chatMessages = document.getElementById('ai-chat-messages');
      if (chatMessages) chatMessages.innerHTML = '';
      const health = calculateFinancialHealthScore();
      const cardAnalysis = getCardsFloatAnalysis();
      initChatWelcomeMessage(health, cardAnalysis);
      renderMorganHistoryTab();
      showToast('Histórico de diálogos reiniciado com sucesso.');
    });
  }
}

function renderMorganMemoryModal() {
  const familyMem = loadFamilyMemory();
  const goalEl = document.getElementById('modal-memory-goal');
  const untouchableEl = document.getElementById('modal-memory-untouchable');
  const riskEl = document.getElementById('modal-memory-risk');
  if (goalEl) goalEl.value = familyMem.metaPrincipal || '';
  if (untouchableEl) untouchableEl.value = familyMem.despesasInegociaveis || '';
  if (riskEl) riskEl.value = familyMem.perfilRisco || 'Moderado (Reserva Segura + Float Inteligente no CDI)';

  updateMorganFactsUI();
  renderMorganSnapshotTab();
  renderMorganHistoryTab();
  lucide.createIcons();
}

function renderMorganSnapshotTab() {
  const health = calculateFinancialHealthScore();
  const cardAnalysis = getCardsFloatAnalysis();
  const anomalyData = detectExpenseAnomalies();
  const forecast = (state && state.forecast) || [];
  const familyMem = loadFamilyMemory();
  const facts = loadMorganFacts();

  const currentMonthForecast = forecast[0] || { totalIncomes: 0, totalExpenses: 0, cardBills: [] };
  const netSurplus = (currentMonthForecast.totalIncomes || 0) - (currentMonthForecast.totalExpenses || 0);

  const cardsContainer = document.getElementById('morgan-live-snapshot-cards');
  if (cardsContainer) {
    cardsContainer.innerHTML = `
      <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px;">
        <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 600; display: block;">Liquidez Bancária</span>
        <strong style="font-size: 1.1rem; color: var(--foreground);">${formatCurrency(health.totalLiquid)}</strong>
        <small style="display: block; font-size: 0.72rem; color: #10b981; margin-top: 2px;">${health.coverageMonths} meses de reserva</small>
      </div>
      <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px;">
        <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 600; display: block;">Superávit Previsto</span>
        <strong style="font-size: 1.1rem; color: ${netSurplus >= 0 ? '#10b981' : '#ff453a'};">${formatCurrency(netSurplus)}</strong>
        <small style="display: block; font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">Receitas: ${formatCurrency(currentMonthForecast.totalIncomes || 0)}</small>
      </div>
      <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px;">
        <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 600; display: block;">Faturas de Cartão</span>
        <strong style="font-size: 1.1rem; color: #f59e0b;">${formatCurrency(health.totalCardBills)}</strong>
        <small style="display: block; font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">Compromete ${health.cardDebtRatio}% da renda</small>
      </div>
      <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px;">
        <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 600; display: block;">Saúde Orçamentária</span>
        <strong style="font-size: 1.1rem; color: ${health.badgeColor};">${health.score}/100</strong>
        <small style="display: block; font-size: 0.72rem; color: ${health.badgeColor}; margin-top: 2px;">${health.badge}</small>
      </div>
    `;
  }

  const rawPre = document.getElementById('morgan-raw-snapshot');
  if (rawPre) {
    const snapshotData = {
      timestamp: new Date().toISOString(),
      saude: {
        score: health.score,
        classificacao: health.badge,
        liquidezDisponivel: health.totalLiquid,
        mesesReservaEmergencia: health.coverageMonths,
        superavitPrevistoMes: netSurplus,
        totalFaturasCartao: health.totalCardBills
      },
      diretrizesEstrategicas: familyMem,
      fatosMemorizadosUsuario: facts,
      cartoesMonitorados: cardAnalysis.map(c => ({
        nome: c.name,
        diaFechamento: c.closingDay,
        diaVencimento: c.dueDay,
        floatAtualDias: c.floatDays,
        diasAteFechamento: c.daysUntilClosing,
        status: c.statusTip
      })),
      despesasSuperfluasDetectadas: anomalyData.anomalies,
      projecaoMeses: forecast.slice(0, 6).map(f => ({
        mes: f.label,
        receitas: f.totalIncomes,
        despesas: f.totalExpenses,
        saldoAcumulado: f.accumulatedBalance
      }))
    };
    rawPre.textContent = JSON.stringify(snapshotData, null, 2);
  }
}

function renderMorganHistoryTab() {
  const container = document.getElementById('morgan-chat-history-log');
  if (!container) return;

  if (!aiConversationHistory || aiConversationHistory.length === 0) {
    container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 20px;">Nenhum diálogo registrado nesta sessão ainda.</div>';
    return;
  }

  container.innerHTML = aiConversationHistory.map(item => `
    <div style="background: rgba(0,0,0,0.03); border: 1px solid var(--border-color); border-radius: 8px; padding: 10px 14px;">
      <span style="font-size: 0.72rem; font-weight: 700; color: ${item.role === 'user' ? '#0066cc' : '#10b981'}; text-transform: uppercase;">
        ${item.role === 'user' ? 'Você' : 'Morgan (CFO)'}
      </span>
      <p style="margin: 4px 0 0 0; font-size: 0.85rem; color: var(--foreground); white-space: pre-wrap;">${escapeHtml(item.text)}</p>
    </div>
  `).join('');
}

// ================= SISTEMA DE ATUALIZAÇÃO / REFRESH MÓVEL & DESKTOP =================
async function triggerManualRefresh(quiet = false) {
  if (typeof sendTelemetry === 'function') {
    sendTelemetry({ type: 'MANUAL_REFRESH', quiet: quiet });
  }
  const icon = document.getElementById('refresh-btn-icon');
  const btn = document.getElementById('refresh-data-btn');
  const ptrIcon = document.getElementById('ptr-icon');
  const ptrText = document.getElementById('ptr-text');
  const ptrIndicator = document.getElementById('pull-to-refresh-indicator');

  if (icon) icon.classList.add('spinning');
  if (btn) btn.classList.add('refreshing');
  if (ptrIcon) ptrIcon.classList.add('spinning');
  if (ptrText) ptrText.textContent = 'Atualizando dados...';

  if (!quiet) {
    showBgJobToast('Sincronizando com o servidor...');
  }

  // Safety timer para garantir que a interface desloque os spinners mesmo em erros imprevistos
  const safetyTimer = setTimeout(() => {
    const activeBtn = document.getElementById('refresh-data-btn');
    if (activeBtn) activeBtn.classList.remove('refreshing');
    document.querySelectorAll('#refresh-btn-icon, #ptr-icon, .refresh-pill-btn svg, .refresh-pill-btn i').forEach(el => {
      el.classList.remove('spinning');
    });
  }, 8000);

  try {
    const refreshTask = (async () => {
      // 1. Recarregar lista de usuários e permissões
      await loadUsersOnly();
      // 2. Recarregar todas as entidades do banco
      await loadAllData();
    })();

    const timeoutTask = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Tempo limite de rede atingido (8s)')), 8000);
    });

    await Promise.race([refreshTask, timeoutTask]);

    if (!quiet) {
      showBgJobToast('Dados atualizados com sucesso!', 2500, true);
    }
  } catch (err) {
    console.error('Erro na atualização manual de dados:', err);
    if (!quiet) {
      showBgJobToast('Falha na sincronização: ' + (err.message || 'Erro de rede'), 3000, false);
    }
  } finally {
    clearTimeout(safetyTimer);
    const activeBtn = document.getElementById('refresh-data-btn');
    if (activeBtn) activeBtn.classList.remove('refreshing');

    // Remover a classe 'spinning' de todos os ícones de refresh no DOM (inclusive pós-recriação do Lucide)
    document.querySelectorAll('#refresh-btn-icon, #ptr-icon, .refresh-pill-btn svg, .refresh-pill-btn i, .spinning').forEach(el => {
      el.classList.remove('spinning');
    });

    const activePtrText = document.getElementById('ptr-text');
    if (activePtrText) activePtrText.textContent = 'Puxe para atualizar';

    const activePtrIndicator = document.getElementById('pull-to-refresh-indicator');
    if (activePtrIndicator) {
      activePtrIndicator.style.transform = 'translateX(-50%) translateY(-100%)';
      activePtrIndicator.classList.remove('visible');
    }
  }
}

// Gesto Pull-to-Refresh tátil nativo para Smartphones e Tablets
function initPullToRefresh() {
  const indicator = document.getElementById('pull-to-refresh-indicator');
  const ptrIcon = document.getElementById('ptr-icon');
  const ptrText = document.getElementById('ptr-text');
  if (!indicator) return;

  let startY = 0;
  let currentY = 0;
  let isPulling = false;
  const threshold = 65;

  window.addEventListener('touchstart', (e) => {
    if ((window.scrollY || document.documentElement.scrollTop) <= 5 && e.touches.length === 1) {
      startY = e.touches[0].clientY;
      isPulling = true;
    }
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!isPulling) return;
    currentY = e.touches[0].clientY;
    const diff = currentY - startY;

    if (diff > 0 && (window.scrollY || document.documentElement.scrollTop) <= 5) {
      const pullDist = Math.min(diff * 0.42, 85);
      indicator.style.transform = `translateX(-50%) translateY(${pullDist - 60}px)`;
      indicator.classList.add('visible');

      if (pullDist >= threshold) {
        if (ptrText) ptrText.textContent = 'Solte para atualizar';
        if (ptrIcon) ptrIcon.style.transform = 'rotate(180deg)';
      } else {
        if (ptrText) ptrText.textContent = 'Puxe para atualizar';
        if (ptrIcon) ptrIcon.style.transform = 'rotate(0deg)';
      }
    }
  }, { passive: true });

  window.addEventListener('touchend', async () => {
    if (!isPulling) return;
    const diff = currentY - startY;
    isPulling = false;

    const pullDist = Math.min(diff * 0.42, 85);
    if (diff > 0 && pullDist >= threshold && (window.scrollY || document.documentElement.scrollTop) <= 5) {
      indicator.style.transform = 'translateX(-50%) translateY(14px)';
      await triggerManualRefresh();
    } else {
      indicator.style.transform = 'translateX(-50%) translateY(-100%)';
      indicator.classList.remove('visible');
    }
    startY = 0;
    currentY = 0;
  });
}

// ================= SINCRONIZAÇÃO REATIVA MULTIDISPOSITIVO =================
// 1. Ao retornar ao app no celular/tablet (desbloqueio ou troca de abas)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.user) {
    console.log('[LIFECYCLE] App visível novamente - checando sincronização imediatamente...');
    checkAndSyncIfChanged(true);
    processOfflineOutbox();
  }
});

// 2. Ao alternar janelas no Desktop / Tablet
window.addEventListener('focus', () => {
  if (state.user) {
    checkAndSyncIfChanged();
  }
});

// 3. Ao recuperar conexão de rede (após túnel, garagem ou perda de 4G/5G)
window.addEventListener('online', () => {
  console.log('[NETWORK] Conexão restabelecida. Sincronizando e descarregando outbox...');
  showBgJobToast('Conexão restabelecida! Sincronizando...', 2500, true);
  processOfflineOutbox();
  checkAndSyncIfChanged(true);
  initRealtimeSync();
});

// 4. Ao restaurar página do cache do navegador (BFCache / Mobile Safari)
window.addEventListener('pageshow', (event) => {
  if (state.user) {
    checkAndSyncIfChanged(true);
  }
});

// 5. Polling de contingência periódica a cada 8 segundos (fallback ultraleve de ~50 bytes caso SSE seja bloqueado por proxy ou operadora móvel)
setInterval(() => {
  if (state.user && document.visibilityState === 'visible') {
    checkAndSyncIfChanged();
  }
}, 8000);

// ================= INICIALIZAÇÃO =================
window.addEventListener('DOMContentLoaded', () => {
  if (typeof sendTelemetry === 'function') {
    sendTelemetry({ type: 'DOM_READY' });
  }
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('tx-date').value = today;
  
  // Executar simulações iniciais para exibir valores realistas na primeira visita à calculadora
  setTimeout(() => {
    try {
      calculateInvestments();
      calculateFinance();
      calculateCompare();
    } catch(e) {
      console.warn("Erro ao iniciar simulações:", e);
    }
  }, 1000);

  initTheme();
  initApp();
  adaptNavForMobile();
  initAiAgent();
  initPullToRefresh();
});
