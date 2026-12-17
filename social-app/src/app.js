const express = require('express');
const app = express();
app.use(express.json());

app.use('/api/auth', require('./routes/auth'));
app.use('/api/posts', require('./routes/posts'));
app.use('/api/comments', require('./routes/comments'));
app.use('/api/notifications', require('./routes/notifications'));

app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message }); // e.g. restore conflicts
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
