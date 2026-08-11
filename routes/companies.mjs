import { Router } from "express";
import { pool } from "../db/pool.mjs";

export const companiesRouter = Router();

companiesRouter.get("/companies/:symbol", async (req, res) => {
  const { symbol } = req.params;

  try {
    // 1. Fetch base company info
    const companyRes = await pool.query(
      `SELECT * FROM companies WHERE symbol = $1`,
      [symbol]
    );

    if (companyRes.rowCount === 0) {
      return res.status(404).json({ error: "Company not found" });
    }

    const company = companyRes.rows[0];
    const companyId = company.id;

    // 2. Fetch stats
    const statsRes = await pool.query(
      `SELECT * FROM company_stats WHERE company_id = $1`,
      [companyId]
    );
    const stats = statsRes.rows;

    // 3. Fetch financials
    const financialsRes = await pool.query(
      `SELECT * FROM company_financials WHERE company_id = $1 ORDER BY year_label ASC`,
      [companyId]
    );
    const financials = financialsRes.rows;

    // 4. Fetch promoters
    const promotersRes = await pool.query(
      `SELECT * FROM company_promoters WHERE company_id = $1`,
      [companyId]
    );
    const promoters = promotersRes.rows;

    // 5. Fetch analysis (risks & strengths)
    const analysisRes = await pool.query(
      `SELECT * FROM company_analysis WHERE company_id = $1`,
      [companyId]
    );
    const analysis = analysisRes.rows;

    // 6. Fetch comparables
    const comparablesRes = await pool.query(
      `SELECT * FROM company_comparables WHERE company_id = $1`,
      [companyId]
    );
    const comparables = comparablesRes.rows;

    // 7. Fetch documents
    const documentsRes = await pool.query(
      `SELECT * FROM company_documents WHERE company_id = $1`,
      [companyId]
    );
    const documents = documentsRes.rows;

    // 8. Fetch timeline
    const timelineRes = await pool.query(
      `SELECT * FROM company_timeline_events WHERE company_id = $1 ORDER BY id ASC`,
      [companyId]
    );
    const timeline = timelineRes.rows;

    // Now format everything to match the expected JSON structure
    const formattedData = {
      summary: {
        slug: company.symbol,
        name: company.name,
        sector: company.sector,
        location: company.location,
        established: company.established_year,
        opportunityType: company.opportunity_type,
        targetRaise: company.target_raise,
        minimumTicket: company.minimum_ticket,
        timeline: company.timeline,
        score: company.score,
        risk: company.risk,
        color: company.color,
        teaser: company.teaser
      },
      hero: {
        description: company.hero_description,
        stats: stats
          .filter(s => s.section === 'hero')
          .map(s => ({
            label: s.label,
            value: s.value,
            ...(s.emphasis_or_color && { emphasis: s.emphasis_or_color })
          }))
      },
      overview: {
        about: company.overview_about,
        facts: stats
          .filter(s => s.section === 'overview_facts')
          .map(s => ({
            label: s.label,
            value: s.value,
            ...(s.emphasis_or_color === 'highlight' && { highlight: true }),
            ...(s.emphasis_or_color && s.emphasis_or_color !== 'highlight' && { support: s.emphasis_or_color }) // reusing column
          })),
        scores: stats
          .filter(s => s.section === 'overview_scores')
          .map(s => ({
            label: s.label,
            score: s.score,
            color: s.emphasis_or_color
          })),
        investmentView: {
          summary: company.investment_summary,
          // You might need a separate table for observations or parse from a JSON/TEXT field
          observations: []
        }
      },
      financials: {
        raw: financials // We provide raw rows, frontend can format, or we format it into incomeStatement/balanceSheet
      },
      ownership: {
        holders: promoters.map(p => ({
          initials: p.initials,
          name: p.name,
          role: p.role,
          holding: p.holding_percentage,
          color: p.color_tag
        }))
      },
      analysis: {
        risks: analysis
          .filter(a => a.type === 'risk')
          .map(a => ({
            title: a.title,
            level: a.risk_level,
            description: a.description
          })),
        strengths: analysis
          .filter(a => a.type === 'strength')
          .map(a => ({
            title: a.title,
            description: a.description
          }))
      },
      comparables: {
        peers: comparables.map(c => ({
          name: c.peer_name,
          revenue: c.revenue,
          ebitda_margin: c.ebitda_margin,
          pe: c.pe_ratio,
          ev_ebitda: c.ev_ebitda,
          market_cap: c.market_cap
        }))
      },
      documents: {
        items: documents.map(d => ({
          title: d.title,
          detail: d.detail,
          locked: d.locked,
          url: d.url
        }))
      },
      timeline: {
        milestones: timeline.map(t => ({
          title: t.title,
          state: t.state,
          date: t.date
        }))
      }
    };

    return res.status(200).json(formattedData);
  } catch (error) {
    console.error("Error fetching company data:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});
