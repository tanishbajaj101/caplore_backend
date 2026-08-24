import { Router } from "express";
import { pool } from "../db/pool.mjs";
import {
  canViewPost,
  getAcceptedPeerIds,
  parsePositiveInt,
  attachPostRelations,
  POST_SELECT_SQL,
  POST_JOIN_SQL,
} from "../lib/community-helpers.mjs";

export const bookmarksRouter = Router();

bookmarksRouter.post("/posts/:id/bookmark", async (request, response) => {
  const postId = parsePositiveInt(request.params.id);
  if (!postId) {
    return response.status(400).json({ error: "Invalid post id." });
  }

  try {
    const visible = await canViewPost(request.userId, postId);
    if (!visible) {
      return response.status(404).json({ error: "Post not found." });
    }

    const insertResult = await pool.query(
      `INSERT INTO bookmarks (post_id, user_id) VALUES ($1, $2) ON CONFLICT (post_id, user_id) DO NOTHING RETURNING id`,
      [postId, request.userId],
    );

    let bookmarked;
    if (insertResult.rows.length) {
      bookmarked = true;
    } else {
      await pool.query(`DELETE FROM bookmarks WHERE post_id = $1 AND user_id = $2`, [postId, request.userId]);
      bookmarked = false;
    }

    const countResult = await pool.query(`SELECT COUNT(*)::int AS count FROM bookmarks WHERE post_id = $1`, [postId]);

    return response.json({ success: true, bookmarked, bookmarkCount: countResult.rows[0].count });
  } catch (error) {
    console.error("Could not toggle bookmark", error);
    return response.status(500).json({ error: "Could not update bookmark." });
  }
});

bookmarksRouter.get("/bookmarks", async (request, response) => {
  const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 6, 1), 50);
  const before = typeof request.query.before === "string" ? request.query.before : null;

  try {
    const peerIds = await getAcceptedPeerIds(request.userId);
    const authorIds = [request.userId, ...peerIds];

    const result = await pool.query(
      `SELECT ${POST_SELECT_SQL}, b.created_at AS bookmarked_at,
              EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = $2) AS liked_by_me,
              EXISTS(SELECT 1 FROM shares WHERE post_id = p.id AND user_id = $2) AS shared_by_me
       ${POST_JOIN_SQL}
       JOIN bookmarks b ON b.post_id = p.id AND b.user_id = $2
       WHERE p.deleted_at IS NULL
         AND p.author_id = ANY($1::bigint[])
         AND ($3::timestamptz IS NULL OR b.created_at < $3::timestamptz)
       ORDER BY b.created_at DESC
       LIMIT $4`,
      [authorIds, request.userId, before, limit],
    );

    const posts = (await attachPostRelations(result.rows)).map((post, index) => ({
      ...post,
      bookmarkedAt: result.rows[index].bookmarked_at,
      bookmarkedByMe: true,
    }));
    const nextCursor = posts.length === limit ? posts[posts.length - 1].bookmarkedAt : null;

    return response.json({ success: true, posts, nextCursor });
  } catch (error) {
    console.error("Could not load bookmarks", error);
    return response.status(500).json({ error: "Could not load bookmarks." });
  }
});
