/**
 * Soft-delete engine with hooks, shared by ALL modules (users, posts, comments, notifications).
 *
 *  softDelete(table, id)  -> sets deleted_at, then cascades to children (same timestamp)
 *  restore(table, id)     -> clears deleted_at, then restores ONLY children that were
 *                            deleted by that same cascade (same timestamp)
 *
 * Hooks: beforeDelete / afterDelete / beforeRestore / afterRestore  (per table)
 * Register extra ones with addHook(event, table, fn(row, ctx)).
 */
const db = require('./db');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const TABLES = ['users', 'posts', 'comments', 'notifications'];

// Parent -> children cascade map
const CASCADES = {
  users: [
    { table: 'posts', fk: 'user_id' },
    { table: 'comments', fk: 'user_id' },
    { table: 'notifications', fk: 'recipient_id' },
    { table: 'notifications', fk: 'sender_id' },
  ],
  posts: [{ table: 'comments', fk: 'post_id' }],
  comments: [
    { table: 'comments', fk: 'parent_id' },      // replies
    { table: 'notifications', fk: 'comment_id' } // auto-delete notifications of the comment
  ],
  notifications: [],
};

const hooks = { beforeDelete: {}, afterDelete: {}, beforeRestore: {}, afterRestore: {} };
function addHook(event, table, fn) {
  (hooks[event][table] ||= []).push(fn);
}
function run(event, table, row, ctx) {
  for (const fn of hooks[event][table] || []) fn(row, ctx);
}

const alive = (table, id) =>
  !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(id);

/* ---- built-in hooks: a row can only come back if everything it depends on is alive ---- */
addHook('beforeRestore', 'posts', (row) => {
  if (!alive('users', row.user_id)) throw new HttpError(409, 'Cannot restore: post author is deleted');
});
addHook('beforeRestore', 'comments', (row) => {
  if (!alive('users', row.user_id)) throw new HttpError(409, 'Cannot restore: comment author is deleted');
  if (!alive('posts', row.post_id)) throw new HttpError(409, 'Cannot restore: post is deleted');
  if (row.parent_id && !alive('comments', row.parent_id))
    throw new HttpError(409, 'Cannot restore: parent comment is deleted');
});
addHook('beforeRestore', 'notifications', (row) => {
  if (!alive('users', row.recipient_id) || !alive('users', row.sender_id))
    throw new HttpError(409, 'Cannot restore: a related user is deleted');
  if (row.comment_id && !alive('comments', row.comment_id))
    throw new HttpError(409, 'Cannot restore: related comment is deleted');
});

function _softDelete(table, id, ts) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(id);
  if (!row) return false;
  run('beforeDelete', table, row, { ts });
  db.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ?`).run(ts, id);
  for (const c of CASCADES[table]) {
    const kids = db.prepare(`SELECT id FROM ${c.table} WHERE ${c.fk} = ? AND deleted_at IS NULL`).all(id);
    for (const k of kids) _softDelete(c.table, k.id, ts);
  }
  run('afterDelete', table, row, { ts });
  return true;
}

function _restore(table, id, strict) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).get(id);
  if (!row) return false;
  const ts = row.deleted_at;
  try {
    run('beforeRestore', table, row, { ts });
  } catch (e) {
    if (!strict && e.status === 409) return false; // cascade restore: just skip this child
    throw e;
  }
  db.prepare(`UPDATE ${table} SET deleted_at = NULL WHERE id = ?`).run(id);
  for (const c of CASCADES[table]) {
    // only children removed by the SAME cascade (same timestamp)
    const kids = db.prepare(`SELECT id FROM ${c.table} WHERE ${c.fk} = ? AND deleted_at = ?`).all(id, ts);
    for (const k of kids) _restore(c.table, k.id, false);
  }
  run('afterRestore', table, row, { ts });
  return true;
}

const softDelete = db.transaction((table, id) => {
  if (!TABLES.includes(table)) throw new Error('Unknown table');
  return _softDelete(table, id, new Date().toISOString());
});
const restore = db.transaction((table, id) => {
  if (!TABLES.includes(table)) throw new Error('Unknown table');
  return _restore(table, id, true);
});

module.exports = { softDelete, restore, addHook, HttpError, alive };
