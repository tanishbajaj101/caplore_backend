import { Router } from "express";
import { pool } from "../db/pool.mjs";
import {
  canViewPost,
  parsePositiveInt,
  attachPostRelations,
  replacePostCompanyTags,
  validCompanyIds,
  extractHashtags,
  replacePostHashtags,
  POST_SELECT_SQL,
  POST_JOIN_SQL,
} from "../lib/community-helpers.mjs";
import { parsePostBody, parsePostUpdateBody, parseCommentBody } from "../lib/validation.mjs";
import {
  createNotification,
  extractMentionUsernames,
  resolveUsernamesToIds,
} from "../lib/notifications-service.mjs";

export const postsRouter = Router();

async function loadFormattedPost(postId, viewerId) {
  const result = await pool.query(
    `SELECT ${POST_SELECT_SQL},
            EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = $2) AS liked_by_me,
            EXISTS(SELECT 1 FROM shares WHERE post_id = p.id AND user_id = $2) AS shared_by_me,
            EXISTS(SELECT 1 FROM bookmarks WHERE post_id = p.id AND user_id = $2) AS bookmarked_by_me
     ${POST_JOIN_SQL}
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [postId, viewerId],
  );
  if (!result.rows.length) return null;
  const [post] = await attachPostRelations(result.rows);
  return post;
}

postsRouter.post("/posts", async (request, response) => {
  const parsed = parsePostBody(request.body ?? {});
  if (parsed.error) {
    return response.status(400).json({ error: parsed.error });
  }

  const ownedPrefix = `posts/${request.userId}/`;
  if (parsed.value.imageKeys.some((key) => !key.startsWith(ownedPrefix))) {
    return response.status(400).json({ error: "Invalid image selection." });
  }

  const existingCompanyIds = await validCompanyIds(parsed.value.taggedCompanyIds);
  if (parsed.value.taggedCompanyIds.some((id) => !existingCompanyIds.includes(id))) {
    return response.status(400).json({ error: "One or more tagged companies could not be found." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const postResult = await client.query(
      `INSERT INTO posts (author_id, body, category) VALUES ($1, $2, $3) RETURNING id`,
      [request.userId, parsed.value.body, parsed.value.category],
    );
    const postId = postResult.rows[0].id;

    for (const [index, objectKey] of parsed.value.imageKeys.entries()) {
      await client.query(
        `INSERT INTO post_images (post_id, object_key, position) VALUES ($1, $2, $3)`,
        [postId, objectKey, index],
      );
    }

    if (existingCompanyIds.length) {
      await replacePostCompanyTags(client, postId, existingCompanyIds);
    }

    const hashtags = extractHashtags(parsed.value.body);
    if (hashtags.length) {
      await replacePostHashtags(client, postId, hashtags);
    }

    await client.query("COMMIT");

    // Asynchronously dispatch mention notifications
    const mentions = extractMentionUsernames(parsed.value.body);
    if (mentions.length) {
      resolveUsernamesToIds(mentions).then((userIds) => {
        for (const targetId of userIds) {
          void createNotification({
            userId: targetId,
            actorId: request.userId,
            type: "mention",
            postId,
            metadata: { snippet: parsed.value.body.slice(0, 100) },
          });
        }
      }).catch((err) => console.error("Error dispatching post mention notifications:", err));
    }

    const post = await loadFormattedPost(postId, request.userId);
    return response.status(201).json({ success: true, post });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Could not create post", error);
    return response.status(500).json({ error: "Could not create the post." });
  } finally {
    client.release();
  }
});

postsRouter.patch("/posts/:id", async (request, response) => {
  const postId = parsePositiveInt(request.params.id);
  if (!postId) {
    return response.status(400).json({ error: "Invalid post id." });
  }

  const parsed = parsePostUpdateBody(request.body ?? {});
  if (parsed.error) {
    return response.status(400).json({ error: parsed.error });
  }

  try {
    const existingResult = await pool.query(`SELECT author_id, deleted_at FROM posts WHERE id = $1`, [postId]);
    const existing = existingResult.rows[0];
    if (!existing || existing.deleted_at !== null) {
      return response.status(404).json({ error: "Post not found." });
    }
    if (Number(existing.author_id) !== request.userId) {
      return response.status(403).json({ error: "You can only edit your own posts." });
    }

    const hasTaggedCompanyIds = Object.prototype.hasOwnProperty.call(parsed.value, "taggedCompanyIds");

    if (hasTaggedCompanyIds && parsed.value.taggedCompanyIds.length) {
      const found = await validCompanyIds(parsed.value.taggedCompanyIds);
      if (parsed.value.taggedCompanyIds.some((id) => !found.includes(id))) {
        return response.status(400).json({ error: "One or more tagged companies could not be found." });
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const setClauses = ["edited_at = NOW()"];
      const params = [];

      if (Object.prototype.hasOwnProperty.call(parsed.value, "body")) {
        params.push(parsed.value.body);
        setClauses.push(`body = $${params.length}`);
      }
      if (Object.prototype.hasOwnProperty.call(parsed.value, "category")) {
        params.push(parsed.value.category);
        setClauses.push(`category = $${params.length}`);
      }

      params.push(postId);
      await client.query(`UPDATE posts SET ${setClauses.join(", ")} WHERE id = $${params.length}`, params);

      if (hasTaggedCompanyIds) {
        await replacePostCompanyTags(client, postId, parsed.value.taggedCompanyIds);
      }

      if (Object.prototype.hasOwnProperty.call(parsed.value, "body")) {
        await replacePostHashtags(client, postId, extractHashtags(parsed.value.body));
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const post = await loadFormattedPost(postId, request.userId);
    return response.json({ success: true, post });
  } catch (error) {
    console.error("Could not update post", error);
    return response.status(500).json({ error: "Could not update the post." });
  }
});

postsRouter.delete("/posts/:id", async (request, response) => {
  const postId = parsePositiveInt(request.params.id);
  if (!postId) {
    return response.status(400).json({ error: "Invalid post id." });
  }

  try {
    const existingResult = await pool.query(`SELECT author_id, deleted_at FROM posts WHERE id = $1`, [postId]);
    const existing = existingResult.rows[0];
    if (!existing || existing.deleted_at !== null) {
      return response.status(404).json({ error: "Post not found." });
    }
    if (Number(existing.author_id) !== request.userId) {
      return response.status(403).json({ error: "You can only delete your own posts." });
    }

    // Soft delete: comments and likes stay in place (no FK cascade is
    // triggered), the post is just hidden from the feed going forward.
    await pool.query(`UPDATE posts SET deleted_at = NOW() WHERE id = $1`, [postId]);

    return response.json({ success: true, deleted: true, postId });
  } catch (error) {
    console.error("Could not delete post", error);
    return response.status(500).json({ error: "Could not delete the post." });
  }
});

postsRouter.post("/posts/:id/like", async (request, response) => {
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
      `INSERT INTO likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT (post_id, user_id) DO NOTHING RETURNING id`,
      [postId, request.userId],
    );

    let liked;
    if (insertResult.rows.length) {
      liked = true;
    } else {
      await pool.query(`DELETE FROM likes WHERE post_id = $1 AND user_id = $2`, [postId, request.userId]);
      liked = false;
    }

    const countResult = await pool.query(`SELECT COUNT(*)::int AS count FROM likes WHERE post_id = $1`, [postId]);

    // If liked, notify post author
    if (liked) {
      pool.query(`SELECT author_id, body FROM posts WHERE id = $1`, [postId]).then((pRes) => {
        if (pRes.rows.length) {
          const authorId = Number(pRes.rows[0].author_id);
          void createNotification({
            userId: authorId,
            actorId: request.userId,
            type: "acknowledge",
            postId,
            metadata: { snippet: pRes.rows[0].body.slice(0, 80) },
          });
        }
      }).catch((err) => console.error("Error creating like notification:", err));
    }

    return response.json({ success: true, liked, likeCount: countResult.rows[0].count });
  } catch (error) {
    console.error("Could not toggle like", error);
    return response.status(500).json({ error: "Could not update like." });
  }
});

postsRouter.post("/posts/:id/share", async (request, response) => {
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
      `INSERT INTO shares (post_id, user_id) VALUES ($1, $2) ON CONFLICT (post_id, user_id) DO NOTHING RETURNING id`,
      [postId, request.userId],
    );

    let shared;
    if (insertResult.rows.length) {
      shared = true;
    } else {
      await pool.query(`DELETE FROM shares WHERE post_id = $1 AND user_id = $2`, [postId, request.userId]);
      shared = false;
    }

    const countResult = await pool.query(`SELECT COUNT(*)::int AS count FROM shares WHERE post_id = $1`, [postId]);

    return response.json({ success: true, shared, shareCount: countResult.rows[0].count });
  } catch (error) {
    console.error("Could not update share", error);
    return response.status(500).json({ error: "Could not update share." });
  }
});

postsRouter.post("/posts/:id/comments", async (request, response) => {
  const postId = parsePositiveInt(request.params.id);
  if (!postId) {
    return response.status(400).json({ error: "Invalid post id." });
  }

  const parsed = parseCommentBody(request.body ?? {});
  if (parsed.error) {
    return response.status(400).json({ error: parsed.error });
  }

  try {
    const visible = await canViewPost(request.userId, postId);
    if (!visible) {
      return response.status(404).json({ error: "Post not found." });
    }

    if (parsed.value.parentCommentId) {
      const parentResult = await pool.query(`SELECT id FROM comments WHERE id = $1 AND post_id = $2`, [
        parsed.value.parentCommentId,
        postId,
      ]);
      if (!parentResult.rows.length) {
        return response.status(400).json({ error: "Parent comment not found on this post." });
      }
    }

    const insertResult = await pool.query(
      `INSERT INTO comments (post_id, author_id, parent_comment_id, body) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
      [postId, request.userId, parsed.value.parentCommentId, parsed.value.body],
    );
    const commentId = Number(insertResult.rows[0].id);

    const userResult = await pool.query(
      `SELECT u.username, u.name
       FROM app_users u
       WHERE u.id = $1`,
      [request.userId]
    );

    // Notify post author and/or parent comment author
    pool.query(`SELECT author_id, body FROM posts WHERE id = $1`, [postId]).then(async (postRes) => {
      if (postRes.rows.length) {
        const postAuthorId = Number(postRes.rows[0].author_id);
        void createNotification({
          userId: postAuthorId,
          actorId: request.userId,
          type: "comment",
          postId,
          commentId,
          metadata: { snippet: parsed.value.body.slice(0, 100) },
        });

        if (parsed.value.parentCommentId) {
          const parentRes = await pool.query(`SELECT author_id FROM comments WHERE id = $1`, [parsed.value.parentCommentId]);
          if (parentRes.rows.length) {
            const parentAuthorId = Number(parentRes.rows[0].author_id);
            if (parentAuthorId !== postAuthorId) {
              void createNotification({
                userId: parentAuthorId,
                actorId: request.userId,
                type: "comment",
                postId,
                commentId,
                metadata: { snippet: parsed.value.body.slice(0, 100), isReply: true },
              });
            }
          }
        }
      }
    }).catch((err) => console.error("Error creating comment notification:", err));

    // Handle @mentions in comment body
    const commentMentions = extractMentionUsernames(parsed.value.body);
    if (commentMentions.length) {
      resolveUsernamesToIds(commentMentions).then((userIds) => {
        for (const mentionedId of userIds) {
          void createNotification({
            userId: mentionedId,
            actorId: request.userId,
            type: "mention",
            postId,
            commentId,
            metadata: { snippet: parsed.value.body.slice(0, 100) },
          });
        }
      }).catch((err) => console.error("Error creating comment mention notification:", err));
    }

    return response.status(201).json({
      success: true,
      comment: {
        id: commentId,
        parentCommentId: parsed.value.parentCommentId,
        authorUsername: request.username,
        authorName: userResult.rows[0]?.name ?? request.username,
        body: parsed.value.body,
        createdAt: insertResult.rows[0].created_at,
      },
    });
  } catch (error) {
    console.error("Could not create comment", error);
    return response.status(500).json({ error: "Could not add comment." });
  }
});

postsRouter.get("/posts/:id/comments", async (request, response) => {
  const postId = parsePositiveInt(request.params.id);
  if (!postId) {
    return response.status(400).json({ error: "Invalid post id." });
  }

  try {
    const visible = await canViewPost(request.userId, postId);
    if (!visible) {
      return response.status(404).json({ error: "Post not found." });
    }

    const result = await pool.query(
      `SELECT c.id, c.parent_comment_id, c.body, c.created_at, u.username, u.name
       FROM comments c
       JOIN app_users u ON u.id = c.author_id
       WHERE c.post_id = $1
       ORDER BY c.created_at ASC`,
      [postId],
    );

    return response.json({
      success: true,
      comments: result.rows.map((row) => ({
        id: Number(row.id),
        parentCommentId: row.parent_comment_id === null ? null : Number(row.parent_comment_id),
        authorUsername: row.username,
        authorName: row.name,
        body: row.body,
        createdAt: row.created_at,
      })),
    });
  } catch (error) {
    console.error("Could not load comments", error);
    return response.status(500).json({ error: "Could not load comments." });
  }
});
