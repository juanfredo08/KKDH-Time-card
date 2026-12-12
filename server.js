const express = require('express');
const cors = require('cors');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Database setup - SQLite for local dev, PostgreSQL for production if DATABASE_URL set
let db;
let usePostgres = !!process.env.DATABASE_URL;
let pool;

async function initializeDb() {
  if (usePostgres) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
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
  } else {
    db = await open({
      filename: './timecard.db',
      driver: sqlite3.Database
    });

    await db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        is_clocked_in INTEGER DEFAULT 0,
        clock_in_time TEXT,
        clock_out_time TEXT,
        last_activity TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }
}

initializeDb().catch(console.error);

// Helper: convert DB row to consistent format
function formatEmployee(row) {
  if (!row) return row;
  return {
    id: row.id,
    name: row.name,
    is_clocked_in: row.is_clocked_in === 1 || row.is_clocked_in === true,
    clock_in_time: row.clock_in_time || null,
    clock_out_time: row.clock_out_time || null,
    last_activity: row.last_activity || null,
    created_at: row.created_at || null
  };
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Get all employees
app.get('/api/employees', async (req, res) => {
  try {
    if (usePostgres) {
      const result = await pool.query('SELECT * FROM employees ORDER BY name');
      res.json(result.rows.map(formatEmployee));
    } else {
      const rows = await db.all('SELECT * FROM employees ORDER BY name');
      res.json(rows.map(formatEmployee));
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch employees' });
  }
});

// Get all employees with clock status (public, for everyone to see who is present/absent)
app.get('/api/employees/status', async (req, res) => {
  try {
    let rows;
    if (usePostgres) {
      const result = await pool.query('SELECT * FROM employees ORDER BY name');
      rows = result.rows;
    } else {
      rows = await db.all('SELECT * FROM employees ORDER BY name');
    }

    const employees = rows.map(formatEmployee);
    res.json(employees);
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

    if (usePostgres) {
      const existing = await pool.query('SELECT id FROM employees WHERE LOWER(name) = LOWER($1)', [name.trim()]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Employee already exists' });
      }
      const result = await pool.query(
        'INSERT INTO employees (name, is_clocked_in, clock_in_time, clock_out_time, last_activity) VALUES ($1, FALSE, NULL, NULL, CURRENT_TIMESTAMP) RETURNING *',
        [name.trim()]
      );
      res.status(201).json(formatEmployee(result.rows[0]));
    } else {
      const existing = await db.get('SELECT id FROM employees WHERE LOWER(name) = LOWER(?)', [name.trim()]);
      if (existing) {
        return res.status(409).json({ error: 'Employee already exists' });
      }
      const now = new Date().toLocaleTimeString();
      const result = await db.run(
        'INSERT INTO employees (name, is_clocked_in, clock_in_time, clock_out_time, last_activity) VALUES (?, 0, NULL, NULL, ?)',
        [name.trim(), now]
      );
      const employee = await db.get('SELECT * FROM employees WHERE id = ?', [result.lastID]);
      res.status(201).json(formatEmployee(employee));
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add employee' });
  }
});

// Clock in
app.post('/api/employees/:id/clock-in', async (req, res) => {
  try {
    const id = parseInt(req.params.id);

    if (usePostgres) {
      const result = await pool.query('SELECT * FROM employees WHERE id = $1', [id]);
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Employee not found' });
      }
      const employee = formatEmployee(result.rows[0]);
      if (employee.is_clocked_in) {
        return res.status(409).json({ error: 'Employee is already clocked in' });
      }
      const updated = await pool.query(
        'UPDATE employees SET is_clocked_in = TRUE, clock_in_time = CURRENT_TIMESTAMP, last_activity = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
        [id]
      );
      res.json(formatEmployee(updated.rows[0]));
    } else {
      const employee = await db.get('SELECT * FROM employees WHERE id = ?', [id]);
      if (!employee) {
        return res.status(404).json({ error: 'Employee not found' });
      }
      if (employee.is_clocked_in === 1) {
        return res.status(409).json({ error: 'Employee is already clocked in' });
      }
      const now = new Date().toISOString();
      const lastActivity = new Date().toLocaleTimeString();
      await db.run(
        'UPDATE employees SET is_clocked_in = 1, clock_in_time = ?, last_activity = ? WHERE id = ?',
        [now, lastActivity, id]
      );
      const updated = await db.get('SELECT * FROM employees WHERE id = ?', [id]);
      res.json(formatEmployee(updated));
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to clock in' });
  }
});

// Clock out
app.post('/api/employees/:id/clock-out', async (req, res) => {
  try {
    const id = parseInt(req.params.id);

    if (usePostgres) {
      const result = await pool.query('SELECT * FROM employees WHERE id = $1', [id]);
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Employee not found' });
      }
      const employee = formatEmployee(result.rows[0]);
      if (!employee.is_clocked_in) {
        return res.status(409).json({ error: 'Employee is not clocked in' });
      }
      const updated = await pool.query(
        'UPDATE employees SET is_clocked_in = FALSE, clock_out_time = CURRENT_TIMESTAMP, last_activity = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *',
        [id]
      );
      res.json(formatEmployee(updated.rows[0]));
    } else {
      const employee = await db.get('SELECT * FROM employees WHERE id = ?', [id]);
      if (!employee) {
        return res.status(404).json({ error: 'Employee not found' });
      }
      if (employee.is_clocked_in === 0) {
        return res.status(409).json({ error: 'Employee is not clocked in' });
      }
      const now = new Date().toISOString();
      const lastActivity = new Date().toLocaleTimeString();
      await db.run(
        'UPDATE employees SET is_clocked_in = 0, clock_out_time = ?, last_activity = ? WHERE id = ?',
        [now, lastActivity, id]
      );
      const updated = await db.get('SELECT * FROM employees WHERE id = ?', [id]);
      res.json(formatEmployee(updated));
    }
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
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Employee not found' });
      }
    } else {
      const result = await db.run('DELETE FROM employees WHERE id = ?', [id]);
      if (result.changes === 0) {
        return res.status(404).json({ error: 'Employee not found' });
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete employee' });
  }
});

app.listen(PORT, () => {
  console.log(`Timecard server running on http://localhost:${PORT}`);
  console.log(`Database: ${usePostgres ? 'PostgreSQL (cloud)' : 'SQLite (local)'}`);
});