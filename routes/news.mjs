import { Router } from "express";
import { pool } from "../db/pool.mjs";

export const newsRouter = Router();

newsRouter.get("/news/briefs", async (req, res) => {
  try {
    const { category, limit = 20, order = 'DESC' } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const sortOrder = String(order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    let query = `
      SELECT 
        b.article_id, b.category, b.heading, b.sentiment, b.summary, b.impact, b.detailed_brief, b.created_at,
        a.title as original_title, a.link as original_link, a.published_date
      FROM ai_daily_briefs b
      JOIN articles a ON b.article_id = a._id
    `;
    const params = [];

    if (category && typeof category === 'string') {
      query += ` WHERE b.category = $1`;
      params.push(category);
    }

    query += ` ORDER BY b.created_at ${sortOrder} LIMIT $${params.length + 1}`;
    params.push(parsedLimit);

    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (error) {
    console.error("Error fetching news briefs:", error);
    return res.status(500).json({ error: "Failed to fetch news briefs" });
  }
});
