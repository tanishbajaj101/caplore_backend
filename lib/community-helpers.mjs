import { pool } from "../db/pool.mjs";
import { publicUrlForObjectKey } from "./s3.mjs";

export async function getAcceptedPeerIds(userId) {
  const result = await pool.query(
    `SELECT CASE WHEN user_low_id = $1 THEN user_high_id ELSE user_low_id END AS peer_id
     FROM connections
     WHERE status = 'accepted' AND (user_low_id = $1 OR user_high_id = $1)`,
    [userId],
  );
  return result.rows.map((row) => Number(row.peer_id));
}

export async function canViewPost(userId, postId) {
  const result = await pool.query(`SELECT author_id FROM posts WHERE id = $1 AND deleted_at IS NULL`, [postId]);
  const post = result.rows[0];
  return Boolean(post);
}

export function parsePositiveInt(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

// Shared SELECT / JOIN fragments so feed, bookmarks, and single-post
// responses all compute engagement counts the same way instead of drifting apart.
export const POST_SELECT_SQL = `
  p.id, p.body, p.category, p.created_at, p.edited_at, p.author_id,
  u.username AS author_username, u.name AS author_name,
  COALESCE(l.like_count, 0) AS like_count,
  COALESCE(cm.comment_count, 0) AS comment_count,
  COALESCE(sh.share_count, 0) AS share_count
`;

export const POST_JOIN_SQL = `
  FROM posts p
  JOIN app_users u ON u.id = p.author_id
  LEFT JOIN (SELECT post_id, COUNT(*) AS like_count FROM likes GROUP BY post_id) l ON l.post_id = p.id
  LEFT JOIN (SELECT post_id, COUNT(*) AS comment_count FROM comments GROUP BY post_id) cm ON cm.post_id = p.id
  LEFT JOIN (SELECT post_id, COUNT(*) AS share_count FROM shares GROUP BY post_id) sh ON sh.post_id = p.id
`;

export async function attachPostRelations(rows) {
  if (!rows.length) return [];

  const postIds = rows.map((row) => row.id);
  const [imagesResult, tagsResult, hashtagsResult] = await Promise.all([
    pool.query(
      `SELECT id, post_id, object_key
       FROM post_images
       WHERE post_id = ANY($1::bigint[])
       ORDER BY post_id, position ASC, id ASC`,
      [postIds],
    ),
    pool.query(
      `SELECT t.post_id, c.id AS company_id, c.symbol, c.name, c.sector
       FROM post_company_tags t
       JOIN companies c ON c.id = t.company_id
       WHERE t.post_id = ANY($1::bigint[])
       ORDER BY t.post_id, t.created_at ASC`,
      [postIds],
    ),
    pool.query(
      `SELECT ph.post_id, h.tag
       FROM post_hashtags ph
       JOIN hashtags h ON h.id = ph.hashtag_id
       WHERE ph.post_id = ANY($1::bigint[])
       ORDER BY ph.post_id, ph.created_at ASC`,
      [postIds],
    ),
  ]);

  const imagesByPost = new Map();
  for (const image of imagesResult.rows) {
    const key = String(image.post_id);
    const list = imagesByPost.get(key) ?? [];
    list.push({ id: Number(image.id), url: publicUrlForObjectKey(image.object_key) });
    imagesByPost.set(key, list);
  }

  const tagsByPost = new Map();
  for (const tag of tagsResult.rows) {
    const key = String(tag.post_id);
    const list = tagsByPost.get(key) ?? [];
    list.push({ id: Number(tag.company_id), symbol: tag.symbol, name: tag.name, sector: tag.sector });
    tagsByPost.set(key, list);
  }

  const hashtagsByPost = new Map();
  for (const row of hashtagsResult.rows) {
    const key = String(row.post_id);
    const list = hashtagsByPost.get(key) ?? [];
    list.push(row.tag);
    hashtagsByPost.set(key, list);
  }

  return rows.map((row) => ({
    id: Number(row.id),
    authorUsername: row.author_username,
    authorName: row.author_name,
    body: row.body,
    category: row.category,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    images: imagesByPost.get(String(row.id)) ?? [],
    likeCount: Number(row.like_count),
    commentCount: Number(row.comment_count),
    shareCount: Number(row.share_count),
    likedByMe: Boolean(row.liked_by_me),
    sharedByMe: Boolean(row.shared_by_me),
    bookmarkedByMe: Boolean(row.bookmarked_by_me),
    taggedCompanies: tagsByPost.get(String(row.id)) ?? [],
    hashtags: hashtagsByPost.get(String(row.id)) ?? [],
  }));
}

// A post can @mention any number of companies; these tags are how posts get
// linked to and later searched by company.
export async function replacePostCompanyTags(client, postId, companyIds) {
  await client.query(`DELETE FROM post_company_tags WHERE post_id = $1`, [postId]);
  for (const companyId of companyIds) {
    await client.query(
      `INSERT INTO post_company_tags (post_id, company_id) VALUES ($1, $2) ON CONFLICT (post_id, company_id) DO NOTHING`,
      [postId, companyId],
    );
  }
}

export async function validCompanyIds(companyIds) {
  if (!companyIds.length) return [];
  const result = await pool.query(`SELECT id FROM companies WHERE id = ANY($1::bigint[])`, [companyIds]);
  return result.rows.map((row) => Number(row.id));
}

const HASHTAG_PATTERN = /#([A-Za-z0-9_]{1,50})/g;
const MAX_HASHTAGS_PER_POST = 20;

// Hashtags aren't picked by the author — they're detected automatically from
// whatever #tags show up in the post body, so the stored set always mirrors
// what the text actually contains.
export function extractHashtags(text) {
  const seen = new Set();
  const tags = [];
  for (const match of String(text ?? "").matchAll(HASHTAG_PATTERN)) {
    const tag = match[1].toLowerCase();
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
      if (tags.length >= MAX_HASHTAGS_PER_POST) break;
    }
  }
  return tags;
}

export async function replacePostHashtags(client, postId, tags) {
  await client.query(`DELETE FROM post_hashtags WHERE post_id = $1`, [postId]);
  for (const tag of tags) {
    const upsertResult = await client.query(
      `INSERT INTO hashtags (tag) VALUES ($1) ON CONFLICT (tag) DO UPDATE SET tag = EXCLUDED.tag RETURNING id`,
      [tag],
    );
    const hashtagId = upsertResult.rows[0].id;
    await client.query(
      `INSERT INTO post_hashtags (post_id, hashtag_id) VALUES ($1, $2) ON CONFLICT (post_id, hashtag_id) DO NOTHING`,
      [postId, hashtagId],
    );
  }
}

export function formatCategoryLabel(category) {
  const map = {
    deal_insight: "Deal Insight",
    market_update: "Market Update",
    question: "Question",
    pre_ipo: "Pre-IPO",
    listings: "Listings",
    tax_legal: "Tax & Legal",
  };
  if (map[category]) return map[category];
  return category
    ? category
        .split("_")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
    : "General";
}

