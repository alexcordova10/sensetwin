#!/usr/bin/env node
// Prints a bcrypt hash for a password typed in hidden. Prefer `npm run setup:secrets`, which saves it for you.
import readline from "node:readline";
import bcrypt from "bcryptjs";
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const q = "Admin password (hidden): ";
rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
rl.question(q, (pw) => { rl.close(); console.log("\n" + bcrypt.hashSync(pw, 12)); });
