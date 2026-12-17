const jwt = require('jsonwebtoken');
const db = require('../db');
const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

function sign(user) {
  return jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: '7d' });
}

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  let payload;
  try { payload = jwt.verify(token, SECRET); }
  catch { return res.status(401).json({ error: 'Invalid token' }); }
  // soft-deleted accounts can no longer use their token
  const u = db.prepare('SELECT id, username FROM users WHERE id = ? AND deleted_at IS NULL').get(payload.id);
  if (!u) return res.status(401).json({ error: 'Account not found or deleted' });
  req.user = u;
  next();
}

module.exports = { auth, sign };
