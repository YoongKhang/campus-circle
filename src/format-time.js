'use strict';

/**
 * Shows a time in Malaysia time, for example "21 Dec 2026, 11:25 am".
 *
 * Times are saved in UTC (Coordinated Universal Time) and changed only when a
 * page is shown. The time zone is named here because the servers' own clocks run
 * in UTC, so relying on the computer's setting would be 8 hours off on AWS.
 */
const malaysiaTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kuala_Lumpur',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h12', // 12:41 am. With hour12: true, Node 20 writes 0:41 am.
});

const formatTime = (date) => malaysiaTime.format(date);

module.exports = { formatTime };
