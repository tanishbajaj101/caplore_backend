import { Router } from "express";
import { pool } from "../db/pool.mjs";
import {
  getAcceptedPeerIds,
  attachPostRelations,
  POST_SELECT_SQL,
  POST_JOIN_SQL,
  parsePositiveInt,
  formatCategoryLabel,
} from "../lib/community-helpers.mjs";

export const feedRouter = Router();

const VALID_CATEGORIES = ["deal_insight", "market_update", "question"];

feedRouter.get("/feed", async (request, response) => {
  const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 6, 1), 50);
  const before = typeof request.query.before === "string" ? request.query.before : null;
  const category = typeof request.query.category === "string" ? request.query.category.trim() : null;
  const companyId = typeof request.query.company === "string" ? parsePositiveInt(request.query.company) : null;
  const hashtag =
    typeof request.query.hashtag === "string"
      ? request.query.hashtag.trim().replace(/^#/, "").toLowerCase() || null
      : null;

  if (category && !VALID_CATEGORIES.includes(category)) {
    return response.status(400).json({ error: "Invalid category filter." });
  }
  if (request.query.company && !companyId) {
    return response.status(400).json({ error: "Invalid company filter." });
  }
  if (hashtag && !/^[a-z0-9_]{1,50}$/.test(hashtag)) {
    return response.status(400).json({ error: "Invalid hashtag filter." });
  }

  try {
    const peerIds = await getAcceptedPeerIds(request.userId);
    const authorIds = [request.userId, ...peerIds];

    let query = `
      SELECT ${POST_SELECT_SQL},
              EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = $2) AS liked_by_me,
              EXISTS(SELECT 1 FROM shares WHERE post_id = p.id AND user_id = $2) AS shared_by_me,
              EXISTS(SELECT 1 FROM bookmarks WHERE post_id = p.id AND user_id = $2) AS bookmarked_by_me
       ${POST_JOIN_SQL}
       WHERE p.deleted_at IS NULL
         AND p.author_id = ANY($1::bigint[])
         AND ($3::timestamptz IS NULL OR p.created_at < $3::timestamptz)
    `;

    const params = [authorIds, request.userId, before];

    if (category) {
      params.push(category);
      query += ` AND p.category = $${params.length}`;
    }

    if (companyId) {
      params.push(companyId);
      query += ` AND EXISTS(SELECT 1 FROM post_company_tags t WHERE t.post_id = p.id AND t.company_id = $${params.length})`;
    }

    if (hashtag) {
      params.push(hashtag);
      query += ` AND EXISTS(SELECT 1 FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = p.id AND h.tag = $${params.length})`;
    }

    params.push(limit);
    query += ` ORDER BY p.created_at DESC LIMIT $${params.length}`;

    const result = await pool.query(query, params);

    const posts = await attachPostRelations(result.rows);
    const nextCursor = posts.length === limit ? posts[posts.length - 1].createdAt : null;

    return response.json({ success: true, posts, nextCursor });
  } catch (error) {
    console.error("Could not load feed", error);
    return response.status(500).json({ error: "Could not load the feed." });
  }
});

feedRouter.get(["/trending-hashtags", "/hashtags/trending"], async (request, response) => {
  try {
    const days = Math.min(Math.max(Number.parseInt(request.query.days, 10) || 7, 1), 30);
    const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 20, 1), 100);
    const category = typeof request.query.category === "string" ? request.query.category.trim() : null;

    if (category && !VALID_CATEGORIES.includes(category)) {
      return response.status(400).json({ error: "Invalid category filter." });
    }

    const peerIds = await getAcceptedPeerIds(request.userId);
    const authorIds = [request.userId, ...peerIds];

    let query = `
      SELECT 
        h.tag,
        p.category,
        COUNT(DISTINCT p.id)::int AS post_count
      FROM post_hashtags ph
      JOIN posts p ON p.id = ph.post_id
      JOIN hashtags h ON h.id = ph.hashtag_id
      WHERE p.deleted_at IS NULL
        AND p.author_id = ANY($1::bigint[])
        AND p.created_at >= NOW() - ($2 || ' days')::INTERVAL
    `;

    const params = [authorIds, days];

    if (category) {
      params.push(category);
      query += ` AND p.category = $${params.length}`;
    }

    params.push(limit);
    query += `
      GROUP BY p.category, h.tag
      ORDER BY post_count DESC, h.tag ASC
      LIMIT $${params.length}
    `;

    const result = await pool.query(query, params);

    const trending = result.rows.map((row, index) => ({
      rank: index + 1,
      tag: row.tag,
      hashtag: `#${row.tag}`,
      category: row.category,
      categoryLabel: formatCategoryLabel(row.category),
      postCount: row.post_count,
    }));

    // Group ranked hashtags under category
    const groupedMap = new Map();
    for (const item of trending) {
      const catKey = item.category || "question";
      if (!groupedMap.has(catKey)) {
        groupedMap.set(catKey, {
          category: catKey,
          label: item.categoryLabel,
          hashtags: [],
        });
      }
      groupedMap.get(catKey).hashtags.push({
        rank: groupedMap.get(catKey).hashtags.length + 1,
        tag: item.tag,
        hashtag: item.hashtag,
        postCount: item.postCount,
      });
    }

    const categories = Array.from(groupedMap.values());

    return response.json({
      success: true,
      timeframeDays: days,
      trending,
      categories,
    });
  } catch (error) {
    console.error("Could not fetch trending hashtags", error);
    return response.status(500).json({ error: "Could not fetch trending hashtags." });
  }
});

feedRouter.get(["/hashtags/suggest", "/hashtags/search"], async (request, response) => {
  try {
    const rawQ = typeof request.query.q === "string" ? request.query.q.trim() : "";
    const cleanTag = rawQ.replace(/^#/, "").toLowerCase();
    const limit = Math.min(Math.max(Number.parseInt(request.query.limit, 10) || 6, 1), 8);

    const peerIds = await getAcceptedPeerIds(request.userId);
    const authorIds = [request.userId, ...peerIds];

    let query = `
      SELECT 
        h.tag,
        COUNT(DISTINCT p.id)::int AS post_count
      FROM hashtags h
      JOIN post_hashtags ph ON ph.hashtag_id = h.id
      JOIN posts p ON p.id = ph.post_id
      WHERE p.deleted_at IS NULL
        AND p.author_id = ANY($1::bigint[])
    `;

    const params = [authorIds];

    if (cleanTag) {
      params.push(cleanTag);
      query += ` AND h.tag LIKE $${params.length} || '%'`;
    }

    params.push(limit);
    query += `
      GROUP BY h.id, h.tag
      ORDER BY post_count DESC, h.tag ASC
      LIMIT $${params.length}
    `;

    const result = await pool.query(query, params);

    const suggestions = result.rows.map((row) => ({
      tag: row.tag,
      hashtag: `#${row.tag}`,
      postCount: row.post_count,
    }));

    return response.json({
      success: true,
      suggestions,
    });
  } catch (error) {
    console.error("Could not fetch hashtag suggestions", error);
    return response.status(500).json({ error: "Could not fetch hashtag suggestions." });
  }
});


