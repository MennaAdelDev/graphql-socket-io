const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth, sign } = require('../middleware/auth');
const { softDelete, restore } = require('../softDelete');

router.post('/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  try {
    const info = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)')
      .run(username, bcrypt.hashSync(password, 8));
    const user = { id: info.lastInsertRowid, username };
    res.status(201).json({ user, token: sign(user) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Username taken' });
    throw e;
  }
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL').get(username);
  if (!u || !bcrypt.compareSync(password || '', u.password))
    return res.status(401).json({ error: 'Invalid credentials' });
  res.json({ user: { id: u.id, username: u.username }, token: sign(u) });
});

/* Soft-delete my account (cascades: posts, comments, replies, notifications) */
router.delete('/me', auth, (req, res) => {
  softDelete('users', req.user.id);
  res.json({ deleted: true });
});

/* Restore a soft-deleted account with its credentials (restores everything the delete cascaded) */
router.post('/restore', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND deleted_at IS NOT NULL').get(username);
  if (!u || !bcrypt.compareSync(password || '', u.password))
    return res.status(401).json({ error: 'Invalid credentials' });
  restore('users', u.id);
  res.json({ restored: true, token: sign(u) });
});

module.exports = router;
