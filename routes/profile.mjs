import { Router } from "express";
import { pool } from "../db/pool.mjs";
import { requireAuth } from "../middleware/auth.mjs";
import { parseProfileUpdate } from "../lib/validation.mjs";

export const profileRouter = Router();

function formatMemberSinceDate(dateString) {
  if (!dateString) return "Recently";
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return "Recently";
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

async function fetchProfileByUsername(username) {
  const result = await pool.query(
    `SELECT u.id, u.username, u.name, u.headline, u.firm, u.bio, u.location, u.role_category, u.created_at,
            (SELECT COUNT(*)::int FROM posts WHERE author_id = u.id AND deleted_at IS NULL) AS post_count,
            (SELECT COUNT(*)::int FROM connections
             WHERE status = 'accepted' AND (user_low_id = u.id OR user_high_id = u.id)) AS connection_count
     FROM app_users u
     WHERE u.username = $1`,
    [username],
  );
  return result.rows[0] || null;
}

function formatProfile(user) {
  return {
    id: Number(user.id),
    username: user.username,
    name: user.name,
    headline: user.headline || "HNI Investor",
    firm: user.firm || "",
    bio: user.bio || "",
    location: user.location || "Pune",
    roleCategory: user.role_category || "Family Offices",
    memberSince: formatMemberSinceDate(user.created_at),
    postCount: Number(user.post_count) || 0,
    connectionCount: Number(user.connection_count) || 0,
  };
}

profileRouter.get("/profile/:username", async (request, response) => {
  const username = typeof request.params.username === "string" ? request.params.username.trim() : "";

  if (!username) {
    return response.status(400).json({ error: "Username is required." });
  }

  try {
    const user = await fetchProfileByUsername(username);
    if (!user) {
      return response.status(404).json({ error: "User not found." });
    }

    return response.json({ success: true, profile: formatProfile(user) });
  } catch (error) {
    console.error("Could not load profile", error);
    return response.status(500).json({ error: "Could not load profile." });
  }
});

profileRouter.put("/profile/:username", requireAuth, async (request, response) => {
  const username = typeof request.params.username === "string" ? request.params.username.trim() : "";

  if (!username) {
    return response.status(400).json({ error: "Username is required." });
  }

  if (username.toLowerCase() !== String(request.username || "").toLowerCase()) {
    return response.status(403).json({ error: "You can only edit your own profile." });
  }

  const parsed = parseProfileUpdate(request.body ?? {});
  if (parsed.error) {
    return response.status(400).json({ error: parsed.error });
  }

  const { headline, firm, bio, roleCategory, location } = parsed.value;

  try {
    const updateResult = await pool.query(
      `UPDATE app_users
       SET headline = $1, firm = $2, bio = $3, role_category = $4, location = $5
       WHERE id = $6
       RETURNING id`,
      [headline || null, firm || null, bio || null, roleCategory, location || null, request.userId],
    );

    if (!updateResult.rows[0]) {
      return response.status(404).json({ error: "User not found." });
    }

    const user = await fetchProfileByUsername(username);
    return response.json({ success: true, profile: formatProfile(user) });
  } catch (error) {
    console.error("Could not update profile", error);
    return response.status(500).json({ error: "Could not update profile." });
  }
});
