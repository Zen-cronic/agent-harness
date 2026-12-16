#!/usr/bin/env node
// Render each agent in agents/*.md into the formats each tool reads, and copy shared rules into place.
//
//   node scripts/sync-agents.mjs           write the generated files
//   node scripts/sync-agents.mjs --check   exit 1 if any generated file is missing or stale (for CI)
//
// Outputs
//   .claude/agents/<name>.md      Claude Code subagent (frontmatter: name, description, tools, model)
//   .codex/agents/<name>.toml     Codex custom agent (name, description, developer_instructions, model_reasoning_effort)
//   .opencode/agents/<name>.md    OpenCode subagent (name, description, mode: subagent; edit denied when the
//                                 agent's claude_tools has no Edit or Write)
//   skills/designer/SKILL.md      the block between the hard-rules markers, from skills/designer/hard-rules.md
//
// Agent source format: a small frontmatter of `key: value` lines, then the body.
//   name, description                     required
//   claude_tools, claude_model            optional, for the Claude Code file
//   claude_skills                         optional, skills the Claude Code agent preloads
//   claude_hook_pretool_bash              optional, a command run as a PreToolUse hook on every Bash call
//   codex_model, codex_model_reasoning_effort, codex_sandbox_mode   optional, for the Codex file
//   rules                                 AGENTS.md (its hard-rules block) or a path to a rules file
// The rules text is appended to the body, between hard-rules markers, in every rendered file.
// Plain Node, no dependencies.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const START = /<!-- hard-rules:start[^>]*-->/;
const END = '<!-- hard-rules:end -->';

const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');

function parseSource(rel) {
  const text = read(rel);
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${rel}: missing frontmatter`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) throw new Error(`${rel}: bad frontmatter line "${line}"`);
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  for (const key of ['name', 'description']) if (!meta[key]) throw new Error(`${rel}: frontmatter needs ${key}`);
  if (meta.name !== path.basename(rel, '.md')) throw new Error(`${rel}: name must match the file name`);
  return { meta, body: m[2].trim() };
}

// The rules text a source asks for
function rulesText(spec) {
  if (!spec) return '';
  if (spec === 'AGENTS.md') {
    const text = read('AGENTS.md');
    const start = text.match(START);
    const end = text.indexOf(END);
    if (!start || end < 0) throw new Error('AGENTS.md: hard-rules markers not found');
    return text.slice(start.index + start[0].length, end).trim();
  }
  // A rules file: drop its own top heading, the agent body already has one
  return read(spec).replace(/^##? [^\n]*\n+/, '').trim();
}

const rulesBlock = (spec, text) =>
  `<!-- hard-rules:start (copied from ${spec} by scripts/sync-agents.mjs. Edit that file, not this block) -->\n${text}\n${END}`;

const yamlString = s => JSON.stringify(s);

function claudeFile(meta, body) {
  const lines = ['---', `name: ${meta.name}`, `description: ${yamlString(meta.description)}`];
  if (meta.claude_tools) lines.push(`tools: ${meta.claude_tools}`);
  if (meta.claude_model) lines.push(`model: ${meta.claude_model}`);
  if (meta.claude_skills) lines.push(`skills: ${meta.claude_skills}`);
  if (meta.claude_hook_pretool_bash) {
    lines.push('hooks:', '  PreToolUse:', '    - matcher: "Bash"', '      hooks:', '        - type: command',
      `          command: ${yamlString(meta.claude_hook_pretool_bash)}`);
  }
  lines.push('---', `<!-- Generated from agents/${meta.name}.md by scripts/sync-agents.mjs. Edit the source, then run it. -->`, '', body, '');
  return lines.join('\n');
}

function tomlString(s) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
}

function tomlMultiline(s) {
  if (!s.includes("'''")) return `'''\n${s}\n'''`;
  return '"""\n' + s.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"') + '\n"""';
}

function codexFile(meta, body) {
  const lines = [`# Generated from agents/${meta.name}.md by scripts/sync-agents.mjs. Edit the source, then run it.`,
    `name = ${tomlString(meta.name)}`, `description = ${tomlString(meta.description)}`];
  if (meta.codex_model) lines.push(`model = ${tomlString(meta.codex_model)}`);
  if (meta.codex_model_reasoning_effort) lines.push(`model_reasoning_effort = ${tomlString(meta.codex_model_reasoning_effort)}`);
  if (meta.codex_sandbox_mode) lines.push(`sandbox_mode = ${tomlString(meta.codex_sandbox_mode)}`);
  lines.push(`developer_instructions = ${tomlMultiline(body)}`, '');
  return lines.join('\n');
}

function opencodeFile(meta, body) {
  const lines = ['---', `name: ${meta.name}`, `description: ${yamlString(meta.description)}`, 'mode: subagent'];
  const tools = (meta.claude_tools || '').split(',').map(t => t.trim());
  if (meta.claude_tools && !tools.includes('Edit') && !tools.includes('Write')) {
    lines.push('permissions:', '  - action: edit', '    resource: "*"', '    effect: deny');
  }
  lines.push('---', `<!-- Generated from agents/${meta.name}.md by scripts/sync-agents.mjs. Edit the source, then run it. -->`, '', body, '');
  return lines.join('\n');
}

// Replace the block between the markers in a file's text
function withRules(text, spec, rules, file) {
  const start = text.match(START);
  const end = text.indexOf(END);
  if (!start || end < 0) throw new Error(`${file}: hard-rules markers not found`);
  return text.slice(0, start.index) + rulesBlock(spec, rules) + text.slice(end + END.length);
}

function plan() {
  const out = new Map();
  const sources = readdirSync(path.join(ROOT, 'agents')).filter(f => f.endsWith('.md')).sort();
  for (const file of sources) {
    const { meta, body } = parseSource(`agents/${file}`);
    const full = meta.rules ? `${body}\n\n${rulesBlock(meta.rules, rulesText(meta.rules))}` : body;
    out.set(`.claude/agents/${meta.name}.md`, claudeFile(meta, full));
    out.set(`.codex/agents/${meta.name}.toml`, codexFile(meta, full));
    out.set(`.opencode/agents/${meta.name}.md`, opencodeFile(meta, full));
  }
  // Skills whose SKILL.md carries a copy of their hard-rules.md
  for (const skill of readdirSync(path.join(ROOT, 'skills'))) {
    const rules = `skills/${skill}/hard-rules.md`;
    if (!existsSync(path.join(ROOT, rules))) continue;
    const target = `skills/${skill}/SKILL.md`;
    out.set(target, withRules(read(target), rules, read(rules).trim(), target));
  }
  return out;
}

const files = plan();
const stale = [];
for (const [rel, content] of files) {
  const full = path.join(ROOT, rel);
  const current = existsSync(full) ? readFileSync(full, 'utf8') : null;
  if (current === content) continue;
  stale.push(rel);
  if (!CHECK) {
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
}
// Generated files whose source is gone
for (const dir of ['.claude/agents', '.codex/agents', '.opencode/agents']) {
  const full = path.join(ROOT, dir);
  if (!existsSync(full)) continue;
  for (const f of readdirSync(full)) if (!files.has(`${dir}/${f}`)) stale.push(`${dir}/${f} (no source in agents/; delete it)`);
}

if (CHECK) {
  if (stale.length) {
    console.error(`sync-agents: ${stale.length} file(s) out of date. Run node scripts/sync-agents.mjs and commit:\n` + stale.map(s => `  ${s}`).join('\n'));
    process.exit(1);
  }
  console.log(`sync-agents: ${files.size} generated file(s) up to date`);
} else {
  console.log(stale.length ? `sync-agents: wrote ${stale.length} file(s):\n` + stale.map(s => `  ${s}`).join('\n') : 'sync-agents: nothing to change');
}
