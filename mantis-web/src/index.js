import { Hono } from 'hono';
import { MANTIS_TYPE, MANTIS_TYPE_LIST, STATUS_LIST } from './constants.js';
import { allocateDay } from './allocate.js';
import { csvResponse, csvDate, csvDateSlash, isoWeekRange } from './csv.js';

const app = new Hono();

const isDate = s => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const date = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === s;
};
const bad = (c, msg) => c.json({ error: msg }, 400);

app.onError((err, c) => {
  const msg = String(err.message || err);
  if (msg.includes('UNIQUE')) return c.json({ error: 'Duplicate value' }, 409);
  if (msg.includes('FOREIGN KEY')) return c.json({ error: 'Invalid reference' }, 400);
  console.error(err);
  return c.json({ error: 'Internal error' }, 500);
});

// ---------- helpers ----------
const MANTIS_FIELDS = ['site_id', 'mantis_id', 'summary', 'url', 'type', 'priority',
  'severity', 'expect_date', 'status', 'start_date', 'fixed_date'];
const SITE_FIELDS = ['code', 'name', 'description', 'is_active'];

const pick = (body, fields) =>
  Object.fromEntries(fields.filter(f => f in body).map(f => [f, body[f] ?? null]));

// Ngày kết thúc của mantis Resolved là ngày cuối cùng có giờ làm; không dùng cột mantis.fixed_date.
const endDateSql = alias => `CASE WHEN ${alias}.status='Resolved' THEN
      (SELECT MAX(w3.work_date) FROM work_log w3 WHERE w3.mantis_pk=${alias}.id AND w3.hours>0) END`;

const roundMd = value => {
  const number = Number(value) || 0;
  return +(Math.round(number * 20) / 20).toFixed(2);
};

const mantisTypeLabel = value => {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return MANTIS_TYPE[normalized] || String(value || '');
};

function insertSql(table, data) {
  const k = Object.keys(data);
  return [`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, Object.values(data)];
}

// ---------- SITE ----------
app.get('/api/sites', async c => {
  const { results } = await c.env.DB.prepare(
    'SELECT v.*, s.is_active FROM v_site_md v JOIN site s ON s.id = v.id ORDER BY v.code'
  ).all();
  return c.json(results);
});

app.post('/api/sites', async c => {
  const data = pick(await c.req.json(), SITE_FIELDS);
  if (!data.code) return bad(c, 'code is required');
  const [sql, args] = insertSql('site', data);
  const r = await c.env.DB.prepare(sql).bind(...args).run();
  return c.json({ id: r.meta.last_row_id }, 201);
});

app.put('/api/sites/:id', async c => {
  const data = pick(await c.req.json(), SITE_FIELDS);
  if (!Object.keys(data).length) return bad(c, 'nothing to update');
  const sql = `UPDATE site SET ${Object.keys(data).map(f => `${f}=?`).join(',')} WHERE id=?`;
  await c.env.DB.prepare(sql).bind(...Object.values(data), c.req.param('id')).run();
  return c.json({ ok: true });
});

app.delete('/api/sites/:id', async c => {
  const id = c.req.param('id');
  const used = await c.env.DB.prepare('SELECT COUNT(*) n FROM mantis WHERE site_id=?').bind(id).first();
  if (used.n) return c.json({ error: 'Site still has mantis; set is_active=0 instead' }, 409);
  await c.env.DB.prepare('DELETE FROM site WHERE id=?').bind(id).run();
  return c.json({ ok: true });
});

// ---------- MANTIS ----------
app.get('/api/mantis', async c => {
  const { site_id, status, q, id, limit, date, start } = c.req.query();
  const where = [], args = [];
  if (site_id === 'none') where.push('site_id IS NULL');
  else if (site_id) { where.push('site_id=?'); args.push(site_id); }
  if (status)  { where.push('status=?');  args.push(status); }
  if (id)      { where.push('mantis_id LIKE ?'); args.push(`%${id}%`); }
  if (q)       { where.push('(summary LIKE ? OR mantis_id LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const parsedLimit = Number(limit);
  const showAll = limit === 'all';
  const rowLimit = Number.isInteger(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, 100)
    : (q ? 50 : 5);
  const day = isDate(date) ? date : null;
  const weekStart = isDate(start) ? start : null;
  let weekEnd = null;
  let normalizedWeekStart = null;
  if (weekStart) {
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    normalizedWeekStart = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 6);
    weekEnd = d.toISOString().slice(0, 10);
  }
  const sql = `SELECT v.id, v.site_id, v.mantis_id, v.summary, v.url, v.type, v.priority,
    v.severity, v.expect_date, v.status,
    COALESCE(v.start_date, (SELECT MIN(w2.work_date) FROM work_log w2 WHERE w2.mantis_pk=v.id)) AS start_date,
    ${endDateSql('v')} AS fixed_date, v.update_time, v.site_code, v.md_total,
    ${day
      ? `ROUND(COALESCE((SELECT SUM(w.md) FROM work_log w WHERE w.mantis_pk=v.id AND w.work_date=?),0),2)`
      : `0`}
    AS md_day,
    ${weekEnd
      ? `ROUND(COALESCE((SELECT SUM(w.md) FROM work_log w WHERE w.mantis_pk=v.id AND w.work_date BETWEEN ? AND ?),0),2)`
      : `0`}
    AS md_week
    FROM v_mantis_md v ${whereSql
      ? whereSql.replace('WHERE ', 'WHERE ')
      : ''}
    ORDER BY v.update_time DESC, v.id DESC ${showAll ? '' : `LIMIT ${rowLimit}`}`;
  const bindArgs = [];
  if (day) bindArgs.push(day);
  if (weekEnd) bindArgs.push(normalizedWeekStart, weekEnd);
  bindArgs.push(...args);
  const { results } = await c.env.DB.prepare(sql).bind(...bindArgs).all();
  for (const row of results) {
    row.md_day = roundMd(row.md_day);
    row.md_week = roundMd(row.md_week);
    row.md_total = roundMd(row.md_total);
  }
  return c.json(results);
});

app.get('/api/mantis/:id', async c => {
  const date = c.req.query('date');
  const start = c.req.query('start');
  const day = isDate(date) ? date : null;
  let normalizedStart = null;
  let end = null;
  if (isDate(start)) {
    const d = new Date(`${start}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    normalizedStart = d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() + 6);
    end = d.toISOString().slice(0, 10);
  }
  const row = await c.env.DB.prepare(
    `SELECT v.id, v.site_id, v.mantis_id, v.summary, v.url, v.type, v.priority,
      v.severity, v.expect_date, v.status,
      COALESCE(v.start_date, (SELECT MIN(w2.work_date) FROM work_log w2 WHERE w2.mantis_pk=v.id)) AS start_date,
      ${endDateSql('v')} AS fixed_date, v.update_time, v.site_code, v.md_total,
      ROUND(COALESCE((SELECT SUM(w.md) FROM work_log w WHERE w.mantis_pk=v.id ${day ? 'AND w.work_date=?' : 'AND 0'}),0),2) AS md_day,
      ROUND(COALESCE((SELECT SUM(w.md) FROM work_log w WHERE w.mantis_pk=v.id ${end ? 'AND w.work_date BETWEEN ? AND ?' : 'AND 0'}),0),2) AS md_week
     FROM v_mantis_md v WHERE v.id=?`
  ).bind(...(day ? [day] : []), ...(end ? [normalizedStart, end] : []), c.req.param('id')).first();
  if (row) {
    row.md_day = roundMd(row.md_day);
    row.md_week = roundMd(row.md_week);
    row.md_total = roundMd(row.md_total);
  }
  return row ? c.json(row) : c.json({ error: 'Not found' }, 404);
});

function validateMantis(data, partial) {
  if (!partial && (!Number.isInteger(data.site_id) || data.site_id <= 0))
    return 'site_id is required';
  if (data.site_id !== undefined && (!Number.isInteger(data.site_id) || data.site_id <= 0))
    return 'site_id is required';
  if (!partial && !data.summary) return 'summary is required';
  if (!partial && (!data.mantis_id || !String(data.mantis_id).trim())) return 'mantis_id is required';
  if (data.mantis_id !== undefined && !String(data.mantis_id || '').trim()) return 'mantis_id is required';
  if (data.mantis_id !== undefined) data.mantis_id = String(data.mantis_id).trim();
  if (data.status && !STATUS_LIST.includes(data.status)) return `status must be one of: ${STATUS_LIST.join(', ')}`;
  if (data.type && !MANTIS_TYPE_LIST.includes(data.type))
    return `type must be one of: ${MANTIS_TYPE_LIST.join(', ')}`;
  for (const f of ['expect_date', 'start_date', 'fixed_date'])
    if (data[f] && !isDate(data[f])) return `${f} must be YYYY-MM-DD`;
  return null;
}

// Mantis ID là duy nhất trong từng site (không phân biệt hoa/thường, bỏ khoảng trắng đầu/cuối).
async function duplicateMantis(c, siteId, mantisId, exceptId = 0) {
  const row = await c.env.DB.prepare(
    `SELECT m.mantis_id, m.summary, s.code AS site_code
     FROM mantis m LEFT JOIN site s ON s.id = m.site_id
     WHERE m.site_id=? AND LOWER(TRIM(m.mantis_id))=LOWER(?) AND m.id<>? LIMIT 1`
  ).bind(siteId, mantisId, exceptId).first();
  if (!row) return null;
  return c.json({ error: `Mantis ${row.mantis_id} đã tồn tại ở site ${row.site_code}: ${row.summary}` }, 409);
}

app.post('/api/mantis', async c => {
  const data = pick(await c.req.json(), MANTIS_FIELDS);
  const err = validateMantis(data, false);
  if (err) return bad(c, err);
  const duplicate = await duplicateMantis(c, data.site_id, data.mantis_id);
  if (duplicate) return duplicate;
  const [sql, args] = insertSql('mantis', data);
  const r = await c.env.DB.prepare(sql).bind(...args).run();
  return c.json({ id: r.meta.last_row_id }, 201);
});

app.put('/api/mantis/:id', async c => {
  const data = pick(await c.req.json(), MANTIS_FIELDS);
  if (!Object.keys(data).length) return bad(c, 'nothing to update');
  const err = validateMantis(data, true);
  if (err) return bad(c, err);
  if ('site_id' in data || 'mantis_id' in data) {
    const id = Number(c.req.param('id'));
    const current = await c.env.DB.prepare('SELECT site_id, mantis_id FROM mantis WHERE id=?').bind(id).first();
    if (!current) return c.json({ error: 'Not found' }, 404);
    const siteId = data.site_id ?? current.site_id;
    const mantisId = data.mantis_id ?? current.mantis_id;
    // Chỉ kiểm tra khi thật sự đổi site/ID, để bản trùng cũ vẫn sửa được các trường khác.
    if (siteId !== current.site_id || mantisId !== current.mantis_id) {
      const duplicate = await duplicateMantis(c, siteId, mantisId, id);
      if (duplicate) return duplicate;
    }
  }
  const assignments = Object.keys(data).map(f => `${f}=?`);
  const args = Object.values(data);
  const sql = `UPDATE mantis SET ${assignments.join(',')},
               update_time=datetime('now') WHERE id=?`;
  await c.env.DB.prepare(sql).bind(...args, c.req.param('id')).run();
  return c.json({ ok: true });
});

app.delete('/api/mantis/:id', async c => {   // chỉ xóa mantis chưa log giờ (MD = 0)
  const id = c.req.param('id');
  const db = c.env.DB;
  const deleted = await db.prepare(
    `DELETE FROM mantis WHERE id=?
     AND NOT EXISTS (SELECT 1 FROM work_log w WHERE w.mantis_pk=mantis.id AND w.hours>0)
     RETURNING id`
  ).bind(id).first();
  if (deleted) return c.json({ ok: true });
  const exists = await db.prepare('SELECT 1 FROM mantis WHERE id=?').bind(id).first();
  return exists
    ? c.json({ error: 'Mantis đã có giờ làm nên không thể xóa.' }, 409)
    : c.json({ error: 'Mantis không còn tồn tại.' }, 404);
});

// ---------- WORK LOG ----------
app.delete('/api/worklog/day/:date', async c => {
  const date = c.req.param('date');
  if (!isDate(date)) return bad(c, 'date must be YYYY-MM-DD');
  await c.env.DB.prepare('DELETE FROM work_log WHERE work_date=?').bind(date).run();
  c.header('Cache-Control', 'no-store');
  return c.json({ date, total: 0, entries: [] });
});

// Xem 1 ngày
app.get('/api/worklog/day/:date', async c => {
  const date = c.req.param('date');
  if (!isDate(date)) return bad(c, 'date must be YYYY-MM-DD');
  const { results } = await c.env.DB.prepare(
    `SELECT w.mantis_pk, m.mantis_id, m.summary, m.site_id, m.status,
            s.code AS site, w.hours, w.md,
            (SELECT ROUND(COALESCE(SUM(all_logs.md),0),2)
             FROM work_log all_logs WHERE all_logs.mantis_pk=m.id) AS md_total
     FROM work_log w JOIN mantis m ON m.id = w.mantis_pk
     LEFT JOIN site s ON s.id = m.site_id
     WHERE w.work_date=? ORDER BY w.id`).bind(date).all();
  for (const row of results) {
    row.md = roundMd(row.md);
    row.md_total = roundMd(row.md_total);
  }
  const total = roundMd(results.reduce((s, r) => s + r.md, 0));
  c.header('Cache-Control', 'no-store');
  return c.json({ date, total, entries: results });
});

// Ghi cả ngày: body { entries: [{ mantis_pk, hours }] } -> thay thế toàn bộ ngày đó (atomic)
app.put('/api/worklog/day/:date', async c => {
  const date = c.req.param('date');
  if (!isDate(date)) return bad(c, 'date must be YYYY-MM-DD');
  const { entries = [] } = await c.req.json();

  const seen = new Set();
  let totalHours = 0;
  for (const e of entries) {
    if (!Number.isInteger(e.mantis_pk) || typeof e.hours !== 'number'
      || !Number.isFinite(e.hours) || e.hours < 0) return bad(c, 'invalid entry');
    totalHours += e.hours;
    if (totalHours > 8) return bad(c, 'total hours for one day must not exceed 8');
    if (seen.has(e.mantis_pk)) return bad(c, `duplicate mantis_pk ${e.mantis_pk}`);
    if (e.status && !STATUS_LIST.includes(e.status))
      return bad(c, `status must be one of: ${STATUS_LIST.join(', ')}`);
    seen.add(e.mantis_pk);
  }

  const alloc = allocateDay(entries.map(e => ({ id: e.mantis_pk, hours: e.hours })));
  const mdById = new Map(alloc.map(a => [a.id, a.md]));
  const db = c.env.DB;

  const stmts = [db.prepare('DELETE FROM work_log WHERE work_date=?').bind(date)];
  for (const e of entries) {
    if (e.status) {
      stmts.push(db.prepare('UPDATE mantis SET status=?, update_time=datetime(\'now\') WHERE id=?')
        .bind(e.status, e.mantis_pk));
    }
    if (e.hours > 0) {
      stmts.push(db.prepare('INSERT INTO work_log (mantis_pk, work_date, hours, md) VALUES (?,?,?,?)')
        .bind(e.mantis_pk, date, e.hours, mdById.get(e.mantis_pk)));
    }
  }
  await db.batch(stmts);

  const total = +alloc.reduce((s, a) => s + a.md, 0).toFixed(2);
  return c.json({ date, total, entries: alloc });
});

// Xem tuần: ?start=YYYY-MM-DD (thứ Hai)
app.get('/api/worklog/week', async c => {
  const start = c.req.query('start');
  if (!isDate(start)) return bad(c, 'start must be YYYY-MM-DD');
  const d = new Date(start + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  const normalizedStart = d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() + 6);
  const end = d.toISOString().slice(0, 10);

  const { results } = await c.env.DB.prepare(
    `SELECT m.id, m.mantis_id, m.summary, s.code AS site, m.type, m.priority, m.status,
            COALESCE(m.start_date,
              (SELECT MIN(w2.work_date) FROM work_log w2 WHERE w2.mantis_pk=m.id)
            ) AS start_date,
            ${endDateSql('m')} AS fixed_date,
            ROUND(SUM(w.md), 2) AS effort_in_week,
            (SELECT ROUND(COALESCE(SUM(md),0),2) FROM work_log WHERE mantis_pk = m.id) AS actual_effort
     FROM work_log w JOIN mantis m ON m.id = w.mantis_pk
     LEFT JOIN site s ON s.id = m.site_id
     WHERE w.work_date BETWEEN ? AND ?
     GROUP BY m.id ORDER BY s.code, m.mantis_id`).bind(normalizedStart, end).all();

  const days = await c.env.DB.prepare(
    'SELECT work_date, ROUND(SUM(md),2) AS md_sum FROM work_log WHERE work_date BETWEEN ? AND ? GROUP BY work_date')
    .bind(normalizedStart, end).all();

  for (const row of results) {
    row.effort_in_week = roundMd(row.effort_in_week);
    row.actual_effort = roundMd(row.actual_effort);
  }
  for (const day of days.results) day.md_sum = roundMd(day.md_sum);
  const total = roundMd(results.reduce((s, r) => s + r.effort_in_week, 0));
  c.header('Cache-Control', 'no-store');
  return c.json({ start: normalizedStart, end, total, complete: total === 5, days: days.results, entries: results });
});

// ---------- CSV EXPORT ----------
const DAILY_HEADERS = ['No', 'Title', 'Task Description', 'Recv.Date', 'Start Date',
  'End Date', 'Status', 'M.D'];
const WEEKLY_HEADERS = ['Developer', 'Project(Site)', 'MANTIS Summary', 'Issue Type',
  'Effort In Week(MD)', 'Actual Effort(MD)', 'Actual Start Date', 'Actual Fixed Date', 'Remark'];

app.get('/api/export/daily', async c => {
  const date = c.req.query('date');
  if (!isDate(date)) return bad(c, 'date must be YYYY-MM-DD');

  const { results } = await c.env.DB.prepare(
    `SELECT s.code AS site, m.mantis_id, m.summary, m.expect_date,
            COALESCE(m.start_date,
              (SELECT MIN(w2.work_date) FROM work_log w2 WHERE w2.mantis_pk=m.id)
            ) AS start_date,
            ${endDateSql('m')} AS fixed_date, m.status, w.md
     FROM work_log w
     JOIN mantis m ON m.id = w.mantis_pk
     LEFT JOIN site s ON s.id = m.site_id
     WHERE w.work_date=?
     ORDER BY CASE WHEN m.status='Resolved' THEN 0 ELSE 1 END, s.code, m.mantis_id, m.id`
  ).bind(date).all();

  for (const row of results) row.md = roundMd(row.md);
  const completed = results.filter(row => row.status === 'Resolved');
  const unfinished = results.filter(row => row.status !== 'Resolved');
  const reportRows = [['Completed'], DAILY_HEADERS];
  for (const [index, row] of completed.entries()) {
    reportRows.push([
      index + 1,
      row.site,
      row.summary,
      csvDate(row.expect_date),
      csvDate(row.start_date),
      csvDate(row.fixed_date),
      row.status,
      row.md,
    ]);
  }
  reportRows.push([], ['Unfinished'], DAILY_HEADERS);
  for (const [index, row] of unfinished.entries()) {
    reportRows.push([
      index + 1,
      row.site,
      row.summary,
      csvDate(row.expect_date),
      csvDate(row.start_date),
      csvDate(row.fixed_date),
      row.status,
      row.md,
    ]);
  }

  return csvResponse(c, `daily-${date}.csv`, reportRows);
});

app.get('/api/export/weekly', async c => {
  const week = c.req.query('week');
  const range = isoWeekRange(week);
  if (!range) return bad(c, 'week must be a valid ISO week in YYYY-Www format');

  const { results } = await c.env.DB.prepare(
    `SELECT s.code AS site, m.mantis_id, m.summary, m.type,
            COALESCE(m.start_date,
              (SELECT MIN(w2.work_date) FROM work_log w2 WHERE w2.mantis_pk=m.id)
            ) AS start_date,
            ${endDateSql('m')} AS fixed_date, m.status,
            ROUND(SUM(w.md), 2) AS effort_in_week,
            (SELECT ROUND(COALESCE(SUM(all_logs.md),0),2)
             FROM work_log all_logs WHERE all_logs.mantis_pk=m.id) AS actual_effort
     FROM work_log w
     JOIN mantis m ON m.id = w.mantis_pk
     LEFT JOIN site s ON s.id = m.site_id
     WHERE w.work_date BETWEEN ? AND ?
     GROUP BY m.id
     ORDER BY s.code, m.mantis_id, m.id`
  ).bind(range.start, range.end).all();

  const reportRows = [WEEKLY_HEADERS];
  for (const row of results) {
    row.effort_in_week = roundMd(row.effort_in_week);
    row.actual_effort = roundMd(row.actual_effort);
    reportRows.push([
      c.env.DEVELOPER || '',
      row.site,
      row.summary,
      mantisTypeLabel(row.type),
      row.effort_in_week,
      row.actual_effort,
      csvDateSlash(row.start_date),
      csvDateSlash(row.fixed_date),
      row.status,
    ]);
  }

  return csvResponse(c, `weekly-${week}.csv`, reportRows);
});

export default app;
