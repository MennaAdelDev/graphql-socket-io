const router = require('express').Router();
const db = require('../db');
const { auth } = require('../middleware/auth');
const { softDelete, restore } = require('../softDelete');

const getPost = (id) => db.prepare('SELECT * FROM posts WHERE id = ? AND deleted_at IS NULL').get(id);

router.get('/', (req, res) => {
  res.json(db.prepare(
    `SELECT p.*, u.username FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL ORDER BY p.id DESC`).all());
});

router.post('/', auth, (req, res) => {
  const { content } = req.body || {};
  if (!content || !content.trim()) return res.status(400).json({ error: 'content required' });
  const info = db.prepare('INSERT INTO posts (user_id, content) VALUES (?, ?)').run(req.user.id, content.trim());
  res.status(201).json(db.prepare('SELECT * FROM posts WHERE id = ?').get(info.lastInsertRowid));
});

/* my soft-deleted posts (declared before /:id) */
router.get('/trash/mine', auth, (req, res) => {
  res.json(db.prepare(
    'SELECT * FROM posts WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC'
  ).all(req.user.id));
});

router.get('/:id', (req, res) => {
  const p = getPost(req.params.id);
  if (!p) return res.status(404).json({ error: 'Post not found' });
  res.json(p);
});

router.put('/:id', auth, (req, res) => {
  const p = getPost(req.params.id);
  if (!p) return res.status(404).json({ error: 'Post not found' });
  if (p.user_id !== req.user.id) return res.status(403).json({ error: 'Only the owner can edit' });
  const { content } = req.body || {};
  if (!content || !content.trim()) return res.status(400).json({ error: 'content required' });
  db.prepare('UPDATE posts SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(content.trim(), p.id);
  res.json(getPost(p.id));
});

/* Soft delete: cascades to comments, replies and their notifications */
router.delete('/:id', auth, (req, res) => {
  const p = getPost(req.params.id);
  if (!p) return res.status(404).json({ error: 'Post not found' });
  if (p.user_id !== req.user.id) return res.status(403).json({ error: 'Only the owner can delete' });
  softDelete('posts', p.id);
  res.json({ deleted: true });
});

router.post('/:id/restore', auth, (req, res) => {
  const p = db.prepare('SELECT * FROM posts WHERE id = ? AND deleted_at IS NOT NULL').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Deleted post not found' });
  if (p.user_id !== req.user.id) return res.status(403).json({ error: 'Only the owner can restore' });
  restore('posts', p.id);
  res.json({ restored: true });
});

module.exports = router;
