// Every demo date is relative to the moment the seed runs, in India time (IST, UTC+5:30)
const IST_OFFSET_MINUTES = 330;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const runStartedAt = new Date();

// Today's date in IST as YYYY-MM-DD, shifted by `offset` days
const day = (offset = 0) => {
  const ist = new Date(runStartedAt.getTime() + IST_OFFSET_MINUTES * MINUTE + offset * DAY);
  return ist.toISOString().slice(0, 10);
};

// A moment on day(offset) at a given IST clock time ("18:30") → Date
const at = (offset, clock = "00:00") => {
  const [hours, minutes] = clock.split(":").map(Number);
  const utcMidnightOfIstDay = Date.parse(`${day(offset)}T00:00:00Z`);
  return new Date(utcMidnightOfIstDay + (hours * 60 + minutes - IST_OFFSET_MINUTES) * MINUTE);
};

// Relative to now: ago(90) = 90 minutes ago, fromNow(30) = in 30 minutes
const ago = (minutes) => new Date(runStartedAt.getTime() - minutes * MINUTE);
const fromNow = (minutes) => new Date(runStartedAt.getTime() + minutes * MINUTE);
const daysAgo = (days) => ago(days * 24 * 60);

// Date of birth for someone who is `years` old today (plus `extraDays` past the birthday)
const birthDateForAge = (years, extraDays = 0) => {
  const today = new Date(`${day(0)}T00:00:00Z`);
  today.setUTCFullYear(today.getUTCFullYear() - years);
  today.setUTCDate(today.getUTCDate() - extraDays);
  return today.toISOString().slice(0, 10);
};

module.exports = {
  runStartedAt,
  day,
  at,
  ago,
  fromNow,
  daysAgo,
  birthDateForAge,
  MINUTE,
  HOUR,
  DAY,
};
