/**
 * Enhanced Sarkari Result Job Scraper (Node.js Version)
 * Converted from Python version with equivalent logic and structure
 * Uses Axios, Cheerio, and MongoDB
 */

import axios from "axios";
import * as cheerio from "cheerio";
import { MongoClient } from "mongodb";
import fs from "fs";
import path from "path";

const BASE_URL = "https://www.freejobalert.com";
const MONGO_URI = "mongodb+srv://harsh200502yadav_db_user:Harshris123@cluster0.w7ywdxs.mongodb.net/";
const DB_NAME = "sarkari_jobs";
const JOB_COLLECTION = "jobs";

class EnhancedSarkariResultScraper {
  constructor(mongoUri = MONGO_URI, dbName = DB_NAME) {
    this.mongoUri = mongoUri;
    this.dbName = dbName;
    this.headers = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.5",
      Connection: "keep-alive",
    };
    this.client = null;
    this.db = null;
    this.collection = null;
  }

  async init() {
    try {
      this.client = new MongoClient(this.mongoUri);
      await this.client.connect();
      this.db = this.client.db(this.dbName);
      this.collection = this.db.collection(JOB_COLLECTION);

      await this.collection.createIndex({ job_url: 1 }, { unique: true });
      console.log("✅ MongoDB connected successfully");
    } catch (err) {
      console.error("❌ Failed to connect to MongoDB:", err);
      throw err;
    }
  }

  async getPage(url, retries = 3) {
    for (let i = 0; i < retries; i++) {
      try {
        const res = await axios.get(url, { headers: this.headers, timeout: 20000 });
        if (res.data.length < 1000) {
          console.warn(`⚠ Page too short: ${url}`);
          return null;
        }
        return res.data;
      } catch (err) {
        console.warn(`Attempt ${i + 1} failed for ${url}: ${err.message}`);
        if (i === retries - 1) {
          console.error(`❌ Failed to fetch ${url} after ${retries} attempts`);
          return null;
        }
        await new Promise(r => setTimeout(r, 3000));
      }
    }
  }

  async extractJobLinks(html) {
    const $ = cheerio.load(html);
    const jobLinks = [];
    const selectors = [
      'a[href*="-recruitment-"]',
      'a[href*="-online-form-"]',
      'a[href*="-vacancy-"]',
      'a[href*="-admission-"]',
      'a[href*="/notification/"]',
      'a[href*="/apply-online/"]',
    ];

    for (const selector of selectors) {
      $(selector).each((_, el) => {
        const href = $(el).attr("href");
        const text = $(el).text().trim();

        if (!href || !text) return;
        const fullUrl = href.startsWith("/") ? new URL(href, BASE_URL).href : href;

        if (!this.isValidJobLink(fullUrl, text)) return;

        jobLinks.push({
          url: fullUrl,
          title: this.cleanTitle(text),
          preview_data: this.extractPreviewInfo(text),
        });
      });
    }

    // Deduplicate
    const unique = Object.values(
      jobLinks.reduce((acc, job) => {
        acc[job.url] = job;
        return acc;
      }, {})
    );

    console.log(`🔍 Found ${unique.length} unique job links`);
    return unique;
  }

  isValidJobLink(href, text) {
    if (!href.startsWith(BASE_URL)) return false;
    const keywords = ["recruitment", "vacancy", "admission", "notification", "apply"];
    if (!keywords.some(k => href.toLowerCase().includes(k))) return false;
    if (text.length < 10) return false;
    const skipPatterns = ["/category/", "/tag/", "/author/", "/page/"];
    return !skipPatterns.some(p => href.includes(p));
  }

  cleanTitle(title) {
    return title.replace(/–/g, "").replace(/\s+/g, " ").trim();
  }

  extractPreviewInfo(text) {
    const preview = {};
    const lastDate = text.match(/Last Date[:\-]?\s*([\w\s,0-9]+)/i);
    if (lastDate) preview.last_date = lastDate[1].trim();

    const orgMatch = text.match(/^([A-Z][A-Za-z\s&]+?)\s+(Recruitment|Vacancy|Notification)/);
    if (orgMatch) preview.organization = orgMatch[1].trim();

    return preview;
  }

  getAllText($) {
    $("script,style").remove();
    return $("body").text().replace(/\s+/g, " ").trim();
  }

  async parseJobDetails(html, jobUrl) {
    const $ = cheerio.load(html);
    const text = this.getAllText($);
    const jobData = {
      job_url: jobUrl,
      scraped_at: new Date(),
      important_dates: {},
      vacancy_details: [],
      application_info: {},
      eligibility_criteria: {},
      selection_process: {},
      important_links: {},
    };

    jobData.title = $("h1").text().trim() || $("title").text().trim() || "Unknown Job Title";
    jobData.organization = $("meta[name='og:site_name']").attr("content") || "";

    this.extractImportantDates(text, jobData);
    this.extractApplicationInfo(text, jobData);
    this.extractEligibility(text, jobData);
    this.extractSelection(text, jobData);
    this.extractLinks($, jobData);

    return jobData;
  }

  extractImportantDates(text, jobData) {
    const patterns = {
      last_date: /Last Date[:\-]?\s*([A-Za-z0-9 ,]+)/i,
      start_date: /Starting Date[:\-]?\s*([A-Za-z0-9 ,]+)/i,
      exam_date: /Exam Date[:\-]?\s*([A-Za-z0-9 ,]+)/i,
    };
    for (const [k, regex] of Object.entries(patterns)) {
      const m = text.match(regex);
      if (m) jobData.important_dates[k] = m[1].trim();
    }
  }

  extractApplicationInfo(text, jobData) {
    const fee = text.match(/Application Fee[:\-]?\s*([A-Za-z0-9 ,]+)/i);
    if (fee) jobData.application_info.fee = fee[1].trim();

    if (/apply online/i.test(text)) jobData.application_info.mode = "Online";
    else if (/offline|postal/i.test(text)) jobData.application_info.mode = "Offline";
  }

  extractEligibility(text, jobData) {
    const age = text.match(/Age Limit[:\-]?\s*([^\n]+)/i);
    if (age) jobData.eligibility_criteria.age_limit = age[1].trim();

    const qual = text.match(/Qualification[:\-]?\s*([^\n]+)/i);
    if (qual) jobData.eligibility_criteria.qualification = qual[1].trim();
  }

  extractSelection(text, jobData) {
    const match = text.match(/Selection Process[:\-]?\s*([^\n]+)/i);
    if (match) jobData.selection_process.details = match[1].trim();
  }

  extractLinks($, jobData) {
    const links = {};
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href");
      const text = $(el).text().trim().toLowerCase();
      if (!href) return;
      const absUrl = href.startsWith("/") ? new URL(href, BASE_URL).href : href;
      if (text.includes("apply")) links.apply_online = absUrl;
      if (text.includes("notification")) links.notification = absUrl;
      if (text.includes("admit card")) links.admit_card = absUrl;
      if (text.includes("result")) links.result = absUrl;
    });
    jobData.important_links = links;
  }

  async scrapeComprehensive(maxJobs = null) {
    console.log("🚀 Starting Comprehensive Sarkari Result Scraping");

    const listUrl = `${BASE_URL}/latest-jobs/`;
    const html = await this.getPage(listUrl);
    if (!html) {
      console.error("❌ Failed to fetch listing page");
      return;
    }

    const jobLinks = await this.extractJobLinks(html);
    const limitedJobs = maxJobs ? jobLinks.slice(0, maxJobs) : jobLinks;
    console.log(`📋 Scraping ${limitedJobs.length} jobs...`);

    let success = 0,
      failed = 0,
      skipped = 0;

    for (let i = 0; i < limitedJobs.length; i++) {
      const job = limitedJobs[i];
      const exists = await this.collection.findOne({ job_url: job.url });
      if (exists) {
        console.log(`⏭ Skipped (exists): ${job.title}`);
        skipped++;
        continue;
      }

      console.log(`🔍 Scraping: ${job.title}`);
      const jobHtml = await this.getPage(job.url);
      if (!jobHtml) {
        failed++;
        continue;
      }

      try {
        const data = await this.parseJobDetails(jobHtml, job.url);
        data.title = data.title || job.title;
        data.organization =
          data.organization || job.preview_data?.organization || "";
        await this.collection.insertOne(data);
        console.log(`✅ Inserted: ${data.title}`);
        success++;
      } catch (err) {
        console.error(`❌ Error scraping ${job.title}:`, err.message);
        failed++;
      }

      await new Promise(r => setTimeout(r, 2000));
    }

    console.log(`\n📊 Summary:
Total: ${limitedJobs.length}
Success: ${success}
Failed: ${failed}
Skipped: ${skipped}`);

    const count = await this.collection.countDocuments();
    console.log(`💾 Total jobs in database: ${count}`);
  }

  async exportData() {
    const jobs = await this.collection.find({}, { projection: { _id: 0 } }).toArray();
    const filename = `sarkari_jobs_export_${new Date()
      .toISOString()
      .replace(/[:.]/g, "-")}.json`;
    fs.writeFileSync(filename, JSON.stringify(jobs, null, 2), "utf-8");
    console.log(`📁 Exported ${jobs.length} jobs to ${filename}`);
  }

  async close() {
    await this.client.close();
    console.log("✓ Database connection closed");
  }
}

async function main() {
  console.log("\n===============================================");
  console.log("     ENHANCED SARKARI RESULT SCRAPER (Node.js)");
  console.log("===============================================\n");

  const scraper = new EnhancedSarkariResultScraper();
  await scraper.init();
  await scraper.scrapeComprehensive(10);
  await scraper.exportData();
  await scraper.close();
}

main().catch(err => console.error("❌ Error:", err));
