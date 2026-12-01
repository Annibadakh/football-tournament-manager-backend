const { APP_TIMEZONE } = require("../constants/common.constants");

// Today's date as YYYY-MM-DD in Indian time, comparable with DATEONLY columns
const todayInAppTimezone = (now = new Date()) =>
  now.toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE });

// Short Indian-time label for messages, e.g. "Sat 6 Dec, 4:30 pm"
const formatKickoff = (date) => {
  const value = new Date(date);
  const day = value.toLocaleDateString("en-IN", {
    timeZone: APP_TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = value
    .toLocaleTimeString("en-IN", { timeZone: APP_TIMEZONE, hour: "numeric", minute: "2-digit" })
    .toLowerCase();
  return `${day.replace(",", "")}, ${time}`;
};

module.exports = { todayInAppTimezone, formatKickoff };
