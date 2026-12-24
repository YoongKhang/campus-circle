'use strict';

// Loaded into the app by test/start.test.js. It makes an error that belongs to no
// request, with private data in it, one second after the start.
const err = Object.assign(new Error("Duplicate entry 'mei@campus.test' for key 'users.uq_users_email'"), {
  code: 'ER_DUP_ENTRY',
  sql: "INSERT INTO sessions VALUES ('session-id-of-mei')",
});
setTimeout(() => {
  if (process.env.CRASH === 'promise') Promise.reject(err);
  else throw err;
}, 1000);
