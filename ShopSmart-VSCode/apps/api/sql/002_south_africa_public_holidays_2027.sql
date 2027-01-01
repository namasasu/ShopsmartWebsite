BEGIN;

INSERT INTO crm.public_holidays(holiday, name) VALUES
  ('2027-01-01', 'New Year''s Day'),
  ('2027-03-21', 'Human Rights Day'),
  ('2027-03-26', 'Good Friday'),
  ('2027-04-27', 'Freedom Day'),
  ('2027-05-01', 'Workers'' Day'),
  ('2027-06-16', 'Youth Day'),
  ('2027-08-09', 'National Women''s Day'),
  ('2027-09-24', 'Heritage Day'),
  ('2027-12-16', 'Day of Reconciliation'),
  ('2027-12-25', 'Christmas Day'),
  ('2027-12-27', 'Day of Goodwill')
ON CONFLICT (holiday) DO UPDATE SET name=EXCLUDED.name;

COMMIT;
