const express = require("express");
const router = express.Router();
const Job = require("../models/Job");
const scrapeTarget = require("../scraper");

// Route to scrape and store data
router.get("/scrape", async (req, res) => {
  try {
    const limit = parseInt(process.env.SCRAPE_LIMIT || "30", 10);
    const target = process.env.TARGET_SITE;
    const items = await scrapeTarget(limit, target);

    await Job.deleteMany({});
    await Job.insertMany(items);

    res.json({ success: true, message: "Scraping completed", count: items.length });
  } catch (err) {
    console.error("Scrape failed:", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Route to get data from MongoDB
router.get("/jobs", async (req, res) => {
  try {
    const jobs = await Job.find().sort({ _id: -1 });
    res.json(jobs);
  } catch (err) {
    console.error("Fetch failed:", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
