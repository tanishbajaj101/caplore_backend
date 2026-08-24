import bcrypt from "bcryptjs";
import { pool } from "./pool.mjs";

const DUMMY_USERS = [
  {
    username: "alice.chen",
    name: "Alice Chen",
    email: "alice.chen@example.com",
    phoneNumber: "+14155550101",
    password: "Caplore123!",
    headline: "Managing Director · Alpha Meridian Capital",
    roleCategory: "Portfolio Managers",
    location: "San Francisco, CA",
    isVerified: true,
  },
  {
    username: "bob.martins",
    name: "Bob Martins",
    email: "bob.martins@example.com",
    phoneNumber: "+919845550102",
    password: "Caplore456!",
    headline: "Partner · Alpha Vantage Growth",
    roleCategory: "Portfolio Managers",
    location: "Mumbai, IN",
    isVerified: true,
  },
  {
    username: "carla.singh",
    name: "Carla Singh",
    email: "carla.singh@example.com",
    phoneNumber: "+442075550103",
    password: "Caplore789!",
    headline: "Principal · Singh Family Office",
    roleCategory: "Family Offices",
    location: "London, UK",
    isVerified: true,
  },
  {
    username: "yuvraj.singh",
    name: "Yuvraj Singh",
    email: "yuvraj.singh@example.com",
    phoneNumber: "+919876543210",
    password: "Caplore012!",
    headline: "Angel Investor & Founder",
    roleCategory: "Founders",
    location: "Bengaluru, IN",
    isVerified: true,
  },
];

async function seedDummyUsers() {
  for (const user of DUMMY_USERS) {
    const passwordHash = await bcrypt.hash(user.password, 10);

    await pool.query(
      `INSERT INTO app_users (username, name, email, phone_number, password_hash, headline, role_category, location, is_verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (username) DO UPDATE SET
         headline = EXCLUDED.headline,
         role_category = EXCLUDED.role_category,
         location = EXCLUDED.location,
         is_verified = EXCLUDED.is_verified`,
      [
        user.username,
        user.name,
        user.email,
        user.phoneNumber,
        passwordHash,
        user.headline,
        user.roleCategory,
        user.location,
        user.isVerified,
      ],
    );
  }
}

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS form_submissions (
      id BIGSERIAL PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      email VARCHAR(254) NOT NULL,
      phone VARCHAR(16) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_users (
      id BIGSERIAL PRIMARY KEY,
      username VARCHAR(40) UNIQUE NOT NULL,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(254) NOT NULL,
      phone_number VARCHAR(16) NOT NULL,
      password_hash TEXT NOT NULL,
      headline VARCHAR(160),
      role_category VARCHAR(60),
      location VARCHAR(80),
      is_verified BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS headline VARCHAR(160)`);
  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS role_category VARCHAR(60)`);
  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS location VARCHAR(80)`);
  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT TRUE`);
  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS firm VARCHAR(120)`);
  await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS bio VARCHAR(500)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS connections (
      id BIGSERIAL PRIMARY KEY,
      user_low_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      user_high_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      requester_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      responded_at TIMESTAMPTZ,
      CONSTRAINT connections_ordered_pair CHECK (user_low_id < user_high_id),
      CONSTRAINT connections_requester_in_pair CHECK (requester_id = user_low_id OR requester_id = user_high_id),
      CONSTRAINT connections_unique_pair UNIQUE (user_low_id, user_high_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_connections_user_low ON connections(user_low_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_connections_user_high ON connections(user_high_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_connections_status ON connections(status)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS posts (
      id BIGSERIAL PRIMARY KEY,
      author_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      category VARCHAR(20) NOT NULL DEFAULT 'question' CHECK (category IN ('deal_insight', 'market_update', 'question')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  try {
    await pool.query(`ALTER TABLE posts ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'question'`);
    await pool.query(`ALTER TABLE posts ADD CONSTRAINT posts_category_check CHECK (category IN ('deal_insight', 'market_update', 'question')) NOT VALID`);
  } catch {
    // Column or constraint already exists — safe to ignore
  }
  await pool.query(`ALTER TABLE posts ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE posts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts(author_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_posts_active_author_created ON posts(author_id, created_at DESC) WHERE deleted_at IS NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS post_images (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      object_key TEXT NOT NULL,
      position SMALLINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_images_post_id ON post_images(post_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS comments (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      author_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      parent_comment_id BIGINT REFERENCES comments(id) ON DELETE CASCADE,
      body VARCHAR(1200) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // CREATE TABLE IF NOT EXISTS above is a no-op on a table that already exists,
  // so this column has to be added separately for deployments that predate it.
  await pool.query(`ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_comment_id BIGINT REFERENCES comments(id) ON DELETE CASCADE`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_post_created ON comments(post_id, created_at ASC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_author_id ON comments(author_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_comments_parent_id ON comments(parent_comment_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS likes (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT likes_unique_post_user UNIQUE (post_id, user_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_likes_post_id ON likes(post_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_likes_user_id ON likes(user_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookmarks (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT bookmarks_unique_post_user UNIQUE (post_id, user_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON bookmarks(user_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_bookmarks_post_user ON bookmarks(post_id, user_id)`);

  // --- Companies Data Schema ---
  
  await pool.query(`
    CREATE TABLE IF NOT EXISTS companies (
      id BIGSERIAL PRIMARY KEY,
      symbol VARCHAR(50) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      sector VARCHAR(255),
      location VARCHAR(255),
      established_year VARCHAR(50),
      target_raise VARCHAR(50),
      minimum_ticket VARCHAR(50),
      timeline VARCHAR(50),
      opportunity_type VARCHAR(50),
      hero_description TEXT,
      overview_about TEXT,
      investment_summary TEXT,
      score INT,
      risk VARCHAR(50),
      color VARCHAR(50),
      teaser TEXT,
      investment_amount_default VARCHAR(50),
      investment_minimum_note VARCHAR(255),
      investment_investor_initials TEXT,
      investment_interested_investors INT,
      raise_raised VARCHAR(50),
      raise_target VARCHAR(50),
      raise_percent INT,
      raise_remaining VARCHAR(100),
      raise_investors VARCHAR(50),
      raise_days_left VARCHAR(50),
      raise_average_ticket VARCHAR(50),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  try {
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS investment_amount_default VARCHAR(50)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS investment_minimum_note VARCHAR(255)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS investment_investor_initials TEXT`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS investment_interested_investors INT`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_raised VARCHAR(50)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_target VARCHAR(50)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_percent INT`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_remaining VARCHAR(100)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_investors VARCHAR(50)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_days_left VARCHAR(50)`);
    await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS raise_average_ticket VARCHAR(50)`);
  } catch (error) {
    console.warn("Could not add investment columns to companies table:", error);
  }

  // post_company_tags lets a post @mention one or more companies (search-by-company);
  // there is no single "primary" company or card — every tag is equal.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS post_company_tags (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT post_company_tags_unique UNIQUE (post_id, company_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_company_tags_post_id ON post_company_tags(post_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_company_tags_company_id ON post_company_tags(company_id)`);

  // hashtags are detected automatically from post body text (see
  // extractHashtags in community-helpers.mjs) — there is no manual tagging UI.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS hashtags (
      id BIGSERIAL PRIMARY KEY,
      tag VARCHAR(64) UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS post_hashtags (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      hashtag_id BIGINT NOT NULL REFERENCES hashtags(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT post_hashtags_unique UNIQUE (post_id, hashtag_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_hashtags_post_id ON post_hashtags(post_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_hashtags_hashtag_id ON post_hashtags(hashtag_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_post_hashtags_post_hash ON post_hashtags(post_id, hashtag_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shares (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT shares_unique_post_user UNIQUE (post_id, user_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_shares_post_id ON shares(post_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_shares_user_id ON shares(user_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      actor_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      type VARCHAR(30) NOT NULL CHECK (type IN ('comment', 'acknowledge', 'connection_request', 'connection_accepted', 'mention')),
      post_id BIGINT REFERENCES posts(id) ON DELETE CASCADE,
      comment_id BIGINT REFERENCES comments(id) ON DELETE CASCADE,
      connection_id BIGINT REFERENCES connections(id) ON DELETE CASCADE,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read) WHERE is_read = FALSE`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_stats (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      section VARCHAR(50) NOT NULL,
      label VARCHAR(255) NOT NULL,
      value VARCHAR(255),
      score INT,
      emphasis_or_color VARCHAR(50)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_stats_company_id ON company_stats(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_financials (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      statement_type VARCHAR(50) NOT NULL,
      year_label VARCHAR(20) NOT NULL,
      metric_name VARCHAR(100) NOT NULL,
      metric_value VARCHAR(50),
      CONSTRAINT company_financials_unique UNIQUE (company_id, statement_type, year_label, metric_name)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_financials_company_id ON company_financials(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_promoters (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      initials VARCHAR(10),
      name VARCHAR(255) NOT NULL,
      role VARCHAR(255),
      holding_percentage VARCHAR(20),
      color_tag VARCHAR(50)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_promoters_company_id ON company_promoters(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_analysis (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      type VARCHAR(20) NOT NULL,
      title VARCHAR(255) NOT NULL,
      description TEXT,
      risk_level VARCHAR(20)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_analysis_company_id ON company_analysis(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_comparables (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      peer_name VARCHAR(255) NOT NULL,
      revenue VARCHAR(50),
      ebitda_margin VARCHAR(50),
      pe_ratio VARCHAR(50),
      ev_ebitda VARCHAR(50),
      market_cap VARCHAR(50)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_comparables_company_id ON company_comparables(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_documents (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title VARCHAR(255) NOT NULL,
      detail VARCHAR(255),
      locked BOOLEAN DEFAULT false,
      url TEXT
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_documents_company_id ON company_documents(company_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS company_timeline_events (
      id BIGSERIAL PRIMARY KEY,
      company_id BIGINT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      title VARCHAR(255) NOT NULL,
      state VARCHAR(50),
      date VARCHAR(50)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_company_timeline_company_id ON company_timeline_events(company_id)`);

  // --- Scraper / AI News Feed Schema ---

  const enableVector = process.env.ENABLE_VECTOR === "true";

  if (enableVector) {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS articles (
      _id VARCHAR PRIMARY KEY,
      title TEXT NOT NULL,
      link TEXT NOT NULL,
      published_date TIMESTAMPTZ,
      category VARCHAR NOT NULL,
      status VARCHAR NOT NULL DEFAULT 'PENDING',
      article_content TEXT,
      scraped_at TIMESTAMPTZ,
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ${enableVector ? "title_desc_embedding vector(384)," : ""}
      ai_retry_count INTEGER NOT NULL DEFAULT 0,
      ai_execution_note TEXT,
      CONSTRAINT articles_status_check CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'PENDING_AI', 'PROCESSING_AI', 'FAILED_AI'))
    )
  `);

  if (enableVector) {
    try {
      await pool.query(`ALTER TABLE articles ADD COLUMN IF NOT EXISTS title_desc_embedding vector(384)`);
    } catch (error) {
      console.warn("Could not add title_desc_embedding column:", error);
    }
  }

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_articles_category_published_date ON articles (category, published_date DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_active_tasks ON articles (_id) WHERE status IN ('PENDING', 'PROCESSING')`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pending_articles_created_at ON articles (created_at) WHERE status = 'PENDING'`);
  if (enableVector) {
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_articles_embedding_hnsw ON articles USING hnsw (title_desc_embedding vector_cosine_ops)`);
  }
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_active_ai_tasks ON articles (_id) WHERE status IN ('PENDING_AI', 'PROCESSING_AI')`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pending_ai_articles_created_at ON articles (created_at) WHERE status = 'PENDING_AI'`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_daily_briefs (
      article_id VARCHAR PRIMARY KEY REFERENCES articles(_id) ON DELETE CASCADE,
      category VARCHAR NOT NULL CHECK (category IN ('Market', 'Sectors', 'Pre-IPO')),
      heading VARCHAR(255) NOT NULL,
      sentiment VARCHAR NOT NULL CHECK (sentiment IN ('Positive', 'Neutral', 'Negative')),
      summary VARCHAR(500) NOT NULL,
      impact VARCHAR(500) NOT NULL,
      detailed_brief TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_daily_briefs_category_created_at ON ai_daily_briefs (category, created_at DESC)`);

  await seedDummyUsers();
}
