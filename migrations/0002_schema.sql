-- Phase 1: the data model (docs/plan.md, section 4).
-- Money and quantities are integers:
--   amount_kop   kopecks                     165.00 UAH  -> 16500
--   price_e4     1/10,000 UAH per unit       4.32 UAH/kWh -> 43200
--   value_milli  thousandths of a unit       123.456 m3  -> 123456

-- Global catalog of bill kinds (cold water, electricity, ...), managed in Admin.
CREATE TABLE bill_kinds (
  id                   INTEGER PRIMARY KEY,
  code                 TEXT NOT NULL UNIQUE,
  name_uk              TEXT NOT NULL,
  name_en              TEXT NOT NULL,
  default_calc_method  TEXT NOT NULL CHECK (default_calc_method IN ('meter_single','meter_day_night','manual_amount')),
  default_unit         TEXT CHECK (default_unit IN ('m3','kwh')),
  icon                 TEXT,
  sort_order           INTEGER NOT NULL DEFAULT 0,
  archived             INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
);

CREATE TABLE flats (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  address     TEXT,
  notes       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A bill kind enabled for one flat, with that flat's own name and calculation method.
CREATE TABLE flat_services (
  id            INTEGER PRIMARY KEY,
  flat_id       INTEGER NOT NULL REFERENCES flats(id),
  bill_kind_id  INTEGER NOT NULL REFERENCES bill_kinds(id),
  custom_name   TEXT,                          -- NULL: use the bill kind's name in the current locale
  calc_method   TEXT NOT NULL CHECK (calc_method IN ('meter_single','meter_day_night','manual_amount')),
  unit          TEXT CHECK (unit IN ('m3','kwh')),
  is_visible    INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0,1)),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  notes         TEXT,                          -- provider, account number, free text
  UNIQUE (flat_id, bill_kind_id, custom_name)
);
CREATE INDEX idx_flat_services_flat ON flat_services(flat_id);

-- A physical meter. One service can have several (kitchen + bathroom cold water);
-- they share the service's tariff and their charges are added into one entry.
CREATE TABLE meters (
  id                    INTEGER PRIMARY KEY,
  flat_service_id       INTEGER NOT NULL REFERENCES flat_services(id),
  label                 TEXT NOT NULL,         -- 'Кухня', 'Ванна', 'Основний'
  serial_number         TEXT,
  installed_on          TEXT NOT NULL CHECK (installed_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  initial_single_milli  INTEGER CHECK (initial_single_milli >= 0),
  initial_day_milli     INTEGER CHECK (initial_day_milli >= 0),
  initial_night_milli   INTEGER CHECK (initial_night_milli >= 0),
  is_active             INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  replaced_by_meter_id  INTEGER REFERENCES meters(id)
);
CREATE INDEX idx_meters_service ON meters(flat_service_id);

-- Price per unit for a service and zone, from a date. New prices add rows; old rows stay.
CREATE TABLE tariffs (
  id               INTEGER PRIMARY KEY,
  flat_service_id  INTEGER NOT NULL REFERENCES flat_services(id),
  zone             TEXT NOT NULL CHECK (zone IN ('single','day','night')),
  price_e4         INTEGER NOT NULL CHECK (price_e4 >= 0),
  effective_from   TEXT NOT NULL CHECK (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  UNIQUE (flat_service_id, zone, effective_from)
);

-- One bill record for a service on a check date. Statistics group by `period` (YYYY-MM).
CREATE TABLE entries (
  id               INTEGER PRIMARY KEY,
  flat_service_id  INTEGER NOT NULL REFERENCES flat_services(id),
  checked_on       TEXT NOT NULL CHECK (checked_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  period           TEXT GENERATED ALWAYS AS (strftime('%Y-%m', checked_on)) STORED,
  amount_kop       INTEGER NOT NULL,
  is_paid          INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0,1)),
  paid_on          TEXT,
  comment          TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by       INTEGER REFERENCES users(id),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at       TEXT                        -- soft delete
);
CREATE INDEX idx_entries_service_date ON entries(flat_service_id, checked_on);
CREATE INDEX idx_entries_period ON entries(period);

-- A meter value inside an entry (one per meter x zone), with the previous value
-- and price it was calculated from, so later tariff changes never alter saved bills.
CREATE TABLE readings (
  id                 INTEGER PRIMARY KEY,
  entry_id           INTEGER NOT NULL REFERENCES entries(id),
  meter_id           INTEGER NOT NULL REFERENCES meters(id),
  zone               TEXT NOT NULL CHECK (zone IN ('single','day','night')),
  value_milli        INTEGER NOT NULL CHECK (value_milli >= 0),
  prev_value_milli   INTEGER NOT NULL CHECK (prev_value_milli >= 0),
  price_e4           INTEGER NOT NULL CHECK (price_e4 >= 0),
  consumption_milli  INTEGER NOT NULL CHECK (consumption_milli >= 0),
  line_amount_kop    INTEGER NOT NULL,
  source             TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','photo_ai')),
  UNIQUE (entry_id, meter_id, zone)
);
-- "Previous reading of this meter and zone" lookups.
CREATE INDEX idx_readings_meter_zone ON readings(meter_id, zone);

-- Daily cap for meter-photo recognition (Workers AI free allocation).
CREATE TABLE ai_usage (
  day    TEXT PRIMARY KEY,
  calls  INTEGER NOT NULL DEFAULT 0
);
