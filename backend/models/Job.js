const mongoose = require("mongoose");

const jobSchema = new mongoose.Schema({
  title: String,
  link: String,
  excerpt: String,
  postedText: String,
  source: String,
});

module.exports = mongoose.model("Job", jobSchema);
