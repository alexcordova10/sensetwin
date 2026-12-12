#!/usr/bin/env node
/*
  One-time setup of the three server secrets on Vercel. RUN THIS YOURSELF (it asks for a password).
    npm run setup:secrets
  - SETTINGS_ENCRYPTION_KEY: 32 random bytes; encrypts the Claude API key in storage.
  - SESSION_SECRET: random; signs admin sign-in cookies.
  - ADMIN_PASSWORD_HASH: bcrypt hash of the admin password you type (hidden). The password itself is never saved.
  Values are piped straight into `vercel env add` and never printed.
*/
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import readline from "node:readline";
import bcrypt from "bcryptjs";

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

function setEnv(name, value, { overwrite }) {
  if (overwrite) spawnSync("vercel", ["env", "rm", name, "production", "--yes"], { stdio: "ignore" });
  const r = spawnSync("vercel", ["env", "add", name, "production"], { input: value, stdio: ["pipe", "ignore", "pipe"] });
  if (r.status !== 0) {
    const err = r.stderr.toString();
    if (/already exists/i.test(err)) return console.log(`  ${name}: already set (kept). Use --rotate to replace.`);
    console.error(`  ${name}: FAILED\n${err}`);
    process.exit(1);
  }
  console.log(`  ${name}: set`);
}

const rotate = process.argv.includes("--rotate");
const onlyPassword = process.argv.includes("--password-only");

const pw = await askHidden("Choose the admin password (min 12 characters, hidden): ");
if (pw.length < 12) { console.error("Too short. Use at least 12 characters (a few random words works well)."); process.exit(1); }
const again = await askHidden("Type it again: ");
if (pw !== again) { console.error("The two passwords didn't match."); process.exit(1); }

console.log("Saving secrets to Vercel (production)…");
setEnv("ADMIN_PASSWORD_HASH", bcrypt.hashSync(pw, 12), { overwrite: true });
if (!onlyPassword) {
  setEnv("SETTINGS_ENCRYPTION_KEY", randomBytes(32).toString("base64"), { overwrite: rotate });
  setEnv("SESSION_SECRET", randomBytes(48).toString("base64url"), { overwrite: rotate });
}
console.log("Done. Redeploy (push to main, or `vercel deploy --prod`) so the site picks them up.");
if (rotate) console.log("Note: rotating SETTINGS_ENCRYPTION_KEY makes the saved Claude key unreadable. Re-enter it on /admin.");
