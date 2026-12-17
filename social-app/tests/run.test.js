// End-to-end test: `npm test`
process.env.DB_FILE = ':memory:';
const assert = require('assert');
const app = require('../src/app');
const db = require('../src/db');

(async () => {
  const server = app.listen(0);
  const base = `http://localhost:${server.address().port}/api`;
  const call = async (method, url, body, token) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json() };
  };
  const reg = async (u) => (await call('POST', '/auth/register', { username: u, password: '123456' })).data;
  const raw = (sql, ...p) => db.prepare(sql).get(...p);

  const alice = await reg('alice'), bob = await reg('bob'), carol = await reg('carol');
  const post = (await call('POST', '/posts', { content: 'Hello world' }, alice.token)).data;

  /* ===== Comment & Reply CRUD + notification creation ===== */
  const c1 = (await call('POST', '/comments', { post_id: post.id, content: 'Nice post' }, bob.token)).data;
  await call('POST', '/comments', { post_id: post.id, content: 'Thanks all' }, alice.token); // own post: no notif
  const r1 = (await call('POST', '/comments', { post_id: post.id, content: 'You are welcome', parent_id: c1.id }, alice.token)).data;
  const r2 = (await call('POST', '/comments', { post_id: post.id, content: 'Agree', parent_id: r1.id }, carol.token)).data;
  await call('POST', '/comments', { post_id: post.id, content: 'self', parent_id: c1.id }, bob.token); // self reply: no notif

  let tree = (await call('GET', `/comments/post/${post.id}`)).data;
  assert.equal(tree.length, 2);
  const t1 = tree.find((c) => c.id === c1.id);
  assert.equal(t1.replies.length, 2);
  assert.equal(t1.replies.find((r) => r.id === r1.id).replies[0].id, r2.id);

  /* ===== Notification read / seen ===== */
  let an = (await call('GET', '/notifications', null, alice.token)).data;
  assert.equal(an.unseen_count, 2);
  let bn = (await call('GET', '/notifications', null, bob.token)).data;
  assert.equal(bn.unseen_count, 1);
  await call('PUT', `/notifications/${an.notifications[0].id}/seen`, null, alice.token);
  an = (await call('GET', '/notifications', null, alice.token)).data;
  assert.equal(an.unseen_count, 1);
  await call('PUT', '/notifications/seen-all', null, alice.token);
  an = (await call('GET', '/notifications', null, alice.token)).data;
  assert.equal(an.unseen_count, 0);
  assert.equal((await call('PUT', `/notifications/${bn.notifications[0].id}/seen`, null, alice.token)).status, 404);

  /* ===== Update (owner only) ===== */
  assert.equal((await call('PUT', `/comments/${c1.id}`, { content: 'x' }, alice.token)).status, 403);
  assert.equal((await call('PUT', `/comments/${c1.id}`, { content: 'Great post!' }, bob.token)).data.content, 'Great post!');

  /* ===== SOFT DELETE comment: cascades to replies + notifications ===== */
  assert.equal((await call('DELETE', `/comments/${c1.id}`, null, carol.token)).status, 403);
  assert.equal((await call('DELETE', `/comments/${c1.id}`, null, alice.token)).status, 200); // post owner
  // rows still exist physically, flagged with the SAME deleted_at
  const ts = raw('SELECT deleted_at FROM comments WHERE id = ?', c1.id).deleted_at;
  assert.ok(ts);
  assert.equal(raw('SELECT deleted_at FROM comments WHERE id = ?', r1.id).deleted_at, ts);
  assert.equal(raw('SELECT deleted_at FROM comments WHERE id = ?', r2.id).deleted_at, ts);
  assert.equal(raw('SELECT COUNT(*) c FROM notifications WHERE deleted_at = ?', ts).c, 3);
  tree = (await call('GET', `/comments/post/${post.id}`)).data;
  assert.equal(tree.length, 1);
  assert.equal((await call('GET', '/notifications', null, bob.token)).data.notifications.length, 0);
  assert.equal((await call('GET', '/notifications', null, alice.token)).data.notifications.length, 0);
  // trash + restore
  assert.ok((await call('GET', '/comments/trash/mine', null, bob.token)).data.some((c) => c.id === c1.id));
  assert.equal((await call('POST', `/comments/${c1.id}/restore`, null, carol.token)).status, 403);
  assert.equal((await call('POST', `/comments/${c1.id}/restore`, null, bob.token)).status, 200);
  tree = (await call('GET', `/comments/post/${post.id}`)).data;
  assert.equal(tree.length, 2);
  assert.equal(tree.find((c) => c.id === c1.id).replies.find((r) => r.id === r1.id).replies[0].id, r2.id);
  assert.equal((await call('GET', '/notifications', null, alice.token)).data.notifications.length, 2);
  assert.equal((await call('GET', '/notifications', null, bob.token)).data.notifications.length, 1);
  // delete again for the rest of the flow
  await call('DELETE', `/comments/${c1.id}`, null, bob.token);
  assert.equal((await call('GET', '/notifications', null, alice.token)).data.notifications.length, 0);

  /* ===== Notification manual soft delete + restore ===== */
  await call('POST', '/comments', { post_id: post.id, content: 'again' }, bob.token);
  an = (await call('GET', '/notifications', null, alice.token)).data;
  assert.equal(an.notifications.length, 1);
  const nid = an.notifications[0].id;
  assert.equal((await call('DELETE', `/notifications/${nid}`, null, alice.token)).status, 200);
  assert.equal((await call('GET', '/notifications', null, alice.token)).data.notifications.length, 0);
  assert.ok(raw('SELECT deleted_at FROM notifications WHERE id = ?', nid).deleted_at); // still in DB
  assert.ok((await call('GET', '/notifications/trash', null, alice.token)).data.some((n) => n.id === nid));
  // a cascade-deleted notification can't be restored while its comment is still deleted
  const cascaded = raw('SELECT id FROM notifications WHERE recipient_id = ? AND comment_id = ? AND deleted_at IS NOT NULL', alice.user.id, c1.id);
  assert.equal((await call('POST', `/notifications/${cascaded.id}/restore`, null, alice.token)).status, 409);
  assert.equal((await call('POST', `/notifications/${nid}/restore`, null, alice.token)).status, 200);
  assert.equal((await call('GET', '/notifications', null, alice.token)).data.notifications.length, 1);

  /* ===== SOFT DELETE post: cascades to comments, replies, notifications ===== */
  const p2 = (await call('POST', '/posts', { content: 'second' }, alice.token)).data;
  const pc = (await call('POST', '/comments', { post_id: p2.id, content: 'c', }, bob.token)).data;
  await call('POST', '/comments', { post_id: p2.id, content: 'r', parent_id: pc.id }, carol.token);
  assert.equal((await call('DELETE', `/posts/${p2.id}`, null, bob.token)).status, 403);
  assert.equal((await call('DELETE', `/posts/${p2.id}`, null, alice.token)).status, 200);
  assert.equal((await call('GET', `/comments/post/${p2.id}`)).status, 404);
  assert.equal((await call('POST', '/comments', { post_id: p2.id, content: 'nope' }, bob.token)).status, 404);
  assert.equal((await call('GET', '/posts/trash/mine', null, alice.token)).data.length, 1);
  // restoring a comment whose post is deleted is blocked by the beforeRestore hook
  assert.equal((await call('POST', `/comments/${pc.id}/restore`, null, bob.token)).status, 409);
  assert.equal((await call('POST', `/posts/${p2.id}/restore`, null, alice.token)).status, 200);
  const t2 = (await call('GET', `/comments/post/${p2.id}`)).data;
  assert.equal(t2.length, 1);
  assert.equal(t2[0].replies.length, 1);

  /* ===== SOFT DELETE user: cascades to posts, comments, notifications ===== */
  assert.equal((await call('DELETE', '/auth/me', null, carol.token)).status, 200);
  assert.equal((await call('GET', '/notifications', null, carol.token)).status, 401); // token no longer valid
  assert.equal((await call('POST', '/auth/login', { username: 'carol', password: '123456' })).status, 401);
  assert.equal((await call('GET', `/comments/post/${p2.id}`)).data[0].replies.length, 0); // carol's reply hidden
  const cr = (await call('POST', '/auth/restore', { username: 'carol', password: '123456' })).data;
  assert.ok(cr.token);
  assert.equal((await call('GET', `/comments/post/${p2.id}`)).data[0].replies.length, 1); // back
  assert.equal((await call('POST', '/auth/login', { username: 'carol', password: '123456' })).status, 200);

  // deleting alice hides her post and everything under it, restoring brings it all back
  await call('DELETE', '/auth/me', null, alice.token);
  assert.equal((await call('GET', '/posts')).data.length, 0);
  await call('POST', '/auth/restore', { username: 'alice', password: '123456' });
  assert.equal((await call('GET', '/posts')).data.length, 2);

  console.log('✅ All tests passed');
  server.close();
})().catch((e) => { console.error('❌', e); process.exit(1); });
