import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from './pool.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function importCompanies() {
  const dataDir = path.join(__dirname, 'data', 'companies');
  
  if (!fs.existsSync(dataDir)) {
    console.error(`Directory not found: ${dataDir}`);
    process.exit(1);
  }

  const files = fs.readdirSync(dataDir).filter(f => f.endsWith('.json') && f !== 'index.json');
  console.log(`Found ${files.length} company files to import.`);

  for (const file of files) {
    console.log(`\nImporting ${file}...`);
    const filePath = path.join(dataDir, file);
    const content = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(content);

    try {
      await pool.query('BEGIN');

      const { summary, hero, overview, financials, ownership, analysis, comparables, documents, timeline, investment } = data;

      // 1. Insert or Update Company
      const companyQuery = `
        INSERT INTO companies (
          symbol, name, sector, location, established_year, target_raise, minimum_ticket, timeline,
          opportunity_type, hero_description, overview_about, investment_summary, score, risk, color, teaser,
          investment_amount_default, investment_minimum_note, investment_investor_initials, investment_interested_investors,
          raise_raised, raise_target, raise_percent, raise_remaining, raise_investors, raise_days_left, raise_average_ticket
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27
        )
        ON CONFLICT (symbol) DO UPDATE SET
          name = EXCLUDED.name,
          sector = EXCLUDED.sector,
          location = EXCLUDED.location,
          established_year = EXCLUDED.established_year,
          target_raise = EXCLUDED.target_raise,
          minimum_ticket = EXCLUDED.minimum_ticket,
          timeline = EXCLUDED.timeline,
          opportunity_type = EXCLUDED.opportunity_type,
          hero_description = EXCLUDED.hero_description,
          overview_about = EXCLUDED.overview_about,
          investment_summary = EXCLUDED.investment_summary,
          score = EXCLUDED.score,
          risk = EXCLUDED.risk,
          color = EXCLUDED.color,
          teaser = EXCLUDED.teaser,
          investment_amount_default = EXCLUDED.investment_amount_default,
          investment_minimum_note = EXCLUDED.investment_minimum_note,
          investment_investor_initials = EXCLUDED.investment_investor_initials,
          investment_interested_investors = EXCLUDED.investment_interested_investors,
          raise_raised = EXCLUDED.raise_raised,
          raise_target = EXCLUDED.raise_target,
          raise_percent = EXCLUDED.raise_percent,
          raise_remaining = EXCLUDED.raise_remaining,
          raise_investors = EXCLUDED.raise_investors,
          raise_days_left = EXCLUDED.raise_days_left,
          raise_average_ticket = EXCLUDED.raise_average_ticket
        RETURNING id;
      `;

      // Be careful about undefined values and convert them to null
      const companyRes = await pool.query(companyQuery, [
        summary.slug,
        summary.name || null,
        summary.sector || null,
        summary.location || null,
        summary.established || null,
        summary.targetRaise || null,
        summary.minimumTicket || null,
        summary.timeline || null,
        summary.opportunityType || null,
        hero?.description || null,
        overview?.about || null,
        overview?.investmentView?.summary || null,
        summary.score || null,
        summary.risk || null,
        summary.color || null,
        summary.teaser || null,
        investment?.amountDefault || null,
        investment?.minimumNote || null,
        investment?.investorInitials ? investment.investorInitials.join(", ") : null,
        investment?.interestedInvestors || null,
        investment?.raiseProgress?.raised || null,
        investment?.raiseProgress?.target || null,
        investment?.raiseProgress?.percent || null,
        investment?.raiseProgress?.remaining || null,
        investment?.raiseProgress?.investors || null,
        investment?.raiseProgress?.daysLeft || null,
        investment?.raiseProgress?.averageTicket || null
      ]);

      const companyId = companyRes.rows[0].id;

      // 2. Clear old relational data to avoid duplicates on re-runs
      await pool.query(`DELETE FROM company_stats WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_financials WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_promoters WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_analysis WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_comparables WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_documents WHERE company_id = $1`, [companyId]);
      await pool.query(`DELETE FROM company_timeline_events WHERE company_id = $1`, [companyId]);

      // 3. Insert Stats
      if (hero?.stats) {
        for (const stat of hero.stats) {
          await pool.query(
            `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, 'hero', $2, $3, $4)`,
            [companyId, stat.label, stat.value, stat.emphasis || null]
          );
        }
      }

      if (overview?.facts) {
        for (const fact of overview.facts) {
          await pool.query(
            `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, 'overview_facts', $2, $3, $4)`,
            [companyId, fact.label, fact.value, fact.highlight ? 'highlight' : fact.support || null]
          );
        }
      }

      if (overview?.scores) {
        for (const s of overview.scores) {
          await pool.query(
            `INSERT INTO company_stats (company_id, section, label, score, emphasis_or_color) VALUES ($1, 'overview_scores', $2, $3, $4)`,
            [companyId, s.label, s.score, s.color]
          );
        }
      }

      if (overview?.investmentView?.observations) {
        for (const obs of overview.investmentView.observations) {
          await pool.query(
            `INSERT INTO company_stats (company_id, section, label, value) VALUES ($1, 'investment_observations', 'observation', $2)`,
            [companyId, obs]
          );
        }
      }

      if (investment?.details) {
        for (const det of investment.details) {
          await pool.query(
            `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, 'investment_details', $2, $3, $4)`,
            [companyId, det.label, det.value, det.highlight ? 'highlight' : null]
          );
        }
      }

      // 4. Insert Financials
      const insertFinancialRows = async (statementData, type) => {
        if (!statementData || !statementData.headers || !statementData.rows) return;
        const years = statementData.headers.slice(1);
        for (const row of statementData.rows) {
          const metricName = row[0];
          for (let i = 0; i < years.length; i++) {
            const val = row[i + 1];
            if (val !== '—') {
              await pool.query(
                `INSERT INTO company_financials (company_id, statement_type, year_label, metric_name, metric_value) VALUES ($1, $2, $3, $4, $5)`,
                [companyId, type, years[i], metricName, val]
              );
            }
          }
        }
      };
      
      if (financials?.incomeStatement) {
        await insertFinancialRows(financials.incomeStatement, 'income_statement');
      }
      if (financials?.balanceSheet) {
        await insertFinancialRows(financials.balanceSheet, 'balance_sheet');
      }

      // 5. Insert Promoters / Ownership
      if (ownership?.holders) {
        for (const holder of ownership.holders) {
          await pool.query(
            `INSERT INTO company_promoters (company_id, initials, name, role, holding_percentage, color_tag) VALUES ($1, $2, $3, $4, $5, $6)`,
            [companyId, holder.initials, holder.name, holder.role, holder.holding, holder.color || (holder.holdingLabel === 'Pool' ? 'Pool' : null)] // Storing "Pool" flag somewhere if needed
          );
        }
      }

      // 6. Insert Analysis
      if (analysis?.risks) {
        for (const r of analysis.risks) {
          await pool.query(
            `INSERT INTO company_analysis (company_id, type, title, description, risk_level) VALUES ($1, 'risk', $2, $3, $4)`,
            [companyId, r.title, r.description, r.level]
          );
        }
      }
      if (analysis?.strengths) {
        for (const s of analysis.strengths) {
          await pool.query(
            `INSERT INTO company_analysis (company_id, type, title, description) VALUES ($1, 'strength', $2, $3)`,
            [companyId, s.title, s.description]
          );
        }
      }

      // 7. Insert Comparables
      if (comparables?.table?.rows) {
        for (const row of comparables.table.rows) {
          await pool.query(
            `INSERT INTO company_comparables (company_id, peer_name, revenue, ebitda_margin, pe_ratio, ev_ebitda, market_cap) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [companyId, row[0], row[1], row[2], row[3], row[4], row[5]]
          );
        }
      }

      // 8. Insert Documents
      if (documents?.items) {
        for (const doc of documents.items) {
          await pool.query(
            `INSERT INTO company_documents (company_id, title, detail, locked) VALUES ($1, $2, $3, $4)`,
            [companyId, doc.title, doc.detail, doc.locked]
          );
        }
      }

      // 9. Insert Timeline
      if (timeline?.milestones) {
        for (const m of timeline.milestones) {
          await pool.query(
            `INSERT INTO company_timeline_events (company_id, title, state, date) VALUES ($1, $2, $3, $4)`,
            [companyId, m.title, m.state, m.date]
          );
        }
      }

      await pool.query('COMMIT');
      console.log(`Successfully imported data for ${summary.slug}.`);

    } catch (err) {
      await pool.query('ROLLBACK');
      console.error(`Failed to import ${file}:`, err);
    }
  }

  await pool.end();
}

importCompanies();
