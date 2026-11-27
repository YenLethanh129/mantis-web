-- 0001_init.sql : Mantis tracker (Cloudflare D1 / SQLite)

CREATE TABLE site (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,            -- TIPC_KEL, WMCT, PCT_UP...
  name        TEXT,
  description TEXT,
  is_active   INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE mantis (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id     INTEGER REFERENCES site(id),     -- NULL: Annual Leave, Training...
  mantis_id   TEXT,                            -- NULL for non-mantis work
  summary     TEXT NOT NULL,
  url         TEXT,
  type        TEXT,
  priority    TEXT,
  severity    TEXT,
  expect_date TEXT,                            -- YYYY-MM-DD
  status      TEXT NOT NULL DEFAULT 'New'
              CHECK (status IN ('New','In Progress','Resolved')),
  start_date  TEXT,
  fixed_date  TEXT,
  update_time TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_mantis_site   ON mantis(site_id);
CREATE INDEX idx_mantis_status ON mantis(status);
CREATE INDEX idx_mantis_mid    ON mantis(mantis_id);

CREATE TABLE work_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  mantis_pk  INTEGER NOT NULL REFERENCES mantis(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL,                    -- YYYY-MM-DD
  hours      REAL NOT NULL CHECK (hours >= 0),
  md         REAL CHECK (md IS NULL OR (md >= 0 AND md <= 1)),  -- chuẩn hóa bước allocateDay
  UNIQUE (mantis_pk, work_date)
);
CREATE INDEX idx_log_date ON work_log(work_date);

-- Tự cập nhật update_time khi sửa mantis hoặc ghi giờ
CREATE TRIGGER trg_mantis_upd AFTER UPDATE ON mantis
FOR EACH ROW WHEN NEW.update_time = OLD.update_time
BEGIN
  UPDATE mantis SET update_time = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER trg_log_touch AFTER INSERT ON work_log
BEGIN
  UPDATE mantis SET update_time = datetime('now') WHERE id = NEW.mantis_pk;
END;

CREATE VIEW v_mantis_md AS
SELECT m.*, s.code AS site_code, COALESCE(SUM(w.md), 0) AS md_total
FROM mantis m
LEFT JOIN site s     ON s.id = m.site_id
LEFT JOIN work_log w ON w.mantis_pk = m.id
GROUP BY m.id;

CREATE VIEW v_site_md AS
SELECT s.id, s.code,
       COUNT(DISTINCT m.id)  AS mantis_count,
       COALESCE(SUM(w.md),0) AS md_total
FROM site s
LEFT JOIN mantis m   ON m.site_id = s.id
LEFT JOIN work_log w ON w.mantis_pk = m.id
GROUP BY s.id;

-- Tổng M.D theo ngày (kiểm tra = 1.00)
CREATE VIEW v_day_md AS
SELECT work_date, ROUND(SUM(md), 2) AS md_sum
FROM work_log GROUP BY work_date;
