const router = require('express').Router();
const db = require('../db');
const { auth } = require('../middleware/auth');
const { softDelete, restore } = require('../softDelete');

router.use(auth);

/* READ: notifications + unseen count (alive only) */
router.get('/', (req, res) => {
  const notifications = db.prepare(
    `SELECT n.*, u.username AS sender_username
     FROM notifications n JOIN users u ON u.id = n.sender_id
     WHERE n.recipient_id = ? AND n.deleted_at IS NULL ORDER BY n.id DESC`
  ).all(req.user.id);
  const { c } = db.prepare(
    'SELECT COUNT(*) AS c FROM notifications WHERE recipient_id = ? AND is_seen = 0 AND deleted_at IS NULL'
  ).get(req.user.id);
  res.json({ unseen_count: c, notifications });
});

/* my soft-deleted notifications */
router.get('/trash', (req, res) => {
  res.json(db.prepare(
    'SELECT * FROM notifications WHERE recipient_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC'
  ).all(req.user.id));
});

/* UPDATE: mark ALL as seen */
router.put('/seen-all', (req, res) => {
  const info = db.prepare(
    'UPDATE notifications SET is_seen = 1 WHERE recipient_id = ? AND is_seen = 0 AND deleted_at IS NULL'
  ).run(req.user.id);
  res.json({ updated: info.changes });
});

/* UPDATE: mark ONE as seen (on click) */
router.put('/:id/seen', (req, res) => {
  const info = db.prepare(
    'UPDATE notifications SET is_seen = 1 WHERE id = ? AND recipient_id = ? AND deleted_at IS NULL'
  ).run(req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Notification not found' });
  res.json({ updated: 1 });
});

/* SOFT DELETE: manual delete by its recipient */
router.delete('/:id', (req, res) => {
  const n = db.prepare(
    'SELECT id FROM notifications WHERE id = ? AND recipient_id = ? AND deleted_at IS NULL'
  ).get(req.params.id, req.user.id);
  if (!n) return res.status(404).json({ error: 'Notification not found' });
  softDelete('notifications', n.id);
  res.json({ deleted: true });
});

router.post('/:id/restore', (req, res) => {
  const n = db.prepare(
    'SELECT id FROM notifications WHERE id = ? AND recipient_id = ? AND deleted_at IS NOT NULL'
  ).get(req.params.id, req.user.id);
  if (!n) return res.status(404).json({ error: 'Deleted notification not found' });
  restore('notifications', n.id);
  res.json({ restored: true });
});

module.exports = router;
