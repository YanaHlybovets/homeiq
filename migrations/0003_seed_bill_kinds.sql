-- Starting catalog of bill kinds. More can be added in Admin.
INSERT INTO bill_kinds (code, name_uk, name_en, default_calc_method, default_unit, sort_order) VALUES
  ('cold_water',    'Холодна вода',    'Cold water',    'meter_single',    'm3',  10),
  ('hot_water',     'Гаряча вода',     'Hot water',     'meter_single',    'm3',  20),
  ('electricity',   'Електроенергія',  'Electricity',   'meter_day_night', 'kwh', 30),
  ('heating',       'Опалення',        'Heating',       'manual_amount',   NULL,  40),
  ('waste_removal', 'Вивіз сміття',    'Waste removal', 'manual_amount',   NULL,  50),
  ('osbb',          'ОСББ',            'HOA (ОСББ)',    'manual_amount',   NULL,  60),
  ('internet',      'Інтернет',        'Internet',      'manual_amount',   NULL,  70);
