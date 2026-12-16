/*
  Entry point for the official opencv.js (kept byte-for-byte as downloaded).
  opencv.js ends with `Module = {}`, which creates a global variable without declaring it. That is an error in
  strict mode, which is how the browser bundle runs it. Declaring the global first makes that line a no-op,
  so the official file runs unchanged.
*/
if (typeof globalThis.Module === "undefined") globalThis.Module = {};
module.exports = require("./opencv.js");
