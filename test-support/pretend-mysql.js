'use strict';

/**
 * A small server that behaves like MySQL, so the tests need no database. The real
 * mysql2 package talks to it. A test decides how it answers, or that it stays silent.
 */
const mysql = require('mysql2');
const { once } = require('events');

/** An answer that never comes. */
const SILENT = Symbol('silent');
/** The columns come, but the rows never do. */
const SILENT_HALFWAY = Symbol('silent halfway');

// The numbers MySQL uses for the kinds of columns.
const typeOf = (value) => (typeof value === 'number' ? 3 : value instanceof Date ? 12 : 253);
const column = (name, value) => ({
  catalog: 'def', schema: '', table: '', orgTable: '', name, orgName: name,
  characterSet: 45, columnLength: 1000, columnType: typeOf(value),
  flags: 0, decimals: 0,
});

/**
 * `answer(sql)` returns the rows, an Error for "MySQL refuses this", SILENT, or
 * nothing for "saved".
 */
async function startPretendMysql(t, answer = () => undefined) {
  const db = { answer, answerSet: () => undefined, queries: [], open: new Set() };
  const server = mysql.createServer();

  server.on('connection', (connection) => {
    db.open.add(connection);
    connection.stream.on('close', () => db.open.delete(connection));
    connection.on('error', () => {}); // the app closed it
    connection.serverHandshake({
      protocolVersion: 10, serverVersion: '8.4.0', connectionId: 1, statusFlags: 2,
      characterSet: 45, capabilityFlags: 0xf7ff, // everything except TLS
      authCallback(login, done) {
        done(null); // anyone may log in
        nextCommand(connection);
      },
    });
    connection.on('query', (sql) => {
      db.queries.push(sql);
      reply(connection, db.answer(sql));
      nextCommand(connection);
    });
    // mysql2 gives SET a name of its own. Here it is always "SET time_zone", see src/db.js.
    connection.on('stmt_prepare', () => {
      reply(connection, db.answerSet());
      nextCommand(connection);
    });
  });

  server.listen(0, '127.0.0.1');
  await once(server._server, 'listening');
  db.settings = {
    host: '127.0.0.1', port: server._server.address().port,
    user: 'test', password: 'test', database: 'test',
  };
  db.stop = () => {
    server.close();
    for (const connection of db.open) connection.stream.destroy();
  };
  t.after(db.stop);
  return db;
}

/** MySQL numbers the packets of each command from 0. mysql2 leaves that to us. */
function nextCommand(connection) {
  connection.sequenceId = 0;
}

/** MySQL sends a time as 2026-12-24 10:00:00. */
function datesAsText(row) {
  const asText = (value) =>
    value instanceof Date ? value.toISOString().slice(0, 19).replace('T', ' ') : value;
  return Object.fromEntries(Object.entries(row).map(([name, value]) => [name, asText(value)]));
}

function reply(connection, answer) {
  if (answer === SILENT) return;
  if (answer === SILENT_HALFWAY) return connection.writeColumns([column('id', 1)]);
  if (answer instanceof Error) {
    return connection.writeError({ code: answer.errno || 1105, message: answer.message });
  }
  if (Array.isArray(answer)) {
    const first = answer[0] || { nothing: '' };
    const columns = Object.entries(first).map(([name, value]) => column(name, value));
    return connection.writeTextResult(answer.map(datesAsText), columns);
  }
  connection.writeOk({ affectedRows: 1, insertId: 1 });
}

module.exports = { startPretendMysql, SILENT, SILENT_HALFWAY };
