import { Router } from "express";
import { pool } from "../db/pool.mjs";
import { requireAuth } from "../middleware/auth.mjs";
import { verifyToken } from "../lib/jwt.mjs";
import { addSseClient, removeSseClient, sendToUser } from "../lib/sse-manager.mjs";

export const notificationsRouter = Router();

/**
 * SSE Middleware that supports auth via Bearer header or '?token=' query parameter.
 */
function sseAuth(request, response, next) {
  let token = "";
  const authHeader = request.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else if (typeof request.query.token === "string") {
    token = request.query.token.trim();
  }

  if (!token) {
    return response.status(401).json({ error: "Missing authorization token." });
  }

  try {
    const payload = verifyToken(token);
    const userId = Number(payload?.sub || payload?.id);
    if (!userId) {
      return response.status(401).json({ error: "Invalid or expired token." });
    }

    request.userId = userId;
    request.username = payload.username;
    next();
  } catch {
    return response.status(401).json({ error: "Invalid or expired token." });
  }
}

/**
 * GET /api/community/notifications/stream
 * Persistent Server-Sent Events (SSE) stream for real-time notification delivery.
 */
notificationsRouter.get("/notifications/stream", sseAuth, async (request, response) => {
  const userId = request.userId;

  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  response.flushHeaders();

  addSseClient(userId, response);

  // Send initial connection state and unread count
  try {
    const unreadResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
      [userId],
    );
    const unreadCount = Number(unreadResult.rows[0]?.count) || 0;

    response.write(`event: connected\ndata: ${JSON.stringify({ status: "connected", unreadCount })}\n\n`);
  } catch (err) {
    console.error("Failed sending initial SSE state:", err);
  }

  request.on("close", () => {
    removeSseClient(userId, response);
  });
});

/**
 * GET /api/community/notifications
 * Fetch paginated notifications for current user (newest first).
 */
notificationsRouter.get("/notifications", requireAuth, async (request, response) => {
  const userId = request.userId;
  const limit = Math.min(Math.max(Number(request.query.limit) || 20, 1), 50);
  const beforeId = request.query.before ? Number(request.query.before) : null;

  try {
    let query = `
      SELECT n.id, n.type, n.post_id, n.comment_id, n.connection_id, n.metadata,
             n.is_read, n.created_at,
             u.id AS actor_id, u.username AS actor_username, u.name AS actor_name, u.headline AS actor_headline
      FROM notifications n
      JOIN app_users u ON u.id = n.actor_id
      WHERE n.user_id = $1
    `;
    const params = [userId];

    if (beforeId) {
      params.push(beforeId);
      query += ` AND n.id < $${params.length}`;
    }

    params.push(limit + 1);
    query += ` ORDER BY n.created_at DESC, n.id DESC LIMIT $${params.length}`;

    const result = await pool.query(query, params);

    const hasMore = result.rows.length > limit;
    const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

    const unreadResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
      [userId],
    );
    const unreadCount = Number(unreadResult.rows[0]?.count) || 0;

    const notifications = rows.map((r) => ({
      id: Number(r.id),
      type: r.type,
      postId: r.post_id ? Number(r.post_id) : null,
      commentId: r.comment_id ? Number(r.comment_id) : null,
      connectionId: r.connection_id ? Number(r.connection_id) : null,
      metadata: r.metadata || {},
      isRead: r.is_read,
      createdAt: r.created_at,
      actor: {
        id: Number(r.actor_id),
        username: r.actor_username,
        name: r.actor_name,
        headline: r.actor_headline || "",
      },
    }));

    const nextCursor = hasMore && notifications.length > 0 ? notifications[notifications.length - 1].id : null;

    return response.json({
      success: true,
      notifications,
      unreadCount,
      hasMore,
      nextCursor,
    });
  } catch (error) {
    console.error("Could not fetch notifications", error);
    return response.status(500).json({ error: "Could not load notifications." });
  }
});

/**
 * POST /api/community/notifications/:id/read
 * Mark a single notification as read.
 */
notificationsRouter.post("/notifications/:id/read", requireAuth, async (request, response) => {
  const notificationId = Number(request.params.id);
  if (!notificationId) {
    return response.status(400).json({ error: "Invalid notification ID." });
  }

  try {
    await pool.query(
      `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2`,
      [notificationId, request.userId],
    );

    const unreadResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND is_read = FALSE`,
      [request.userId],
    );
    const unreadCount = Number(unreadResult.rows[0]?.count) || 0;

    sendToUser(request.userId, "unread_count", { unreadCount });

    return response.json({ success: true, notificationId, unreadCount });
  } catch (error) {
    console.error("Could not mark notification as read", error);
    return response.status(500).json({ error: "Could not update notification." });
  }
});

/**
 * POST /api/community/notifications/read-all
 * Mark all notifications as read for the current user.
 */
notificationsRouter.post("/notifications/read-all", requireAuth, async (request, response) => {
  try {
    await pool.query(
      `UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND is_read = FALSE`,
      [request.userId],
    );

    sendToUser(request.userId, "unread_count", { unreadCount: 0 });

    return response.json({ success: true, unreadCount: 0 });
  } catch (error) {
    console.error("Could not mark all notifications as read", error);
    return response.status(500).json({ error: "Could not update notifications." });
  }
});
