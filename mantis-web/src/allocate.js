import { HOURS_PER_MD } from './constants.js';

/**
 * Quy đổi giờ làm việc sang M/D: 8 giờ = 1.00 M/D.
 * Mỗi M/D được biểu diễn bằng bội số 0.05; tổng phân bổ luôn bằng tổng ngày.
 * @param {{id:any, hours:number}[]} logs
 * @returns {{id:any, md:number}[]} giữ nguyên thứ tự đầu vào
 */
export function allocateDay(logs) {
  const items = logs.filter(l => l.hours > 0);
  if (!items.length) return [];

  const totalHours = items.reduce((sum, item) => sum + item.hours, 0);
  const totalUnits = Math.min(20, Math.round(totalHours / HOURS_PER_MD * 20));
  const rows = items.map((item, index) => {
    const raw = item.hours / totalHours * totalUnits;
    return {
      index,
      id: item.id,
      units: Math.floor(raw),
      remainder: raw - Math.floor(raw),
    };
  });

  let remaining = totalUnits - rows.reduce((sum, row) => sum + row.units, 0);
  [...rows]
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
    .slice(0, remaining)
    .forEach(row => row.units++);

  return rows.map(row => ({
    id: row.id,
    md: +(row.units * 0.05).toFixed(2),
  }));
}
