# Employee Timecard

A web application to track employee logins and logouts like a timecard.

## Features

- Add employees with names
- Clock in/out per employee
- Timestamp tracking for all activities
- Data persistence with SQLite backend
- Employee selection dropdown
- Duration calculation when clocked in
- Delete employees

## Technology Stack

- **Frontend**: Vanilla HTML/CSS/JavaScript
- **Backend**: Express.js + SQLite3
- **Database**: SQLite (`timecard.db`)
- **Styling**: Custom CSS with dark theme

## Getting Started

### Prerequisites

- Node.js installed (v18+ recommended)

### Installation

```bash
# Navigate to project directory
cd C:\Users\MY-PC\My Claude Folder\employee-timecard

# Install dependencies
npm install

# Start the server
npm start
# or: node server.js
```

The server will start on `http://localhost:3001` (or port 3000 if available).

### Opening the App

Open `index.html` in your default browser, or use the Claude dev server preview.

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Server health check |
| `GET` | `/api/employees` | Fetch all employees |
| `POST` | `/api/employees` | Add new employee |
| `POST` | `/api/employees/:id/clock-in` | Clock in employee |
| `POST` | `/api/employees/:id/clock-out` | Clock out employee |
| `DELETE` | `/api/employees/:id` | Delete employee |

## Usage

1. Enter an employee name and click "Add Employee"
2. Select the employee from the dropdown
3. Click "🔐 Clock In" to start tracking
4. Click "🔓 Clock Out" to end the session
5. All data is persisted in the SQLite database

## Project Structure

```
employee-timecard/
├── .claude/
│   └── launch.json       # Dev server configuration
├── index.html            # Frontend UI
├── styles.css            # Styling
├── script.js             # Frontend logic
├── server.js             # Backend Express.js server
├── package.json          # npm dependencies
├── timecard.db           # SQLite database (auto-created)
└── README.md             # This file
```

## Development

- Backend runs on port 3001 (configured in `.claude/launch.json`)
- Frontend auto-refreshes via API calls every 5 seconds
- SQLite database located at `./timecard.db`