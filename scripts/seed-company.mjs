import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config'; // Load .env file
import { pool } from '../db/pool.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function seedCompany() {
  // Read from the local copy in the same directory
  const jsonPath = path.resolve(__dirname, './abcengg.json');
  
  try {
    const fileContent = await fs.readFile(jsonPath, 'utf8');
    const data = JSON.parse(fileContent);

    console.log(`Seeding data for ${data.summary.name}...`);

    // 1. Insert Base Company Data
    const companyRes = await pool.query(
      `INSERT INTO companies (
        symbol, name, sector, location, established_year, target_raise, minimum_ticket, 
        timeline, opportunity_type, hero_description, overview_about, investment_summary, 
        score, risk, color, teaser
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      ON CONFLICT (symbol) DO UPDATE SET
        name = EXCLUDED.name,
        hero_description = EXCLUDED.hero_description
      RETURNING id`,
      [
        data.summary.slug,
        data.summary.name,
        data.summary.sector,
        data.summary.location,
        data.summary.established,
        data.summary.targetRaise,
        data.summary.minimumTicket,
        data.summary.timeline,
        data.summary.opportunityType,
        data.hero?.description || '',
        data.overview?.about || '',
        data.overview?.investmentView?.summary || '',
        data.summary.score || null,
        data.summary.risk || '',
        data.summary.color || '',
        data.summary.teaser || ''
      ]
    );

    const companyId = companyRes.rows[0].id;
    console.log(`Company ID: ${companyId}`);

    // Clear existing relational data to prevent duplicates on re-run
    await pool.query(`DELETE FROM company_stats WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_financials WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_promoters WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_analysis WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_comparables WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_documents WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM company_timeline_events WHERE company_id = $1`, [companyId]);

    // 2. Insert Stats
    if (data.hero?.stats) {
      for (const stat of data.hero.stats) {
        await pool.query(
          `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, $2, $3, $4, $5)`,
          [companyId, 'hero', stat.label, stat.value, stat.emphasis || null]
        );
      }
    }
    
    if (data.overview?.facts) {
      for (const fact of data.overview.facts) {
        await pool.query(
          `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, $2, $3, $4, $5)`,
          [companyId, 'overview_facts', fact.label, fact.value, fact.highlight ? 'highlight' : (fact.support || null)]
        );
      }
    }

    if (data.overview?.scores) {
      for (const score of data.overview.scores) {
        await pool.query(
          `INSERT INTO company_stats (company_id, section, label, score, emphasis_or_color) VALUES ($1, $2, $3, $4, $5)`,
          [companyId, 'overview_scores', score.label, score.score, score.color]
        );
      }
    }

    // 3. Insert Financials (Income Statement)
    if (data.financials?.incomeStatement?.rows) {
      const headers = data.financials.incomeStatement.headers; 
      for (const row of data.financials.incomeStatement.rows) {
        const metricName = row[0];
        for (let i = 1; i < headers.length; i++) {
          const year = headers[i];
          const val = row[i];
          await pool.query(
            `INSERT INTO company_financials (company_id, statement_type, year_label, metric_name, metric_value) VALUES ($1, $2, $3, $4, $5)`,
            [companyId, 'income_statement', year, metricName, val]
          );
        }
      }
    }

    // Balance Sheet
    if (data.financials?.balanceSheet?.rows) {
      const headers = data.financials.balanceSheet.headers; 
      for (const row of data.financials.balanceSheet.rows) {
        const metricName = row[0];
        for (let i = 1; i < headers.length; i++) {
          const year = headers[i];
          const val = row[i];
          await pool.query(
            `INSERT INTO company_financials (company_id, statement_type, year_label, metric_name, metric_value) VALUES ($1, $2, $3, $4, $5)`,
            [companyId, 'balance_sheet', year, metricName, val]
          );
        }
      }
    }

    // 4. Insert Promoters / Ownership
    if (data.ownership?.holders) {
      for (const holder of data.ownership.holders) {
        await pool.query(
          `INSERT INTO company_promoters (company_id, initials, name, role, holding_percentage, color_tag) VALUES ($1, $2, $3, $4, $5, $6)`,
          [companyId, holder.initials, holder.name, holder.role, holder.holding, holder.color]
        );
      }
    }

    // 5. Insert Analysis (Risks & Strengths)
    if (data.analysis?.risks) {
      for (const risk of data.analysis.risks) {
        await pool.query(
          `INSERT INTO company_analysis (company_id, type, title, description, risk_level) VALUES ($1, $2, $3, $4, $5)`,
          [companyId, 'risk', risk.title, risk.description, risk.level]
        );
      }
    }
    if (data.analysis?.strengths) {
      for (const strength of data.analysis.strengths) {
        await pool.query(
          `INSERT INTO company_analysis (company_id, type, title, description) VALUES ($1, $2, $3, $4)`,
          [companyId, 'strength', strength.title, strength.description]
        );
      }
    }

    // 6. Insert Comparables
    if (data.comparables?.table?.rows) {
      for (const comp of data.comparables.table.rows) {
        await pool.query(
          `INSERT INTO company_comparables (company_id, peer_name, revenue, ebitda_margin, pe_ratio, ev_ebitda, market_cap) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [companyId, comp[0], comp[1], comp[2], comp[3], comp[4], comp[5]]
        );
      }
    }

    // 7. Insert Documents
    if (data.documents?.items) {
      for (const doc of data.documents.items) {
        await pool.query(
          `INSERT INTO company_documents (company_id, title, detail, locked, url) VALUES ($1, $2, $3, $4, $5)`,
          [companyId, doc.title, doc.detail, doc.locked, doc.url || '']
        );
      }
    }

    // 8. Insert Timeline Events
    if (data.timeline?.milestones) {
      for (const mile of data.timeline.milestones) {
        await pool.query(
          `INSERT INTO company_timeline_events (company_id, title, state, date) VALUES ($1, $2, $3, $4)`,
          [companyId, mile.title, mile.state, mile.date]
        );
      }
    }

    console.log("Successfully seeded all data for ABC Engineering!");
  } catch (error) {
    console.error("Failed to seed company:", error);
  } finally {
    await pool.end();
  }
}

seedCompany();
