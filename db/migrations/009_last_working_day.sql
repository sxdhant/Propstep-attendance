-- Admin-only: the employee's last working day (set when they are leaving). Never sent to employees.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS last_working_day date;
