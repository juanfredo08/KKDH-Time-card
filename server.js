const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// All times shown to users are in Sydney time (AEST/AEDT, handles DST automatically)
const SYDNEY_TZ = 'Australia/Sydney';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Storage:
// - If DATABASE_URL is set (Neon/Supabase/Render Postgres): PostgreSQL (permanent).
// - Otherwise: JSON file store so the app runs anywhere with no native deps.
//   (On Render free tier this resets on redeploy/restart — set DATABASE_URL for permanent data.)
const usePostgres = !!process.env.DATABASE_URL;
let pool = null;

const DATA_FILE = path.join(__dirname, 'data.json');
let employeesCache = [];
let logsCache = [];
let nextId = 1;
let nextLogId = 1;

// --- Sydney-time formatters (server-side, so everyone sees the same times) ---
const dateTimeFmt = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY_TZ,
  day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const timeOnlyFmt = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY_TZ,
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const tzNameFmt = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY_TZ, timeZoneName: 'short',
});

function fmtDateTime(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d)) return null;
  return dateTimeFmt.format(d);
}
function fmtTime(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d)) return null;
  return timeOnlyFmt.format(d);
}
function sydneyTzName() {
  const parts = tzNameFmt.formatToParts(new Date());
  const part = parts.find((p) => p.type === 'timeZoneName');
  return part ? part.value : 'AEST';
}

function normalizeRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    name: row.name,
    is_clocked_in: row.is_clocked_in === 1 || row.is_clocked_in === true,
    clock_in_time: fmtDateTime(row.clock_in_time),
    clock_out_time: fmtDateTime(row.clock_out_time),
    last_activity: fmtTime(row.last_activity),
    created_at: fmtDateTime(row.created_at),
  };
}

function normalizeLog(row) {
  if (!row) return row;
  return {
    id: row.id,
    employee_id: row.employee_id,
    employee_name: row.employee_name || null,
    action: row.action, // 'IN' | 'OUT'
    time: fmtDateTime(row.time || row.created_at),
    created_at: fmtDateTime(row.created_at || row.time),
  };
}

function loadJsonStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      employeesCache = Array.isArray(raw.employees) ? raw.employees : [];
      logsCache = Array.isArray(raw.logs) ? raw.logs : [];
      nextId = raw.nextId || (employeesCache.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1);
      nextLogId = raw.nextLogId || (logsCache.reduce((m, l) => Math.max(m, l.id || 0), 0) + 1);
    }
  } catch (e) {
    console.error('Failed to load data.json:', e);
    employeesCache = [];
    logsCache = [];
    nextId = 1;
    nextLogId = 1;
  }
}

function saveJsonStore() {
  try {
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify({ employees: employeesCache, logs: logsCache, nextId, nextLogId }, null, 2)
    );
  } catch (e) {
    console.error('Failed to save data.json:', e);
  }
}

async function initializeDb() {
  if (usePostgres) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS employees (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        is_clocked_in BOOLEAN DEFAULT FALSE,
        clock_in_time TIMESTAMPTZ,
        clock_out_time TIMESTAMPTZ,
        last_activity TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS time_logs (
        id SERIAL PRIMARY KEY,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        employee_name VARCHAR(255) NOT NULL,
        action VARCHAR(10) NOT NULL CHECK (action IN ('IN','OUT')),
        time TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Database: PostgreSQL (cloud)');
  } else {
    loadJsonStore();
    console.log('Database: JSON file (local/fallback)');
  }
}

// --- Storage-agnostic operations ---
async function getAllEmployees() {
  if (usePostgres) {
    const result = await pool.query('SELECT * FROM employees ORDER BY name');
    return result.rows.map(normalizeRow);
  }
  return [...employeesCache].sort((a, b) => a.name.localeCompare(b.name)).map(normalizeRow);
}

async function getEmployeeById(id) {
  if (usePostgres) {
    const result = await pool.query('SELECT * FROM employees WHERE id = $1', [id]);
    return result.rows[0] ? normalizeRow(result.rows[0]) : null;
  }
  const found = employeesCache.find((e) => e.id === id);
  return found ? normalizeRow(found) : null;
}

async function getAllLogs(limit = 200) {
  if (usePostgres) {
    const result = await pool.query(
      'SELECT * FROM time_logs ORDER BY time DESC, id DESC LIMIT $1',
      [limit]
    );
    return result.rows.map(normalizeLog);
  }
  return [...logsCache]
    .sort((a, b) => new Date(b.time) - new Date(a.time))
    .slice(0, limit)
    .map((l) => {
      const emp = employeesCache.find((e) => e.id === l.employee_id);
      return normalizeLog({ ...l, employee_name: l.employee_name || (emp ? emp.name : 'Unknown') });
    });
}

async function addLog(employee, action, when) {
  if (usePostgres) {
    await pool.query(
      'INSERT INTO time_logs (employee_id, employee_name, action, time) VALUES ($1, $2, $3, $4)',
      [employee.id, employee.name, action, when]
    );
    return;
  }
  logsCache.push({
    id: nextLogId++,
    employee_id: employee.id,
    employee_name: employee.name,
    action,
    time: when,
    created_at: when,
  });
  saveJsonStore();
}

// Health check (includes Sydney timezone info)
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timezone: SYDNEY_TZ, tzName: sydneyTzName() });
});

// Get all employees
app.get('/api/employees', async (req, res) => {
  try {
    res.json(await getAllEmployees());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch employees' });
  }
});

// Public presence view: everyone can see who is present/absent
app.get('/api/employees/status', async (req, res) => {
  try {
    res.json(await getAllEmployees());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch employee status' });
  }
});

// Time log: every time-in / time-out, newest first, Sydney time
app.get('/api/logs', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
    const logs = await getAllLogs(limit);
    res.json({ timezone: SYDNEY_TZ, tzName: sydneyTzName(), logs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch time log' });
  }
});

// Add employee
app.post('/api/employees', async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Employee name is required' });
    }
    const clean = name.trim();

    if (usePostgres) {
      const existing = await pool.query('SELECT id FROM employees WHERE LOWER(name) = LOWER($1)', [clean]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Employee already exists' });
      }
      const result = await pool.query(
        'INSERT INTO employees (name, is_clocked_in, clock_in_time, clock_out_time, last_activity) VALUES ($1, FALSE, NULL, NULL, CURRENT_TIMESTAMP) RETURNING *',
        [clean]
      );
      return res.status(201).json(normalizeRow(result.rows[0]));
    }

    if (employeesCache.some((e) => e.name.toLowerCase() === clean.toLowerCase())) {
      return res.status(409).json({ error: 'Employee already exists' });
    }
    const employee = {
      id: nextId++,
      name: clean,
      is_clocked_in: false,
      clock_in_time: null,
      clock_out_time: null,
      last_activity: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    employeesCache.push(employee);
    saveJsonStore();
    return res.status(201).json(normalizeRow(employee));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add employee' });
  }
});

// Clock in (TIME IN)
app.post('/api/employees/:id/clock-in', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const employee = await getEmployeeById(id);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    if (employee.is_clocked_in) return res.status(409).json({ error: 'Employee is already clocked in' });

    const nowIso = new Date().toISOString();

    if (usePostgres) {
      const result = await pool.query(
        'UPDATE employees SET is_clocked_in = TRUE, clock_in_time = $2, last_activity = $2 WHERE id = $1 RETURNING *',
        [id, nowIso]
      );
      await addLog(normalizeRow(result.rows[0]), 'IN', nowIso);
      return res.json(normalizeRow(result.rows[0]));
    }

    const target = employeesCache.find((e) => e.id === id);
    target.is_clocked_in = true;
    target.clock_in_time = nowIso;
    target.last_activity = nowIso;
    await addLog(target, 'IN', nowIso);
    saveJsonStore();
    return res.json(normalizeRow(target));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clock in' });
  }
});

// Clock out (TIME OUT)
app.post('/api/employees/:id/clock-out', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const employee = await getEmployeeById(id);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    if (!employee.is_clocked_in) return res.status(409).json({ error: 'Employee is not clocked in' });

    const nowIso = new Date().toISOString();

    if (usePostgres) {
      const result = await pool.query(
        'UPDATE employees SET is_clocked_in = FALSE, clock_out_time = $2, last_activity = $2 WHERE id = $1 RETURNING *',
        [id, nowIso]
      );
      await addLog(normalizeRow(result.rows[0]), 'OUT', nowIso);
      return res.json(normalizeRow(result.rows[0]));
    }

    const target = employeesCache.find((e) => e.id === id);
    target.is_clocked_in = false;
    target.clock_out_time = nowIso;
    target.last_activity = nowIso;
    await addLog(target, 'OUT', nowIso);
    saveJsonStore();
    return res.json(normalizeRow(target));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clock out' });
  }
});

// Delete employee (also removes their log history in Postgres via CASCADE;
// in JSON mode we prune their logs too)
app.delete('/api/employees/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);

    if (usePostgres) {
      const result = await pool.query('DELETE FROM employees WHERE id = $1', [id]);
      if (result.rowCount === 0) return res.status(404).json({ error: 'Employee not found' });
      return res.json({ success: true });
    }

    const idx = employeesCache.findIndex((e) => e.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Employee not found' });
    employeesCache.splice(idx, 1);
    logsCache = logsCache.filter((l) => l.employee_id !== id);
    saveJsonStore();
    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete employee' });
  }
});

initializeDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Timecard server running on http://localhost:${PORT} (${SYDNEY_TZ})`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    app.listen(PORT, () => {
      console.log(`Timecard server running (degraded) on http://localhost:${PORT}`);
    });
  });