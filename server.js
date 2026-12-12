// Get all employees with clock status
app.get('/api/employees/status', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM employees ORDER BY name');
    const employees = result.rows.map(formatEmployee);

    // Add current clock status to each employee
    const statusList = employees.map(emp => ({
      ...emp,
      is_clocked_in: emp.is_clocked_in,
      clocked_in_status: emp.is_clocked_in ? 'Present' : 'Absent'
    }));

    res.json(employees);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch employee status' });
  }
});