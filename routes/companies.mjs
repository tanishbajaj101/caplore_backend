import { Router } from "express";
import { pool } from "../db/pool.mjs";

export const companiesRouter = Router();

companiesRouter.get("/companies", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 50);

  try {
    const result = await pool.query(
      `SELECT id, symbol, name, sector
       FROM companies
       WHERE $1 = '' OR name ILIKE '%' || $1 || '%' OR symbol ILIKE '%' || $1 || '%'
       ORDER BY name ASC
       LIMIT $2`,
      [q, limit],
    );

    return res.json({
      success: true,
      companies: result.rows.map((row) => ({
        id: Number(row.id),
        symbol: row.symbol,
        name: row.name,
        sector: row.sector,
      })),
    });
  } catch (error) {
    console.error("Error searching companies:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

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

    const initials = company.name.split(' ').map(w => w[0]).join('').substring(0, 2).toUpperCase();

    // Now format everything to match the expected JSON structure
    const formattedData = {
      summary: {
        slug: company.symbol,
        initials: initials,
        name: company.name,
        sector: company.sector,
        location: company.location,
        established: company.established_year,
        opportunityType: company.opportunity_type,
        tagTone: "blue",
        art: "⚙",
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
        closeDate: "30 Jun 2025",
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
        scoreLabel: "Strong opportunity",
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
          sentiment: "Positive",
          summary: company.investment_summary,
          observations: stats.filter(s => s.section === 'investment_observations').map(s => s.value)
        }
      },
      financials: {
        incomeStatement: {
          title: "Income Statement",
          meta: "₹ Crore",
          headers: ["Metric", ...Array.from(new Set(financials.filter(f => f.statement_type === 'income_statement').map(f => f.year_label))).sort()],
          rows: [],
          highlight: "EBITDA",
          growth: "YoY Growth"
        },
        balanceSheet: {
          title: "Balance Sheet Snapshot",
          meta: "₹ Crore",
          headers: ["Metric", ...Array.from(new Set(financials.filter(f => f.statement_type === 'balance_sheet').map(f => f.year_label))).sort()],
          rows: [],
          highlight: "Debt / Equity"
        }
      },
      ownership: {
        meta: "Current ownership · 100%",
        holders: promoters.map(p => ({
          initials: p.initials,
          name: p.name,
          role: p.role,
          holding: p.holding_percentage,
          color: p.color_tag,
          ...(p.holding_percentage === 'Pool' && { holdingLabel: "Pool" }) // Example adjustment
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
        table: {
          title: "Listed Peer Comparison",
          meta: "FY24 data · ₹ Crore",
          headers: ["Company", "Revenue", "EBITDA %", "P/E", "EV/EBITDA", "Market Cap"],
          rows: comparables.map(c => [
            c.peer_name,
            c.revenue,
            c.ebitda_margin,
            c.pe_ratio,
            c.ev_ebitda,
            c.market_cap
          ]),
          highlight: company.name + " (Pre-IPO)"
        },
        valuation: {
          eyebrow: company.name.toUpperCase() + " VALUATION",
          title: "Priced at a considered discount to listed peers",
          description: "At a pre-money valuation and current revenue, it trades below listed peers. This discount typically compresses as the business approaches listing.",
          metrics: [
            { value: "2.2x", label: "Revenue" },
            { value: "12x", label: "EV / EBITDA" }
          ]
        }
      },
      documents: {
        accessLabel: "NDA Signed · Access Granted",
        items: documents.map(d => ({
          title: d.title,
          detail: d.detail,
          locked: d.locked,
          url: d.url || ""
        }))
      },
      timeline: {
        meta: company.timeline ? `Target listing · ${company.timeline}` : "",
        milestones: timeline.map(t => ({
          title: t.title,
          state: t.state,
          date: t.date
        }))
      },
      investment: (company.investment_amount_default || company.raise_target) ? {
        amountDefault: company.investment_amount_default || "",
        minimumNote: company.investment_minimum_note || "",
        investorInitials: company.investment_investor_initials ? company.investment_investor_initials.split(",").map(s => s.trim()) : [],
        interestedInvestors: company.investment_interested_investors || 0,
        details: stats
          .filter(s => s.section === 'investment_details')
          .map(s => ({
            label: s.label,
            value: s.value,
            ...(s.emphasis_or_color === 'highlight' && { highlight: true })
          })),
        raiseProgress: {
          raised: company.raise_raised || "",
          target: company.raise_target || "",
          percent: company.raise_percent || 0,
          remaining: company.raise_remaining || "",
          investors: company.raise_investors || "",
          daysLeft: company.raise_days_left || "",
          averageTicket: company.raise_average_ticket || ""
        }
      } : null
    };

    // Post-process financials to fill rows properly and ordered
    const incomeYears = formattedData.financials.incomeStatement.headers.slice(1);
    const balanceYears = formattedData.financials.balanceSheet.headers.slice(1);
    
    const expectedIncomeMetrics = ["Revenue", "YoY Growth", "Gross Profit", "Gross Margin", "EBITDA", "EBITDA Margin", "PAT", "PAT Margin"];
    const expectedBalanceMetrics = ["Total Assets", "Total Equity", "Total Debt", "Debt / Equity", "Working Capital Days", "Cash & Equivalents"];

    formattedData.financials.incomeStatement.rows = expectedIncomeMetrics.map(metric => {
      const row = [metric];
      incomeYears.forEach(year => {
        const entry = financials.find(f => f.statement_type === 'income_statement' && f.metric_name === metric && f.year_label === year);
        row.push(entry ? entry.metric_value : "—");
      });
      return row;
    }).filter(row => row.some((val, i) => i > 0 && val !== "—"));

    formattedData.financials.balanceSheet.rows = expectedBalanceMetrics.map(metric => {
      const row = [metric];
      balanceYears.forEach(year => {
        const entry = financials.find(f => f.statement_type === 'balance_sheet' && f.metric_name === metric && f.year_label === year);
        row.push(entry ? entry.metric_value : "—");
      });
      return row;
    }).filter(row => row.some((val, i) => i > 0 && val !== "—"));

    return res.status(200).json(formattedData);
  } catch (error) {
    console.error("Error fetching company data:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});
