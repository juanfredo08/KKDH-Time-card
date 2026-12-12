/**
 * Employee Timecard - All times displayed in Sydney time (Australia/Sydney).
 * Backend returns pre-formatted Sydney-time strings; we never use the
 * browser's local timezone for display.
 */

// DOM Elements
const employeeNameInput = document.getElementById('employeeName');
const employeeList = document.getElementById('employeeList');
const addEmployeeBtn = document.querySelector('.btn-add');
const employeeSelect = document.getElementById('employeeSelect');
const clockInBtn = document.querySelector('.btn-login');
const clockOutBtn = document.querySelector('.btn-logout');
const timecardDetails = document.getElementById('timecardDetails');
const lastActivityDisplay = document.getElementById('lastActivity');
const timeLogList = document.getElementById('timeLogList');
const sydneyClockEl = document.getElementById('sydneyClock');

// API endpoint
const API_URL = '/api';

// State
let employees = [];
let currentEmployee = null;
let timeLogs = [];

const SYDNEY_TZ = 'Australia/Sydney';

// --- Sydney clock in the header (updates every second) ---
const clockFmt = new Intl.DateTimeFormat('en-AU', {
  timeZone: SYDNEY_TZ,
  weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  timeZoneName: 'short',
});
function tickSydneyClock() {
  if (sydneyClockEl) {
    sydneyClockEl.textContent = 'Sydney time: ' + clockFmt.format(new Date());
  }
}
tickSydneyClock();
setInterval(tickSydneyClock, 1000);

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Three states (Sydney date):
//  present = clocked in now | worked = logged in today, clocked out | absent = no login today
// Backend sends status/status_label/worked_today; fall back to is_clocked_in/worked_today for older payloads.
function statusOf(emp) {
  if (emp.status) return emp.status;
  if (emp.is_clocked_in) return 'present';
  if (emp.worked_today) return 'worked';
  return 'absent';
}

function statusLabel(emp) {
  if (emp.status_label) return emp.status_label;
  var s = statusOf(emp);
  if (s === 'present') return 'Present';
  if (s === 'worked') return 'Logged in today';
  return 'Absent';
}

function statusIcon(emp) {
  var s = statusOf(emp);
  if (s === 'present') return '●';
  if (s === 'worked') return '◐';
  return '○';
}

function statusEmoji(emp) {
  var s = statusOf(emp);
  if (s === 'present') return '🟢';
  if (s === 'worked') return '🟡';
  return '🔴';
}

function statusColor(emp) {
  var s = statusOf(emp);
  if (s === 'present') return 'var(--success)';
  if (s === 'worked') return 'var(--warning)';
  return 'var(--danger)';
}

// Fetch employees + time log from backend
async function fetchEmployees() {
  try {
    const res = await fetch(`${API_URL}/employees/status`);
    if (!res.ok) throw new Error('Failed to fetch employees');
    employees = await res.json();
    renderEmployeeList();

    if (currentEmployee) {
      const updated = employees.find((e) => e.id === currentEmployee.id);
      currentEmployee = updated || null;
      renderTimecard();
    }
  } catch (err) {
    console.error(err);
    employeeList.innerHTML = `<p style="color: #e74c3c;">Connection error. Is the server running? Retrying...</p>`;
  }
}

async function fetchLogs() {
  try {
    const res = await fetch(`${API_URL}/logs?limit=200`);
    if (!res.ok) throw new Error('Failed to fetch time log');
    const data = await res.json();
    timeLogs = data.logs || [];
    renderTimeLog();
  } catch (err) {
    console.error(err);
    if (timeLogList) {
      timeLogList.innerHTML = `<p class="log-empty" style="color:#e74c3c;">Could not load time log.</p>`;
    }
  }
}

async function refreshAll() {
  await fetchEmployees();
  await fetchLogs();
}

// Render functions
function renderEmployeeList() {
  if (employees.length === 0) {
    employeeList.innerHTML = `
      <p>No employees added yet. Click "Add Employee" to get started.</p>
    `;
    employeeSelect.innerHTML = '<option value="">Select an employee</option>';
    employeeSelect.disabled = true;
    clockInBtn.disabled = true;
    clockOutBtn.disabled = true;
    timecardDetails.classList.add('hidden');
    return;
  }

  const employeeItems = employees.map((emp) => `
    <div class="employee-item" data-id="${emp.id}">
      <div class="employee-info">
        <span class="employee-name">${escapeHtml(emp.name)}</span>
        <span class="employee-status" title="${escapeHtml(statusLabel(emp))}" style="color: ${statusColor(emp)}">
          ${statusIcon(emp)} ${escapeHtml(statusLabel(emp))}
        </span>
      </div>
      <div>
        <button class="btn-select" onclick="deleteEmployee(${emp.id})" style="background: var(--danger); padding: 4px 8px; font-size: 0.8rem;">Delete</button>
      </div>
    </div>
  `).join('');

  employeeList.innerHTML = employeeItems;

  const selectOptions = employees.map((emp) => `
    <option value="${emp.id}" ${currentEmployee && currentEmployee.id === emp.id ? 'selected' : ''}>${escapeHtml(emp.name)} (${escapeHtml(statusLabel(emp))})</option>
  `).join('');

  employeeSelect.innerHTML = `<option value="">Select an employee</option>${selectOptions}`;
  employeeSelect.disabled = false;
  clockInBtn.disabled = false;
  clockOutBtn.disabled = false;
}

function renderTimeLog() {
  if (!timeLogList) return;
  if (!timeLogs || timeLogs.length === 0) {
    timeLogList.innerHTML = `<p class="log-empty">No time entries yet. Clock ins and outs will appear here.</p>`;
    return;
  }

  const rows = timeLogs.map((log) => {
    const isIn = log.action === 'IN';
    const badge = isIn
      ? '<span class="log-badge in">TIME IN</span>'
      : '<span class="log-badge out">TIME OUT</span>';
    return `
      <div class="log-row">
        <span class="log-name">${escapeHtml(log.employee_name || 'Unknown')}</span>
        ${badge}
        <span class="log-time">${escapeHtml(log.time)}</span>
      </div>`;
  }).join('');

  timeLogList.innerHTML = rows;
}

// Render timecard details (backend times already in Sydney time)
function renderTimecard() {
  if (!currentEmployee) {
    timecardDetails.classList.add('hidden');
    return;
  }

  const lastActivity = currentEmployee.last_activity || 'Never';
  if (lastActivityDisplay) lastActivityDisplay.textContent = lastActivity;

  const nowStr = new Intl.DateTimeFormat('en-AU', {
    timeZone: SYDNEY_TZ,
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date());

  timecardDetails.innerHTML = `
    <div class="timecard-details ${currentEmployee.is_clocked_in ? 'active' : ''}">
      <p class="timecard-label">Employee: <span>${escapeHtml(currentEmployee.name)}</span></p>
      <p class="timecard-label" style="color: ${statusColor(currentEmployee)}">
        Status: <span>${statusEmoji(currentEmployee)} ${escapeHtml(statusLabel(currentEmployee))}</span>
      </p>

      ${currentEmployee.is_clocked_in ? `
        <div class="timecard-row">
          <span>Time In:</span>
          <span>${escapeHtml(currentEmployee.clock_in_time || '—')}</span>
        </div>
      ` : ''}

      ${!currentEmployee.is_clocked_in ? `
        <div class="timecard-row">
          <span>Last Time Out:</span>
          <span>${escapeHtml(currentEmployee.clock_out_time || '—')}</span>
        </div>
      ` : ''}

      <div class="timecard-row">
        <span>Last Activity (Sydney):</span>
        <span>${nowStr}</span>
      </div>
    </div>
  `;

  timecardDetails.classList.remove('hidden');
}

// Add employee
async function addEmployee() {
  const name = employeeNameInput.value.trim();
  if (!name) {
    alert('Please enter an employee name');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/employees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to add employee');
      return;
    }

    employeeNameInput.value = '';
    await refreshAll();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Clock in (TIME IN)
async function clockIn() {
  const empId = employeeSelect.value;
  if (!empId) {
    alert('Please select an employee');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/employees/${empId}/clock-in`, { method: 'POST' });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to clock in');
      return;
    }

    const updated = await res.json();
    currentEmployee = updated;
    await refreshAll();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Clock out (TIME OUT)
async function clockOut() {
  const empId = employeeSelect.value;
  if (!empId) {
    alert('Please select an employee');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/employees/${empId}/clock-out`, { method: 'POST' });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to clock out');
      return;
    }

    const updated = await res.json();
    currentEmployee = updated;
    await refreshAll();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Delete employee
async function deleteEmployee(id) {
  if (!confirm('Are you sure you want to delete this employee? This also removes their time log entries.')) return;

  try {
    const res = await fetch(`${API_URL}/employees/${id}`, { method: 'DELETE' });

    if (!res.ok) {
      alert('Failed to delete employee');
      return;
    }

    if (currentEmployee && currentEmployee.id === id) {
      currentEmployee = null;
    }

    await refreshAll();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Event Listeners
if (addEmployeeBtn) addEmployeeBtn.addEventListener('click', addEmployee);

if (employeeSelect) {
  employeeSelect.addEventListener('change', (e) => {
    const empId = parseInt(e.target.value);
    if (empId) {
      currentEmployee = employees.find((emp) => emp.id === empId) || null;
    } else {
      currentEmployee = null;
    }
    renderTimecard();
  });
}

// Allow Enter key in the name field
if (employeeNameInput) {
  employeeNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addEmployee();
  });
}

// Initial load
refreshAll();

// Periodic refresh to keep status + log updated
setInterval(refreshAll, 5000);