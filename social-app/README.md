# Social App – Comments/Replies, Notifications & Soft-Delete (Node.js + Express + SQLite)

Standalone project.

## Run
```
npm install
npm start      # http://localhost:3000
npm test       # end-to-end tests (comments, notifications, soft-delete, restore)
```

## Soft-Delete (src/softDelete.js)
Every table (users, posts, comments, notifications) has `deleted_at` (NULL = alive).
The API never removes rows; it calls `softDelete(table, id)` / `restore(table, id)`.

- **Hooks** per table: `beforeDelete`, `afterDelete`, `beforeRestore`, `afterRestore` (`addHook(event, table, fn)`).
- **Cascade map** (parent -> children), all stamped with the SAME `deleted_at`:
  - user -> posts, comments, notifications (as recipient or sender)
  - post -> comments
  - comment -> replies (recursive) + its notifications  (= "auto-delete notification if comment is deleted")
- **Restore** brings back only children deleted by that same cascade (same timestamp).
  `beforeRestore` hooks block restoring a row whose parent is still deleted (HTTP 409).
- Every read query filters `deleted_at IS NULL`; soft-deleted users' tokens stop working.

## API (write routes need `Authorization: Bearer <token>`)
**Auth / Users**: `POST /api/auth/register`, `POST /api/auth/login`,
`DELETE /api/auth/me` (soft-delete account), `POST /api/auth/restore {username,password}`

**Posts**: `GET /api/posts`, `GET /api/posts/:id`, `POST /api/posts`, `PUT /api/posts/:id` (owner),
`DELETE /api/posts/:id` (owner, soft), `POST /api/posts/:id/restore`, `GET /api/posts/trash/mine`

**Comments & Replies**
| Op | Route | Rule |
|---|---|---|
| Create | `POST /api/comments {post_id, content, parent_id?}` | parent_id optional (= reply) |
| Read | `GET /api/comments/post/:postId` | main comments (parent_id IS NULL) + nested replies |
| Update | `PUT /api/comments/:id {content}` | owner only |
| Delete (soft) | `DELETE /api/comments/:id` | comment owner or post owner; cascades replies + notifications |
| Restore / Trash | `POST /api/comments/:id/restore`, `GET /api/comments/trash/mine` | comment owner or post owner |

**Notifications**
| Op | Route | Rule |
|---|---|---|
| Create | automatic on comment/reply | only if sender != recipient. Comment -> post owner, Reply -> parent comment owner |
| Read | `GET /api/notifications` | `unseen_count` (is_seen = 0) + list |
| Seen (one) | `PUT /api/notifications/:id/seen` | on click |
| Seen (all) | `PUT /api/notifications/seen-all` | |
| Delete (soft) | `DELETE /api/notifications/:id` | recipient; also auto soft-deleted with its comment |
| Restore / Trash | `POST /api/notifications/:id/restore`, `GET /api/notifications/trash` | recipient |
