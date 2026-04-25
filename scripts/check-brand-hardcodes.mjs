import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();
const SCAN_DIRS = ["src", "backend"];
const BLOCKED_PATTERNS = [
  /madamex/gi,
  /madame\s*x/gi,
  /studio\.madamex\.band/gi
];
const ALLOWED_EXT = new Set([".ts", ".tsx", ".js", ".mjs", ".py", ".html", ".css", ".md", ".yml", ".yaml"]);

const findings = [];

function walk(base) {
  for (const entry of readdirSync(base)) {
    const full = join(base, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    if (!ALLOWED_EXT.has(extname(full))) continue;
    const content = readFileSync(full, "utf8");
    for (const regex of BLOCKED_PATTERNS) {
      regex.lastIndex = 0;
      const match = regex.exec(content);
      if (match) {
        findings.push({ file: full, token: match[0] });
        break;
      }
    }
  }
}

for (const dir of SCAN_DIRS) {
  walk(join(ROOT, dir));
}

if (findings.length > 0) {
  console.error("Brand hardcodes detected. Move these values to configuration:");
  for (const item of findings) {
    console.error(`- ${item.file}: ${item.token}`);
  }
  process.exit(1);
}

console.log("No blocked brand hardcodes found.");
