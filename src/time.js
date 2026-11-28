// Israel time helpers. They mirror the logic in firestore.rules, so the app
// shows the same reveal / next-question times that the server enforces.

const TZ = 'Asia/Jerusalem';
const DAY = 86400000;

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});

export function israelParts(date) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) p[type] = Number(value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour % 24, minute: p.minute };
}

export function israelDateKey(date = new Date()) {
  const { year, month, day } = israelParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Days since 1970-01-01 on the Israel calendar.
export function israelDay(date) {
  const { year, month, day } = israelParts(date);
  return Math.floor(Date.UTC(year, month - 1, day) / DAY);
}

// Weeks start on Sunday (1970-01-01 was a Thursday).
export function israelWeek(date) {
  return Math.floor((israelDay(date) + 4) / 7);
}

// The moment that is `hour`:00 Israel time, `addDays` days after `date`'s Israel date.
export function israelAt(date, hour, addDays = 0) {
  const { year, month, day } = israelParts(date);
  for (const offset of [3, 2]) {
    const t = new Date(Date.UTC(year, month - 1, day + addDays, hour) - offset * 3600000);
    if (israelParts(t).hour === hour) return t;
  }
  return new Date(Date.UTC(year, month - 1, day + addDays, hour) - 2 * 3600000);
}

// When both answers of a round completed at `completedAt` become visible.
export function revealTime(completedAt) {
  const at20 = israelAt(completedAt, 20);
  return completedAt > at20 ? completedAt : at20;
}

// When the round after one completed at `completedAt` can open.
export function nextRoundTime(completedAt) {
  return israelAt(completedAt, 8, 1);
}

export function formatDate(date) {
  return new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function formatDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function formatTime(date) {
  return new Intl.DateTimeFormat('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(date);
}

// "today at 20:00" / "tomorrow at 08:00" / a date.
export function formatWhen(date, now = new Date()) {
  const diff = israelDay(date) - israelDay(now);
  const t = formatTime(date);
  if (diff === 0) return `היום ב-${t}`;
  if (diff === 1) return `מחר ב-${t}`;
  return `${formatDate(date)} ב-${t}`;
}

// Days until Friday (Israel weekend). 0 on Friday and Saturday.
export function daysToWeekend(now = new Date()) {
  const dow = (israelDay(now) + 4) % 7; // 0 = Sunday ... 5 = Friday, 6 = Saturday
  return dow >= 5 ? 0 : 5 - dow;
}
