-- Xóa work_log không còn trỏ tới mantis hợp lệ.
DELETE FROM work_log
WHERE mantis_pk NOT IN (SELECT id FROM mantis);

-- Chuẩn hóa M/D đã lưu theo bội số 0.05.
UPDATE work_log
SET md = ROUND(md * 20) / 20
WHERE md IS NOT NULL;
