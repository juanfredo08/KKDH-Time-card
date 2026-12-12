const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Storage:
// - If DATABASE_URL is set (e.g. Neon/Supabase/Render Postgres): use PostgreSQL (permanent).
// - Otherwise: fall back to a small JSON file store so the app runs anywhere
//   with no native dependencies to build. (On Render free tier this resets
//   on redeploy/restart — set DATABASE_URL for permanent data.)
const usePostgres = !!process.env.DATABASE_URL;
let pool = null;

const DATA_FILE = path.join(__dirname, 'data.json');
let employeesCache = [];
let nextId = 1;

function normalizeRow(row) {
  if (!row) return row;
  return {
    id: row.id,
    name: row.name,
    is_clocked_in: row.is_clocked_in === 1 || row.is_clocked_in === true,
    clock_in_time: row.clock_in_time || null,
    clock_out_time: row.clock_out_time || null,
    last_activity: row.last_activity ? new Date(row.last_activity).toLocaleTimeString() : null,
    created_at: row.created_at || null,
  };
}

function loadJsonStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      employeesCache = Array.isArray(raw.employees) ? raw.employees : [];
      nextId = raw.nextId || (employeesCache.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1);
    }
  } catch (e) {
    console.error('Failed to load data.json:', e);
    employeesCache = [];
    nextId = 1;
  }
}

function saveJsonStore() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ employees: employeesCache, nextId }, null, 2));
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
        clock_in_time TIMESTAMP,
        clock_out_time TIMESTAMP,
        last_activity TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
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

// Clock in
app.post('/api/employees/:id/clock-in', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const employee = await getEmployeeById(id);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    if (employee.is_clocked_in) return res.status(409).json({ error: 'Employee is already clocked in' });

    if (usePostgres) {
      const result = await pool.query(
        'UPDATE employees SET is_clocked_in = TRUE, clock_in_time = CURRENT_TIMESTAMP, last_activity = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
        [id]
      );
      return res.json(normalizeRow(result.rows[0]));
    }

    const target = employeesCache.find((e) => e.id === id);
    target.is_clocked_in = true;
    target.clock_in_time = new Date().toISOString();
    target.last_activity = new Date().toISOString();
    saveJsonStore();
    return res.json(normalizeRow(target));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clock in' });
  }
});

// Clock out
app.post('/api/employees/:id/clock-out', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const employee = await getEmployeeById(id);
    if (!employee) return res.status(404).json({ error: 'Employee not found' });
    if (!employee.is_clocked_in) return res.status(409).json({ error: 'Employee is not clocked in' });

    if (usePostgres) {
      const result = await pool.query(
        'UPDATE employees SET is_clocked_in = FALSE, clock_out_time = CURRENT_TIMESTAMP, last_activity = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
        [id]
      );
      return res.json(normalizeRow(result.rows[0]));
    }

    const target = employeesCache.find((e) => e.id === id);
    target.is_clocked_in = false;
    target.clock_out_time = new Date().toISOString();
    target.last_activity = new Date().toISOString();
    saveJsonStore();
    return res.json(normalizeRow(target));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clock out' });
  }
});

// Delete employee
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
      console.log(`Timecard server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    app.listen(PORT, () => {
      console.log(`Timecard server running (degraded) on http://localhost:${PORT}`);
    });
  });