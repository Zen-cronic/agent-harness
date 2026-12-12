#!/usr/bin/env node
// Check every skills/*/SKILL.md: frontmatter with a name that matches its folder and a description
// that says when to use it. Also checks that every skill, workflow and agent named in profiles/*.txt exists. For CI.
// Usage: node scripts/check-skills.mjs   (exit 1 on any problem)

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const skills = readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();

for (const skill of skills) {
  const file = path.join(ROOT, 'skills', skill, 'SKILL.md');
  if (!existsSync(file)) { problems.push(`skills/${skill}: no SKILL.md`); continue; }
  const text = readFileSync(file, 'utf8');
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) { problems.push(`skills/${skill}/SKILL.md: no frontmatter`); continue; }
  const name = m[1].match(/^name:\s*(.+)$/m)?.[1].trim();
  const description = m[1].match(/^description:\s*(.+)$/m)?.[1].trim();
  if (!name) problems.push(`skills/${skill}/SKILL.md: frontmatter has no name`);
  else if (name !== skill) problems.push(`skills/${skill}/SKILL.md: name "${name}" does not match the folder`);
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) problems.push(`skills/${skill}/SKILL.md: name must be lowercase words joined by hyphens, at most 64 characters`);
  if (!description) problems.push(`skills/${skill}/SKILL.md: frontmatter has no description`);
  else {
    if (!/\bUse (when|for|at|whenever)\b/.test(description)) problems.push(`skills/${skill}/SKILL.md: description needs a "Use when..." trigger`);
    if (description.length > 1024) problems.push(`skills/${skill}/SKILL.md: description is ${description.length} characters (max 1024)`);
  }
}

for (const profile of readdirSync(path.join(ROOT, 'profiles')).filter(f => f.endsWith('.txt'))) {
  for (const raw of readFileSync(path.join(ROOT, 'profiles', profile), 'utf8').split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const tagged = line.match(/^(workflow|agent|script):(.+)$/);
    if (tagged) {
      const file = tagged[1] === 'script'
        ? path.join(ROOT, 'scripts', tagged[2])
        : path.join(ROOT, tagged[1] === 'workflow' ? 'workflows' : 'agents', `${tagged[2]}.md`);
      if (!existsSync(file)) problems.push(`profiles/${profile}: ${tagged[1]} "${tagged[2]}" does not exist`);
    } else if (line && line !== '*' && !skills.includes(line)) problems.push(`profiles/${profile}: "${line}" is not a skill`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`check-skills: ${skills.length} skills ok`);
