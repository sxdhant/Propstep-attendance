-- Salary = monthly basic x paid days / days in the month. Week offs and holidays are paid days.
UPDATE settings
SET value = jsonb_set(value, '{salary,divisorPolicy}', '"calendar_days"'::jsonb)
WHERE key = 'app';
