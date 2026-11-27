function csvCell(value) {
  const text = value == null ? '' : String(value);
  const isTextFormula = /^="(?:[^"]|"")*"$/u.test(text);
  const safe = !isTextFormula && /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function csvResponse(c, filename, rows) {
  const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
}

export function csvDate(value) {
  if (!value) return '';
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(String(value).trim());
  return match ? match[1] : '';
}

export function csvDateSlash(value) {
  if (!value) return '';
  const text = String(value).trim();
  let match = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ].*)?$/.exec(text);
  if (match) return `="${match[1]}-${match[2]}-${match[3]}"`;

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T ].*)?$/.exec(text);
  if (match) {
    const month = match[1].padStart(2, '0');
    const day = match[2].padStart(2, '0');
    return `="${match[3]}-${month}-${day}"`;
  }
  return '';
}

export function isoWeekRange(value) {
  const match = /^(\d{4})-W(\d{2})$/.exec(value || '');
  if (!match) return null;

  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) return null;

  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7);
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  if (thursday.getUTCFullYear() !== year) return null;

  const end = new Date(monday);
  end.setUTCDate(monday.getUTCDate() + 6);
  return {
    start: monday.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}
