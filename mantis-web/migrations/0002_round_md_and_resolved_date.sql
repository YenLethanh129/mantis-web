-- Chuẩn hóa M/D đã lưu theo bội số 0.05.
UPDATE work_log
SET md = ROUND(md * 20) / 20
WHERE md IS NOT NULL;

-- Backfill ngày kết thúc cho mantis đang ở trạng thái Resolved.
UPDATE mantis
SET fixed_date = substr(update_time, 1, 10)
WHERE status = 'Resolved'
  AND (fixed_date IS NULL OR fixed_date = '');

-- Mỗi lần mantis Resolved được cập nhật, ngày kết thúc lấy theo ngày cập nhật.
CREATE TRIGGER trg_mantis_resolved_update
AFTER UPDATE ON mantis
FOR EACH ROW
WHEN NEW.status = 'Resolved'
BEGIN
  UPDATE mantis
  SET fixed_date = date('now')
  WHERE id = NEW.id
    AND fixed_date IS NOT date('now');
END;
