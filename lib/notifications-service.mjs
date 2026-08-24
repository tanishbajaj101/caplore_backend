import { pool } from "../db/pool.mjs";
import { sendToUser } from "./sse-manager.mjs";

/**
 * Extract distinct usernames mentioned with '@' from text.
 * @param {string} text
 * @returns {string[]}
 */
export function extractMentionUsernames(text) {
  if (typeof text !== "string" || !text) return [];
  const matches = text.match(/@([a-zA-Z0-9._-]+)/g);
  if (!matches) return [];
  const usernames = matches.map((m) => m.slice(1).toLowerCase());
  return [...new Set(usernames)];
}

/**
 * Find user IDs from a list of usernames.
 * @param {string[]} usernames
 * @returns {Promise<number[]>}
 */
export async function resolveUsernamesToIds(usernames) {
  if (!usernames.length) return [];
  const result = await pool.query(
    `SELECT id FROM app_users WHERE LOWER(username) = ANY($1::text[])`,
    [usernames],
  );
  return result.rows.map((r) => Number(r.id));
}

/**
 * Create a persistent notification in DB and push over SSE in real time.
 * @param {object} params
 * @param {number} params.userId - Recipient user ID
 * @param {number} params.actorId - User ID who triggered the action
 * @param {'comment'|'acknowledge'|'connection_request'|'connection_accepted'|'mention'} params.type
 * @param {number} [params.postId]
 * @param {number} [params.commentId]
 * @param {number} [params.connectionId]
 * @param {object} [params.metadata]
 */
export async function createNotification({
  userId,
  actorId,
  type,
  postId = null,
  commentId = null,
  connectionId = null,
  metadata = {},
}) {
  const targetUserId = Number(userId);
  const triggerActorId = Number(actorId);

  // Do not send notifications for self-actions
  if (!targetUserId || !triggerActorId || targetUserId === triggerActorId) {
    return null;
  }

  try {
    const insertResult = await pool.query(
      `INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, connection_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, created_at, is_read`,
      [
        targetUserId,
        triggerActorId,
        type,
        postId ? Number(postId) : null,
        commentId ? Number(commentId) : null,
        connectionId ? Number(connectionId) : null,
        JSON.stringify(metadata || {}),
      ],
    );

    const inserted = insertResult.rows[0];

    // Fetch actor details
    const actorResult = await pool.query(
      `SELECT username, name, headline FROM app_users WHERE id = $1`,
      [triggerActorId],
    );
    const actor = actorResult.rows[0] || { username: "unknown", name: "Investor", headline: "" };

    // Fetch total unread count for recipient
    const unreadResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
      [targetUserId],
    );
    const unreadCount = Number(unreadResult.rows[0]?.count) || 1;

    const formattedNotification = {
      id: Number(inserted.id),
      userId: targetUserId,
      type,
      postId: postId ? Number(postId) : null,
      commentId: commentId ? Number(commentId) : null,
      connectionId: connectionId ? Number(connectionId) : null,
      metadata: metadata || {},
      isRead: inserted.is_read,
      createdAt: inserted.created_at,
      actor: {
        id: triggerActorId,
        username: actor.username,
        name: actor.name,
        headline: actor.headline || "",
      },
    };

    // Push live over SSE if user has an active connection
    sendToUser(targetUserId, "notification", {
      notification: formattedNotification,
      unreadCount,
    });

    return formattedNotification;
  } catch (error) {
    console.error("Failed to create notification:", error);
    return null;
  }
}
