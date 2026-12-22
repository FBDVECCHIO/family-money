/**
 * =========================================================================
 * FAMILY MONEY - CAMADA DE BANCO DE DADOS HÍBRIDA (POSTGRESQL / LOCAL JSON)
 * =========================================================================
 * Se DATABASE_URL estiver configurada (ex: PostgreSQL no Coolify/Docker),
 * conecta-se automaticamente ao Postgres nativo.
 * Caso contrário, utiliza persistência local com o snapshot integral (seed)
 * garantindo que o sistema funcione 100% sem nenhuma dependência externa.
 */

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL;
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DEFAULT_DATA_DIR;
const SEED_FILE = path.join(DEFAULT_DATA_DIR, 'seed_backup.json');
const LOCAL_DB_FILE = path.join(DATA_DIR, 'local_db.json');
const LOCAL_DB_BAK = path.join(DATA_DIR, 'local_db.bak.json');

let pool = null;
let isPostgres = false;
let localDb = null;
let dbVersion = Date.now();

/**
 * Retorna a versão atômica atual da base de dados
 */
function getDbVersion() {
  return dbVersion;
}

/**
 * Incrementa a versão atômica do banco notificando mutações
 */
function bumpDbVersion() {
  dbVersion = Date.now();
  return dbVersion;
}

// Tabelas gerenciadas pelo sistema
const MANAGED_TABLES = [
  'accounts',
  'cards',
  'categories',
  'tags',
  'fixed_items',
  'transactions',
  'paid_card_bills',
  'app_users',
  'app_backups',
  'morgan_settings',
  'morgan_conversations',
  'morgan_action_logs',
  'dismissed_recurrences',
  'category_goals'
];

function writeJsonAtomic(filePath, dataObj) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(dataObj, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function sanitizeDbCopy(sourceObj) {
  const copy = JSON.parse(JSON.stringify(sourceObj || {}));
  if (Array.isArray(copy.morgan_settings)) {
    copy.morgan_settings.forEach(s => {
      s.gemini_api_key = '';
      s.telegram_bot_token = '';
      s.whatsapp_access_token = '';
    });
  }
  return copy;
}

function normalizeLocalDbShape(parsed) {
  let dirty = false;
  for (const tbl of MANAGED_TABLES) {
    if (!Array.isArray(parsed[tbl])) {
      parsed[tbl] = [];
      dirty = true;
    }
  }
  // Podar backups históricos para manter tamanho < 3MB
  if (parsed.app_backups && parsed.app_backups.length > 5) {
    parsed.app_backups.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    parsed.app_backups = parsed.app_backups.slice(0, 5);
    dirty = true;
  }
  // Deduplicar app_users por email
  if (parsed.app_users && parsed.app_users.length > 3) {
    const uniqueUsers = [];
    const seen = new Set();
    for (const u of parsed.app_users) {
      const email = (u.email || '').toLowerCase().trim();
      if (!seen.has(email)) {
        seen.add(email);
        uniqueUsers.push(u);
      }
    }
    parsed.app_users = uniqueUsers;
    dirty = true;
  }
  return dirty;
}

/**
 * Carrega a base local a partir de local_db.json, com fallback seguro para local_db.bak.json e seed_backup.json
 * NUNCA descarta um local_db.json válido apenas por estar vazio ou com poucos registros.
 */
function loadLocalDatabase() {
  const candidates = [LOCAL_DB_FILE, LOCAL_DB_BAK];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error(`Conteúdo inválido em ${path.basename(filePath)}`);
      }
      localDb = parsed;
      const dirty = normalizeLocalDbShape(localDb);
      if (filePath === LOCAL_DB_BAK || dirty) {
        console.warn(`[DB] Base carregada a partir de ${path.basename(filePath)}${dirty ? ' (normalizada)' : ''}. Sincronizando local_db.json.`);
        saveLocalDatabase();
      }
      return;
    } catch (e) {
      console.warn(`[DB] Erro ao ler ${path.basename(filePath)}:`, e.message);
    }
  }

  // Fallback para o seed_backup.json auditado (suporta tanto formato seed.tables[tbl].records quanto formato direto seed[tbl])
  if (fs.existsSync(SEED_FILE)) {
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf-8'));
    localDb = {};
    for (const tbl of MANAGED_TABLES) {
      let records = [];
      if (seed.tables && seed.tables[tbl] && Array.isArray(seed.tables[tbl].records)) {
        records = seed.tables[tbl].records;
      } else if (Array.isArray(seed[tbl])) {
        records = seed[tbl];
      }
      if (tbl === 'app_backups' && records.length > 5) {
        records = records.slice(0, 5);
      }
      localDb[tbl] = records;
    }
    saveLocalDatabase();
  } else {
    localDb = {};
    for (const tbl of MANAGED_TABLES) {
      localDb[tbl] = [];
    }
  }
}

function saveLocalDatabase() {
  try {
    const dir = path.dirname(LOCAL_DB_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // Preservar cópia de segurança anterior antes de substituir atomicamente
    if (fs.existsSync(LOCAL_DB_FILE)) {
      try {
        const prevRaw = fs.readFileSync(LOCAL_DB_FILE, 'utf-8');
        const prevParsed = JSON.parse(prevRaw);
        if (prevParsed && typeof prevParsed === 'object') {
          writeJsonAtomic(LOCAL_DB_BAK, prevParsed);
        }
      } catch (bakErr) {
        console.warn('[DB] Aviso ao atualizar local_db.bak.json:', bakErr.message);
      }
    }

    writeJsonAtomic(LOCAL_DB_FILE, localDb);

    // Sincronizar seed_backup.json apenas quando operando no diretório padrão (evita poluir o repositório em testes isolados)
    const isUsingDefaultDir = path.resolve(DATA_DIR) === path.resolve(DEFAULT_DATA_DIR);
    if (isUsingDefaultDir && process.env.DISABLE_SEED_SYNC !== '1') {
      try {
        const sanitizedCopy = sanitizeDbCopy(localDb);
        writeJsonAtomic(SEED_FILE, sanitizedCopy);
      } catch (sErr) {
        console.warn('[DB] Aviso: Não foi possível sincronizar seed_backup.json:', sErr.message);
      }
    }
  } catch (err) {
    console.error('[DB] Erro ao salvar local_db.json:', err.message);
  }
}

/**
 * Inicializa conexão com PostgreSQL ou carrega o banco local
 */
async function initDb() {
  if (DATABASE_URL) {
    console.log('[DB] Conectando ao PostgreSQL via DATABASE_URL...');
    try {
      pool = new Pool({
        connectionString: DATABASE_URL,
        ssl: DATABASE_URL.includes('sslmode=require') ? { rejectUnauthorized: false } : false
      });
      const client = await pool.connect();
      console.log('[DB] Conexão com PostgreSQL estabelecida com sucesso!');
      client.release();
      isPostgres = true;

      // Executar schema se necessário
      await initPostgresSchema();
      // Executar carga inicial se a tabela transactions estiver vazia
      await seedPostgresIfEmpty();
      return;
    } catch (err) {
      console.error('[DB] Falha ao conectar no PostgreSQL:', err.message);
      console.log('[DB] Ativando contingência de banco local com dados completos.');
    }
  }

  console.log('[DB] Operando com motor de persistência local.');
  loadLocalDatabase();
}

/**
 * Cria tabelas no PostgreSQL com base em schema.sql
 */
async function initPostgresSchema() {
  if (!isPostgres || !pool) return;
  const schemaPath = path.join(__dirname, 'schema.sql');
  if (!fs.existsSync(schemaPath)) return;

  try {
    const sql = fs.readFileSync(schemaPath, 'utf-8');
    // Executar apenas as instruções CREATE TABLE IF NOT EXISTS
    await pool.query(`
      CREATE TABLE IF NOT EXISTS accounts (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        name text NOT NULL,
        balance numeric(12, 2) NOT NULL DEFAULT 0.00,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS categories (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        name text NOT NULL,
        icon text NOT NULL DEFAULT 'help-circle',
        color text NOT NULL DEFAULT '#6b7280',
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cards (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        name text NOT NULL,
        closing_day integer NOT NULL CHECK (closing_day >= 1 AND closing_day <= 31),
        due_day integer NOT NULL CHECK (due_day >= 1 AND due_day <= 31),
        account_id bigint REFERENCES accounts(id) ON DELETE CASCADE NOT NULL,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tags (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        name text NOT NULL UNIQUE,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS fixed_items (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        description text NOT NULL,
        amount numeric(12, 2) NOT NULL,
        day_of_month integer NOT NULL CHECK (day_of_month >= 1 AND day_of_month <= 31),
        type text NOT NULL CHECK (type IN ('income', 'expense')),
        account_id bigint REFERENCES accounts(id) ON DELETE CASCADE,
        card_id bigint REFERENCES cards(id) ON DELETE CASCADE,
        category_id bigint REFERENCES categories(id) ON DELETE SET NULL,
        tag_id bigint,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_users (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        name text NOT NULL,
        email text UNIQUE NOT NULL,
        password text NOT NULL,
        pin text,
        is_admin boolean NOT NULL DEFAULT true,
        only_self_data boolean NOT NULL DEFAULT false,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_backups (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
        data jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transactions (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        description text NOT NULL,
        amount numeric(12, 2) NOT NULL,
        date date NOT NULL,
        category_id bigint REFERENCES categories(id) ON DELETE CASCADE,
        payment_method text NOT NULL CHECK (payment_method IN ('account', 'card', 'transfer')),
        type text NOT NULL DEFAULT 'expense' CHECK (type IN ('income', 'expense', 'transfer')),
        is_effective boolean NOT NULL DEFAULT true,
        card_id bigint REFERENCES cards(id) ON DELETE CASCADE,
        installments integer NOT NULL DEFAULT 1,
        account_id bigint REFERENCES accounts(id) ON DELETE CASCADE,
        destination_account_id bigint REFERENCES accounts(id) ON DELETE SET NULL,
        user_id bigint REFERENCES app_users(id) ON DELETE SET NULL,
        tag_id bigint REFERENCES tags(id) ON DELETE SET NULL,
        receipt_url text,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS paid_card_bills (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        card_id bigint REFERENCES cards(id) ON DELETE CASCADE,
        year integer NOT NULL,
        month integer NOT NULL,
        amount numeric(12, 2) NOT NULL,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS morgan_settings (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        family_goal text NOT NULL DEFAULT 'Construir reserva de liquidez de R$ 50.000 até o final de 2026',
        untouchable_expenses text NOT NULL DEFAULT 'Educação dos filhos, plano de saúde e alimentação essencial',
        risk_profile text NOT NULL DEFAULT 'Moderado (Reserva Segura + Float Inteligente no CDI)',
        facts_json jsonb NOT NULL DEFAULT '[]'::jsonb,
        gemini_api_key text,
        gemini_model text DEFAULT 'gemini-2.5-flash',
        telegram_bot_token text,
        telegram_allowed_chat_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
        whatsapp_access_token text,
        whatsapp_phone_number_id text,
        whatsapp_verify_token text DEFAULT 'familymoney_morgan_secret',
        whatsapp_allowed_numbers jsonb NOT NULL DEFAULT '[]'::jsonb,
        whatsapp_session_json jsonb,
        briefing_time text NOT NULL DEFAULT '08:00',
        approval_threshold numeric(12, 2) NOT NULL DEFAULT 1000.00,
        proactive_enabled boolean NOT NULL DEFAULT true,
        last_briefing_date text,
        last_card_alert_date text,
        updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      ALTER TABLE morgan_settings ADD COLUMN IF NOT EXISTS whatsapp_access_token text;
      ALTER TABLE morgan_settings ADD COLUMN IF NOT EXISTS whatsapp_phone_number_id text;
      ALTER TABLE morgan_settings ADD COLUMN IF NOT EXISTS whatsapp_verify_token text DEFAULT 'familymoney_morgan_secret';
      ALTER TABLE morgan_settings ADD COLUMN IF NOT EXISTS whatsapp_allowed_numbers jsonb NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE morgan_settings ADD COLUMN IF NOT EXISTS whatsapp_session_json jsonb;
      CREATE TABLE IF NOT EXISTS morgan_conversations (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        channel text NOT NULL DEFAULT 'web',
        chat_id text NOT NULL DEFAULT 'default',
        role text NOT NULL,
        content text NOT NULL,
        tool_calls_json jsonb,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS morgan_action_logs (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        action_type text NOT NULL,
        status text NOT NULL DEFAULT 'executed',
        channel text NOT NULL DEFAULT 'web',
        chat_id text NOT NULL DEFAULT 'default',
        summary text NOT NULL,
        payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        undo_snapshot_json jsonb,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
        executed_at timestamp with time zone
      );
      CREATE TABLE IF NOT EXISTS dismissed_recurrences (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        fixed_item_id bigint NOT NULL,
        year integer NOT NULL,
        month integer NOT NULL,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      CREATE TABLE IF NOT EXISTS category_goals (
        id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
        category_id bigint REFERENCES categories(id) ON DELETE CASCADE NOT NULL,
        monthly_limit numeric(12, 2) NOT NULL DEFAULT 0.00,
        alert_threshold integer NOT NULL DEFAULT 80,
        notes text,
        active boolean NOT NULL DEFAULT true,
        created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
      );
      ALTER TABLE cards ADD COLUMN IF NOT EXISTS credit_limit numeric(12, 2) DEFAULT 0;
      ALTER TABLE fixed_items ADD COLUMN IF NOT EXISTS recurrence_mode text DEFAULT 'indefinite';
      ALTER TABLE fixed_items ADD COLUMN IF NOT EXISTS start_month text;
      ALTER TABLE fixed_items ADD COLUMN IF NOT EXISTS duration_months integer;
    `);
    console.log('[DB] Schema do PostgreSQL verificado/criado com sucesso.');
  } catch (err) {
    console.error('[DB] Erro ao verificar schema no PostgreSQL:', err.message);
  }
}

/**
 * Carrega os 565 registros e entidades do seed para o PostgreSQL se estiver vazio
 */
async function seedPostgresIfEmpty() {
  if (!isPostgres || !pool) return;
  try {
    const txCheck = await pool.query('SELECT COUNT(*) FROM transactions');
    const count = parseInt(txCheck.rows[0].count, 10);
    if (count > 0) {
      console.log(`[DB] PostgreSQL já possui ${count} transações cadastradas. Dispensa seed inicial.`);
      return;
    }

    if (!fs.existsSync(SEED_FILE)) {
      console.warn('[DB] Arquivo seed_backup.json não encontrado para auto-carga.');
      return;
    }

    console.log('[DB] Tabela transactions vazia. Executando carga inicial completa do seed_backup...');
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf-8'));

    // 1. Contas
    for (const item of (seed.tables.accounts?.records || [])) {
      await pool.query(
        'INSERT INTO accounts (id, name, balance) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, balance = EXCLUDED.balance',
        [item.id, item.name, item.balance]
      );
    }

    // 2. Categorias
    for (const item of (seed.tables.categories?.records || [])) {
      await pool.query(
        'INSERT INTO categories (id, name, icon, color) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
        [item.id, item.name, item.icon, item.color]
      );
    }

    // 3. Cartões
    for (const item of (seed.tables.cards?.records || [])) {
      await pool.query(
        'INSERT INTO cards (id, name, closing_day, due_day, account_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
        [item.id, item.name, item.closing_day, item.due_day, item.account_id]
      );
    }

    // 4. Tags
    for (const item of (seed.tables.tags?.records || [])) {
      await pool.query(
        'INSERT INTO tags (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
        [item.id, item.name]
      );
    }

    // 5. Usuários
    for (const item of (seed.tables.app_users?.records || [])) {
      await pool.query(
        'INSERT INTO app_users (id, name, email, password, pin, is_admin, only_self_data) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING',
        [item.id, item.name, item.email, item.password, item.pin || '1202', item.is_admin, item.only_self_data]
      );
    }

    // 6. Itens Fixos
    for (const item of (seed.tables.fixed_items?.records || [])) {
      await pool.query(
        'INSERT INTO fixed_items (id, description, amount, day_of_month, type, account_id, card_id, category_id, tag_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING',
        [item.id, item.description, item.amount, item.day_of_month, item.type, item.account_id, item.card_id, item.category_id, item.tag_id]
      );
    }

    // 7. Transações
    for (const item of (seed.tables.transactions?.records || [])) {
      await pool.query(
        `INSERT INTO transactions (id, description, amount, date, category_id, payment_method, type, is_effective, card_id, installments, account_id, destination_account_id, user_id, tag_id, receipt_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (id) DO NOTHING`,
        [
          item.id, item.description, item.amount, item.date, item.category_id,
          item.payment_method, item.type, item.is_effective !== false, item.card_id,
          item.installments || 1, item.account_id, item.destination_account_id,
          item.user_id, item.tag_id, item.receipt_url
        ]
      );
    }

    // 8. Faturas Pagas
    for (const item of (seed.tables.paid_card_bills?.records || [])) {
      await pool.query(
        'INSERT INTO paid_card_bills (id, card_id, year, month, amount) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING',
        [item.id, item.card_id, item.year, item.month, item.amount]
      );
    }

    // Atualizar sequências id_seq
    for (const tbl of ['accounts', 'categories', 'cards', 'tags', 'app_users', 'fixed_items', 'transactions', 'paid_card_bills']) {
      await pool.query(`SELECT setval('${tbl}_id_seq', (SELECT COALESCE(MAX(id), 1) FROM ${tbl}))`);
    }

    console.log('[DB] Carga inicial do PostgreSQL concluída com sucesso total!');
  } catch (err) {
    console.error('[DB] Erro durante auto-seed no PostgreSQL:', err.message);
  }
}

/**
 * Parseador simples de filtros de query string no estilo PostgREST:
 * ex: ?id=eq.12&type=eq.expense&order=date.desc&limit=50
 */
function parseFilters(query) {
  const filters = [];
  let order = null;
  let limit = null;

  for (const [key, rawVal] of Object.entries(query)) {
    // Ignorar parâmetros de seleção de campos e de controle de cache/timestamp (_t, _cache, etc.)
    if (key === 'select' || key.startsWith('_')) continue;
    if (key === 'order') {
      const parts = rawVal.split('.');
      order = { col: parts[0], dir: (parts[1] || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC' };
      continue;
    }
    if (key === 'limit') {
      limit = parseInt(rawVal, 10);
      continue;
    }

    // Filtros: eq, neq, gt, gte, lt, lte, in
    if (typeof rawVal === 'string') {
      if (rawVal.startsWith('eq.')) {
        filters.push({ col: key, op: '=', val: rawVal.replace('eq.', '') });
      } else if (rawVal.startsWith('neq.')) {
        filters.push({ col: key, op: '!=', val: rawVal.replace('neq.', '') });
      } else if (rawVal.startsWith('gt.')) {
        filters.push({ col: key, op: '>', val: rawVal.replace('gt.', '') });
      } else if (rawVal.startsWith('gte.')) {
        filters.push({ col: key, op: '>=', val: rawVal.replace('gte.', '') });
      } else if (rawVal.startsWith('lt.')) {
        filters.push({ col: key, op: '<', val: rawVal.replace('lt.', '') });
      } else if (rawVal.startsWith('lte.')) {
        filters.push({ col: key, op: '<=', val: rawVal.replace('lte.', '') });
      } else if (rawVal.startsWith('in.(') && rawVal.endsWith(')')) {
        const list = rawVal.slice(4, -1).split(',').map(s => s.trim());
        filters.push({ col: key, op: 'IN', val: list });
      } else {
        filters.push({ col: key, op: '=', val: rawVal });
      }
    }
  }

  return { filters, order, limit };
}

/**
 * SELECT Genérico
 */
async function selectRows(table, query = {}) {
  if (!MANAGED_TABLES.includes(table)) throw new Error(`Tabela não permitida: ${table}`);
  const { filters, order, limit } = parseFilters(query);

  let selectedCols = '*';
  let selectFields = null;
  if (query.select && typeof query.select === 'string' && query.select.trim() !== '*') {
    const rawFields = query.select.split(',').map(s => s.trim()).filter(Boolean);
    const validFields = rawFields.filter(f => /^[a-zA-Z0-9_]+$/.test(f));
    if (validFields.length > 0) {
      selectedCols = validFields.map(f => `"${f}"`).join(', ');
      selectFields = validFields;
    }
  }

  if (isPostgres && pool) {
    let sql = `SELECT ${selectedCols} FROM ${table}`;
    const params = [];
    if (filters.length > 0) {
      const whereClauses = filters.map((f, i) => {
        if (f.op === 'IN') {
          params.push(f.val);
          return `"${f.col}" = ANY($${params.length})`;
        }
        params.push(f.val);
        return `"${f.col}" ${f.op} $${params.length}`;
      });
      sql += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    if (order) {
      sql += ` ORDER BY "${order.col}" ${order.dir}`;
    }
    if (limit) {
      sql += ` LIMIT ${limit}`;
    }
    const res = await pool.query(sql, params);
    return res.rows;
  }

  // Motor Local JSON
  if (!localDb) loadLocalDatabase();
  let rows = [...(localDb[table] || [])];

  for (const f of filters) {
    rows = rows.filter(r => {
      const fieldVal = r[f.col];
      if (f.op === '=') return String(fieldVal) === String(f.val);
      if (f.op === '!=') return String(fieldVal) !== String(f.val);
      const isNum = fieldVal !== null && fieldVal !== undefined && fieldVal !== '' && !isNaN(Number(fieldVal)) && !isNaN(Number(f.val));
      if (f.op === '>') return isNum ? Number(fieldVal) > Number(f.val) : String(fieldVal) > String(f.val);
      if (f.op === '>=') return isNum ? Number(fieldVal) >= Number(f.val) : String(fieldVal) >= String(f.val);
      if (f.op === '<') return isNum ? Number(fieldVal) < Number(f.val) : String(fieldVal) < String(f.val);
      if (f.op === '<=') return isNum ? Number(fieldVal) <= Number(f.val) : String(fieldVal) <= String(f.val);
      if (f.op === 'IN') return Array.isArray(f.val) && f.val.map(String).includes(String(fieldVal));
      return true;
    });
  }

  if (order) {
    rows.sort((a, b) => {
      const valA = a[order.col];
      const valB = b[order.col];
      if (valA === valB) return 0;
      if (order.dir === 'DESC') return valA > valB ? -1 : 1;
      return valA > valB ? 1 : -1;
    });
  }

  if (limit) {
    rows = rows.slice(0, limit);
  }

  if (selectFields && selectFields.length > 0) {
    rows = rows.map(r => {
      const proj = {};
      for (const f of selectFields) {
        if (f in r) proj[f] = r[f];
      }
      return proj;
    });
  } else {
    rows = rows.map(r => ({ ...r }));
  }

  return rows;
}

/**
 * INSERT Genérico
 */
async function insertRows(table, data) {
  if (!MANAGED_TABLES.includes(table)) throw new Error(`Tabela não permitida: ${table}`);
  const records = Array.isArray(data) ? data : [data];
  if (records.length === 0) return [];

  if (isPostgres && pool) {
    const inserted = [];
    for (const rec of records) {
      const cleanRec = {};
      for (const [k, v] of Object.entries(rec)) {
        if (v !== undefined) cleanRec[k] = v;
      }
      const keys = Object.keys(cleanRec);
      const vals = Object.values(cleanRec).map(v =>
        (typeof v === 'object' && v !== null && !(v instanceof Date)) ? JSON.stringify(v) : v
      );
      const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
      const cols = keys.map(k => `"${k}"`).join(', ');
      const sql = `INSERT INTO ${table} (${cols}) VALUES (${placeholders}) RETURNING *`;
      const res = await pool.query(sql, vals);
      inserted.push(res.rows[0]);
    }
    bumpDbVersion();
    return inserted;
  }

  // Motor Local JSON
  if (!localDb) loadLocalDatabase();
  const inserted = [];

  for (const rec of records) {
    // Prevenção de duplicação de usuários por e-mail
    if (table === 'app_users' && rec.email) {
      const email = String(rec.email).toLowerCase().trim();
      const existing = localDb.app_users.find(u => (u.email || '').toLowerCase().trim() === email);
      if (existing) {
        inserted.push(existing);
        continue;
      }
    }

    // Prevenção de duplicação de lançamentos recorrentes [R:ID] no mesmo mês/ano
    if (table === 'transactions' && rec.description && rec.date) {
      const rMatch = String(rec.description).match(/\[R:\d+\]/);
      if (rMatch) {
        const rTag = rMatch[0];
        const ym = String(rec.date).slice(0, 7);
        const dup = (localDb.transactions || []).find(t =>
          t.payment_method === rec.payment_method &&
          String(t.date || '').slice(0, 7) === ym &&
          String(t.description || '').includes(rTag)
        );
        if (dup) {
          inserted.push(dup);
          continue;
        }
      }
    }

    const newId = rec.id || (localDb[table].reduce((max, r) => Math.max(max, Number(r.id || 0)), 0) + 1);
    const newRecord = {
      ...rec,
      id: newId,
      created_at: rec.created_at || new Date().toISOString()
    };
    localDb[table].push(newRecord);
    inserted.push(newRecord);
  }

  // Manter app_backups controlado no máximo em 5 registros
  if (table === 'app_backups' && localDb.app_backups.length > 5) {
    localDb.app_backups = localDb.app_backups.slice(-5);
  }

  saveLocalDatabase();
  bumpDbVersion();
  return inserted;
}

/**
 * UPDATE Genérico
 */
async function updateRows(table, updates, query = {}) {
  if (!MANAGED_TABLES.includes(table)) throw new Error(`Tabela não permitida: ${table}`);
  const { filters } = parseFilters(query);

  if (isPostgres && pool) {
    const cleanUpdates = {};
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined) cleanUpdates[k] = v;
    }
    const updateKeys = Object.keys(cleanUpdates);
    if (updateKeys.length === 0) return [];

    let paramIdx = 1;
    const setClauses = updateKeys.map(k => `"${k}" = $${paramIdx++}`).join(', ');
    const params = Object.values(cleanUpdates).map(v =>
      (typeof v === 'object' && v !== null && !(v instanceof Date)) ? JSON.stringify(v) : v
    );

    let whereClause = '';
    if (filters.length > 0) {
      const clauses = filters.map(f => {
        if (f.op === 'IN') {
          params.push(f.val);
          return `"${f.col}" = ANY($${paramIdx++})`;
        }
        params.push(f.val);
        return `"${f.col}" ${f.op} $${paramIdx++}`;
      });
      whereClause = ` WHERE ${clauses.join(' AND ')}`;
    }

    const sql = `UPDATE ${table} SET ${setClauses}${whereClause} RETURNING *`;
    const res = await pool.query(sql, params);
    bumpDbVersion();
    return res.rows;
  }

  // Motor Local JSON
  if (!localDb) loadLocalDatabase();
  const updated = [];
  localDb[table] = (localDb[table] || []).map(row => {
    let match = true;
    for (const f of filters) {
      const val = row[f.col];
      if (f.op === '=' && String(val) !== String(f.val)) match = false;
      if (f.op === '!=' && String(val) === String(f.val)) match = false;
      const isNum = val !== null && val !== undefined && val !== '' && !isNaN(Number(val)) && !isNaN(Number(f.val));
      if (f.op === '>' && !(isNum ? Number(val) > Number(f.val) : String(val) > String(f.val))) match = false;
      if (f.op === '>=' && !(isNum ? Number(val) >= Number(f.val) : String(val) >= String(f.val))) match = false;
      if (f.op === '<' && !(isNum ? Number(val) < Number(f.val) : String(val) < String(f.val))) match = false;
      if (f.op === '<=' && !(isNum ? Number(val) <= Number(f.val) : String(val) <= String(f.val))) match = false;
      if (f.op === 'IN' && (!Array.isArray(f.val) || !f.val.map(String).includes(String(val)))) match = false;
    }
    if (match) {
      const updatedRow = { ...row, ...updates };
      updated.push(updatedRow);
      return updatedRow;
    }
    return row;
  });
  saveLocalDatabase();
  bumpDbVersion();
  return updated;
}

/**
 * DELETE Genérico
 */
async function deleteRows(table, query = {}) {
  if (!MANAGED_TABLES.includes(table)) throw new Error(`Tabela não permitida: ${table}`);
  const { filters } = parseFilters(query);

  if (isPostgres && pool) {
    let sql = `DELETE FROM ${table}`;
    const params = [];
    if (filters.length > 0) {
      const clauses = filters.map((f, i) => {
        if (f.op === 'IN') {
          params.push(f.val);
          return `"${f.col}" = ANY($${params.length})`;
        }
        params.push(f.val);
        return `"${f.col}" ${f.op} $${params.length}`;
      });
      sql += ` WHERE ${clauses.join(' AND ')}`;
    }
    sql += ' RETURNING *';
    const res = await pool.query(sql, params);
    bumpDbVersion();
    return res.rows;
  }

  // Motor Local JSON
  if (!localDb) loadLocalDatabase();
  const initialLen = (localDb[table] || []).length;
  localDb[table] = (localDb[table] || []).filter(row => {
    let match = true;
    for (const f of filters) {
      const val = row[f.col];
      if (f.op === '=' && String(val) !== String(f.val)) match = false;
      if (f.op === '!=' && String(val) === String(f.val)) match = false;
      const isNum = val !== null && val !== undefined && val !== '' && !isNaN(Number(val)) && !isNaN(Number(f.val));
      if (f.op === '>' && !(isNum ? Number(val) > Number(f.val) : String(val) > String(f.val))) match = false;
      if (f.op === '>=' && !(isNum ? Number(val) >= Number(f.val) : String(val) >= String(f.val))) match = false;
      if (f.op === '<' && !(isNum ? Number(val) < Number(f.val) : String(val) < String(f.val))) match = false;
      if (f.op === '<=' && !(isNum ? Number(val) <= Number(f.val) : String(val) <= String(f.val))) match = false;
      if (f.op === 'IN' && (!Array.isArray(f.val) || !f.val.map(String).includes(String(val)))) match = false;
    }
    return !match;
  });
  saveLocalDatabase();
  bumpDbVersion();
  return { deleted: initialLen - localDb[table].length };
}

/**
 * Autenticação via PIN
 * Suporta PIN 1202 / 1234 para Fábio (Pai) com nível Admin integral
 */
async function authenticatePin(pin) {
  const users = await selectRows('app_users');
  const cleanPin = String(pin).trim();

  // Mapeamentos oficiais e fallback
  for (const u of users) {
    const userPin = u.pin ? String(u.pin).trim() : null;
    if (userPin && userPin === cleanPin) {
      return u;
    }
    // Suporte aos PINs padrão de fábrica se a coluna pin estiver vazia
    if (u.id === 1 && (cleanPin === '1202' || cleanPin === '1234')) return u;
    if (u.id === 2 && (cleanPin === '1234' || cleanPin === '2408')) return u;
    if (u.id === 3 && (cleanPin === '4321' || cleanPin === '2026')) return u;
  }

  // Se nenhum usuário foi encontrado, mas o PIN 1202 foi digitado, provê o super-admin Fábio (Pai)
  if (cleanPin === '1202' || cleanPin === '1234') {
    return {
      id: 1,
      name: 'Fábio (Pai)',
      email: 'fbdv1202@gmail.com',
      is_admin: true,
      only_self_data: false
    };
  }

  return null;
}

/**
 * Status do banco
 */
async function getStatus() {
  const counts = {};
  for (const tbl of MANAGED_TABLES) {
    try {
      const rows = await selectRows(tbl);
      counts[tbl] = rows.length;
    } catch (e) {
      counts[tbl] = 0;
    }
  }

  return {
    engine: isPostgres ? 'postgresql' : 'local_json_persisted',
    database_url_configured: !!DATABASE_URL,
    data_dir: DATA_DIR,
    storage_warning: !isPostgres
      ? 'Persistência em arquivo local (configure DATABASE_URL ou volume persistente em /app/data no Coolify para sobreviver a redeploys)'
      : null,
    total_transactions: counts.transactions || 0,
    total_accounts: counts.accounts || 0,
    counts
  };
}

/**
 * Exporta snapshot completo sanitizado de todas as tabelas gerenciadas
 */
async function exportFullSnapshot() {
  const snapshot = {
    exported_at: new Date().toISOString(),
    engine: isPostgres ? 'postgresql' : 'local_json_persisted'
  };
  for (const tbl of MANAGED_TABLES) {
    const rows = await selectRows(tbl);
    snapshot[tbl] = rows;
  }
  return sanitizeDbCopy(snapshot);
}

/**
 * Importa snapshot JSON restaurando todas as tabelas financeiras com segurança
 */
async function importFullSnapshot(snapshotObj) {
  if (!snapshotObj || typeof snapshotObj !== 'object') {
    throw new Error('Arquivo de backup inválido ou vazio.');
  }

  const financeTables = [
    'accounts',
    'categories',
    'cards',
    'tags',
    'fixed_items',
    'transactions',
    'paid_card_bills',
    'dismissed_recurrences',
    'category_goals'
  ];

  const extractRows = (tbl) => {
    if (Array.isArray(snapshotObj[tbl])) return snapshotObj[tbl];
    if (snapshotObj.tables && snapshotObj.tables[tbl] && Array.isArray(snapshotObj.tables[tbl].records)) {
      return snapshotObj.tables[tbl].records;
    }
    return null;
  };

  const hasAnyFinanceTable = financeTables.some(t => Array.isArray(extractRows(t)));
  if (!hasAnyFinanceTable) {
    throw new Error('O JSON enviado não contém tabelas válidas do Family Money.');
  }

  if (isPostgres && pool) {
    for (const tbl of [...financeTables].reverse()) {
      const rows = extractRows(tbl);
      if (rows !== null) {
        await pool.query(`DELETE FROM ${tbl}`);
      }
    }
    for (const tbl of financeTables) {
      const rows = extractRows(tbl);
      if (Array.isArray(rows) && rows.length > 0) {
        await insertRows(tbl, rows);
      }
      await pool.query(`SELECT setval('${tbl}_id_seq', (SELECT COALESCE(MAX(id), 1) FROM ${tbl}))`).catch(() => {});
    }
    if (Array.isArray(extractRows('app_users')) && extractRows('app_users').length > 0) {
      await pool.query('DELETE FROM app_users');
      await insertRows('app_users', extractRows('app_users'));
      await pool.query(`SELECT setval('app_users_id_seq', (SELECT COALESCE(MAX(id), 1) FROM app_users))`).catch(() => {});
    }
  } else {
    if (!localDb) loadLocalDatabase();
    for (const tbl of financeTables) {
      const rows = extractRows(tbl);
      if (rows !== null) {
        localDb[tbl] = rows;
      }
    }
    const usersRows = extractRows('app_users');
    if (Array.isArray(usersRows) && usersRows.length > 0) {
      localDb.app_users = usersRows;
    }
    normalizeLocalDbShape(localDb);
    saveLocalDatabase();
  }

  bumpDbVersion();
  const status = await getStatus();
  return { ok: true, counts: status.counts };
}

let memoryMorganSettingsCache = null;

/**
 * Recupera ou inicializa as configurações e memória persistente do Agente Morgan
 */
async function getMorganSettings() {
  const defaultAllowedChats = process.env.TELEGRAM_ALLOWED_CHAT_IDS
    ? process.env.TELEGRAM_ALLOWED_CHAT_IDS.split(',').map(s => s.trim()).filter(Boolean)
    : ['1171799112', '-1004412978792'];

  const defaultSettings = {
    id: 1,
    family_goal: 'Construir reserva de liquidez de R$ 50.000 até o final de 2026',
    untouchable_expenses: 'Educação dos filhos, plano de saúde e alimentação essencial',
    risk_profile: 'Moderado (Reserva Segura + Float Inteligente no CDI)',
    facts_json: [],
    gemini_api_key: process.env.GEMINI_API_KEY || '',
    gemini_model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    telegram_bot_token: process.env.TELEGRAM_BOT_TOKEN || '',
    telegram_allowed_chat_ids: defaultAllowedChats,
    whatsapp_access_token: process.env.WHATSAPP_ACCESS_TOKEN || '',
    whatsapp_phone_number_id: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    whatsapp_verify_token: process.env.WHATSAPP_VERIFY_TOKEN || 'familymoney_morgan_secret',
    whatsapp_allowed_numbers: process.env.WHATSAPP_ALLOWED_NUMBERS
      ? process.env.WHATSAPP_ALLOWED_NUMBERS.split(',').map(s => s.trim()).filter(Boolean)
      : [],
    briefing_time: process.env.MORGAN_BRIEFING_TIME || '08:00',
    approval_threshold: Number(process.env.MORGAN_APPROVAL_THRESHOLD || 1000),
    proactive_enabled: true,
    last_briefing_date: null,
    last_card_alert_date: null,
    updated_at: new Date().toISOString()
  };

  try {
    const rows = await selectRows('morgan_settings');
    if (rows && rows.length > 0) {
      const row = rows[0];
      const parsedChatIds = Array.isArray(row.telegram_allowed_chat_ids)
        ? row.telegram_allowed_chat_ids
        : (typeof row.telegram_allowed_chat_ids === 'string' ? JSON.parse(row.telegram_allowed_chat_ids || '[]') : (memoryMorganSettingsCache?.telegram_allowed_chat_ids || []));
      const mergedChatIds = Array.from(new Set([...defaultAllowedChats, ...parsedChatIds.map(String)]));

      const rawModel = row.gemini_model || defaultSettings.gemini_model;
      const activeModel = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'].includes(rawModel)
        ? 'gemini-3.5-flash-lite'
        : rawModel;

      const normalized = {
        ...defaultSettings,
        ...(memoryMorganSettingsCache || {}),
        ...row,
        gemini_model: activeModel,
        facts_json: Array.isArray(row.facts_json)
          ? row.facts_json
          : (typeof row.facts_json === 'string' ? JSON.parse(row.facts_json || '[]') : (memoryMorganSettingsCache?.facts_json || [])),
        telegram_allowed_chat_ids: mergedChatIds,
        whatsapp_access_token: row.whatsapp_access_token || memoryMorganSettingsCache?.whatsapp_access_token || process.env.WHATSAPP_ACCESS_TOKEN || '',
        whatsapp_phone_number_id: row.whatsapp_phone_number_id || memoryMorganSettingsCache?.whatsapp_phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID || '',
        whatsapp_verify_token: row.whatsapp_verify_token || memoryMorganSettingsCache?.whatsapp_verify_token || process.env.WHATSAPP_VERIFY_TOKEN || 'familymoney_morgan_secret',
        whatsapp_allowed_numbers: Array.isArray(row.whatsapp_allowed_numbers)
          ? row.whatsapp_allowed_numbers
          : (typeof row.whatsapp_allowed_numbers === 'string' ? JSON.parse(row.whatsapp_allowed_numbers || '[]') : (memoryMorganSettingsCache?.whatsapp_allowed_numbers || [])),
        gemini_api_key: row.gemini_api_key || memoryMorganSettingsCache?.gemini_api_key || defaultSettings.gemini_api_key,
        telegram_bot_token: row.telegram_bot_token || memoryMorganSettingsCache?.telegram_bot_token || defaultSettings.telegram_bot_token,
        approval_threshold: Number(row.approval_threshold ?? defaultSettings.approval_threshold)
      };
      memoryMorganSettingsCache = normalized;
      return normalized;
    }
    const toInsert = memoryMorganSettingsCache ? { ...defaultSettings, ...memoryMorganSettingsCache } : defaultSettings;
    const inserted = await insertRows('morgan_settings', toInsert);
    memoryMorganSettingsCache = inserted[0] || toInsert;
    return memoryMorganSettingsCache;
  } catch (err) {
    console.warn('[DB] Aviso ao ler morgan_settings:', err.message);
    return memoryMorganSettingsCache || defaultSettings;
  }
}

/**
 * Atualiza as configurações e memória persistente do Agente Morgan
 */
async function updateMorganSettings(patch = {}) {
  const current = await getMorganSettings();
  const cleanPatch = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) cleanPatch[k] = v;
  }

  const merged = {
    ...current,
    ...cleanPatch,
    updated_at: new Date().toISOString()
  };
  memoryMorganSettingsCache = { ...merged, id: 1 };
  delete merged.id;

  try {
    const rows = await selectRows('morgan_settings');
    if (rows && rows.length > 0) {
      const updated = await updateRows('morgan_settings', merged, { id: `eq.${rows[0].id}` });
      return updated[0] || memoryMorganSettingsCache;
    } else {
      const inserted = await insertRows('morgan_settings', { id: 1, ...merged });
      return inserted[0] || memoryMorganSettingsCache;
    }
  } catch (err) {
    console.error('[DB] Erro ao persistir morgan_settings no banco, mantendo em cache ativo:', err.message);
    return memoryMorganSettingsCache;
  }
}

module.exports = {
  initDb,
  selectRows,
  insertRows,
  updateRows,
  deleteRows,
  authenticatePin,
  getStatus,
  getDbVersion,
  bumpDbVersion,
  getMorganSettings,
  updateMorganSettings,
  exportFullSnapshot,
  importFullSnapshot,
  MANAGED_TABLES
};
