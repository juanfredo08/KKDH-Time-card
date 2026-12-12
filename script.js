/**
 * Employee Timecard Application - Backend Connected Edition
 * Tracks employee logins and logouts using Express.js + SQLite backend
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

// API endpoint
const API_URL = '/api';

// State
let employees = [];
let currentEmployee = null;

// Fetch employees from backend with status
async function fetchEmployees() {
  try {
    const res = await fetch(`${API_URL}/employees/status`);
    if (!res.ok) throw new Error('Failed to fetch employees');
    employees = await res.json();
    renderEmployeeList();

    // If currentEmployee is selected, update it
    if (currentEmployee) {
      const updated = employees.find(e => e.id === currentEmployee.id);
      if (updated) currentEmployee = updated;
      else currentEmployee = null;
      renderTimecard();
    }
  } catch (err) {
    console.error(err);
    employeeList.innerHTML = `<p style="color: #e74c3c;">Connection error. Is the server running? Retrying...</p>`;
  }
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

  const employeeItems = employees.map(emp => `
    <div class="employee-item" data-id="${emp.id}">
      <div class="employee-info">
        <span class="employee-name">${emp.name}</span>
        <span class="employee-status" title="${emp.is_clocked_in ? 'Present' : 'Absent'}">
          ${emp.is_clocked_in ? '● Present' : '○ Absent'}
        </span>
      </div>
      <div>
        <button class="btn-select" onclick="deleteEmployee(${emp.id})" style="background: var(--danger); padding: 4px 8px; font-size: 0.8rem;">Delete</button>
      </div>
    </div>
  `).join('');

  employeeList.innerHTML = employeeItems;

  const selectOptions = employees.map(emp => `
    <option value="${emp.id}" ${currentEmployee?.id === emp.id ? 'selected' : ''}>${emp.name} (${emp.is_clocked_in ? 'Present' : 'Absent'})</option>
  `).join('');

  employeeSelect.innerHTML = `<option value="">Select an employee</option>${selectOptions}`;
  employeeSelect.disabled = false;
  clockInBtn.disabled = false;
  clockOutBtn.disabled = false;
}

// Render timecard details
function renderTimecard() {
  if (!currentEmployee) {
    timecardDetails.classList.add('hidden');
    return;
  }

  const lastActivity = currentEmployee.last_activity || 'Never';
  lastActivityDisplay.textContent = lastActivity;

  const now = new Date();
  const timeStr = now.toLocaleTimeString() + ' ' + now.toLocaleDateString();

  timecardDetails.innerHTML = `
    <div class="timecard-details ${currentEmployee.is_clocked_in ? 'active' : ''}">
      <p class="timecard-label">Employee: <span>${currentEmployee.name}</span></p>
      <p class="timecard-label" style="color: ${currentEmployee.is_clocked_in ? 'var(--success)' : 'var(--danger)'}">
        Status: <span>${currentEmployee.is_clocked_in ? '🟢 Present' : '🔴 Absent'}</span>
      </p>

      ${currentEmployee.is_clocked_in ? `
        <div class="timecard-row">
          <span>Clocked In:</span>
          <span>${currentEmployee.clock_in_time ? new Date(currentEmployee.clock_in_time).toLocaleString() : '—'}</span>
        </div>
        <div class="timecard-row">
          <span>Duration:</span>
          <span id="duration">Calculating...</span>
        </div>
      ` : ''}

      ${!currentEmployee.is_clocked_in ? `
        <div class="timecard-row">
          <span>Last Clocked Out:</span>
          <span>${currentEmployee.clock_out_time ? new Date(currentEmployee.clock_out_time).toLocaleString() : '—'}</span>
        </div>
      ` : ''}

      <div class="timecard-row">
        <span>Last Activity:</span>
        <span>${timeStr}</span>
      </div>
    </div>
  `;

  timecardDetails.classList.remove('hidden');

  // Calculate duration if clocked in
  if (currentEmployee.is_clocked_in && currentEmployee.clock_in_time) {
    const inTime = new Date(currentEmployee.clock_in_time);
    const now = new Date();
    const diffMs = now - inTime;
    const hours = Math.floor(diffMs / 3600000);
    const minutes = Math.floor((diffMs % 3600000) / 60000);
    document.getElementById('duration').textContent = `${hours}h ${minutes}m`;
  }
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
      body: JSON.stringify({ name })
    });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to add employee');
      return;
    }

    employeeNameInput.value = '';
    await fetchEmployees();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Clock in
async function clockIn() {
  const empId = employeeSelect.value;
  if (!empId) {
    alert('Please select an employee');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/employees/${empId}/clock-in`, {
      method: 'POST'
    });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to clock in');
      return;
    }

    const updated = await res.json();
    currentEmployee = updated;
    await fetchEmployees();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Clock out
async function clockOut() {
  const empId = employeeSelect.value;
  if (!empId) {
    alert('Please select an employee');
    return;
  }

  try {
    const res = await fetch(`${API_URL}/employees/${empId}/clock-out`, {
      method: 'POST'
    });

    if (!res.ok) {
      const errData = await res.json();
      alert(errData.error || 'Failed to clock out');
      return;
    }

    const updated = await res.json();
    currentEmployee = updated;
    await fetchEmployees();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Delete employee
async function deleteEmployee(id) {
  if (!confirm('Are you sure you want to delete this employee?')) return;

  try {
    const res = await fetch(`${API_URL}/employees/${id}`, {
      method: 'DELETE'
    });

    if (!res.ok) {
      alert('Failed to delete employee');
      return;
    }

    if (currentEmployee && currentEmployee.id === id) {
      currentEmployee = null;
    }

    await fetchEmployees();
    renderTimecard();
  } catch (err) {
    console.error(err);
    alert('Error connecting to server');
  }
}

// Event Listeners
addEmployeeBtn.addEventListener('click', addEmployee);

employeeSelect.addEventListener('change', (e) => {
  const empId = parseInt(e.target.value);
  if (empId) {
    currentEmployee = employees.find(emp => emp.id === empId);
    renderTimecard();
  } else {
    currentEmployee = null;
    renderTimecard();
  }
});

// Initial load
fetchEmployees();

// Periodic refresh to keep status updated
setInterval(fetchEmployees, 5000);