import { pool } from "./pool.mjs";

async function run() {
  console.log("Seeding investment details for abcengg...");
  try {
    const res = await pool.query("SELECT id FROM companies WHERE symbol = 'abcengg'");
    if (res.rowCount === 0) {
      console.error("Company not found!");
      process.exit(1);
    }
    const companyId = res.rows[0].id;

    // Update companies table
    await pool.query(`
      UPDATE companies 
      SET 
        investment_amount_default = '25,00,000',
        investment_minimum_note = 'Minimum ₹25 Lakh · Closes 30 Jun 2025'
      WHERE id = $1
    `, [companyId]);

    // Insert opportunity details (if not already there)
    const details = [
      { label: "Deal Type", value: "Pre-IPO Equity", emphasis: "highlight" },
      { label: "Target Raise", value: "₹120 Crore", emphasis: null },
      { label: "Min. Ticket", value: "₹25 Lakh", emphasis: null },
      { label: "Pre-Money Valuation", value: "₹480 Crore", emphasis: null },
      { label: "Instrument", value: "Compulsory Convertible Debentures (CCD)", emphasis: null },
      { label: "Conversion", value: "Auto-converts at IPO", emphasis: null },
      { label: "Expected IPO", value: "NSE Emerge · Apr 2026", emphasis: null },
      { label: "Lock-In Period", value: "6 months post-listing", emphasis: null },
      { label: "Close Date", value: "30 June 2025", emphasis: null },
      { label: "Merchant Banker", value: "SBI Capital Markets", emphasis: "highlight" }
    ];

    await pool.query(`DELETE FROM company_stats WHERE company_id = $1 AND section = 'investment_details'`, [companyId]);
    for (const detail of details) {
      await pool.query(
        `INSERT INTO company_stats (company_id, section, label, value, emphasis_or_color) VALUES ($1, 'investment_details', $2, $3, $4)`,
        [companyId, detail.label, detail.value, detail.emphasis]
      );
    }

    // Insert investment observations
    const observations = [
      "Revenue visibility is high because BEL and HAL supply agreements cover more than 40% of the forward order book.",
      "Governance has improved since FY22 through independent directors, an active audit committee, and audited related-party disclosures.",
      "The key stated risk is promoter dilution from 72% to approximately 55% after the IPO, requiring careful investor communication."
    ];

    await pool.query(`DELETE FROM company_stats WHERE company_id = $1 AND section = 'investment_observations'`, [companyId]);
    for (const obs of observations) {
      await pool.query(
        `INSERT INTO company_stats (company_id, section, label, value) VALUES ($1, 'investment_observations', 'observation', $2)`,
        [companyId, obs]
      );
    }

    console.log("Seeding complete!");
  } catch (err) {
    console.error(err);
  } finally {
    await pool.end();
  }
}

run();
