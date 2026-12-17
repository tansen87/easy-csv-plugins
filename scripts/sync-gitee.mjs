#!/usr/bin/env node
/**
 * Mirror the release side of this repository to Gitee.
 *
 * GitHub stays the source of truth; Gitee (https://gitee.com/tansen87/easy-csv-plugins)
 * carries the same code (mirrored by scripts/mirror-gitee.sh) plus the release
 * assets the *current* catalog points at:
 *
 *   - <name>-v<version>   one release per plugin in catalog.json, with the raw
 *                         binaries staged in dist/<platform>/ by the workflow
 *   - catalog-<date>      catalog.json + catalog.json.sig
 *
 * Gitee quota worth remembering (free/community tier): a single release
 * attachment may not exceed 100 MB, and *all* attachments in a repository may
 * not exceed 1 GB in total. Re-uploading every historical version would blow
 * past 1 GB, so this script keeps exactly the releases the current catalog
 * references: whatever else is on the Gitee side is pruned first (before the
 * new uploads, to free quota). Older versions remain on GitHub.
 *
 * Usage:
 *   GITEE_TOKEN=... node scripts/sync-gitee.mjs [--dry-run] [--no-prune]
 *
 * Environment:
 *   GITEE_TOKEN   required — Gitee personal access token
 *   GITEE_REPO    default tansen87/easy-csv-plugins
 *   CATALOG_TAG   default catalog-<UTC date, YYYY.MM.DD> (same formula as the
 *                 "Publish catalog release" step in release.yml)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const DRY_RUN = argv.includes("--dry-run");
const NO_PRUNE = argv.includes("--no-prune");

const TOKEN = process.env.GITEE_TOKEN;
if (!TOKEN && !DRY_RUN) fail("GITEE_TOKEN is required");
const REPO = process.env.GITEE_REPO || "tansen87/easy-csv-plugins";
const API = `https://gitee.com/api/v5/repos/${REPO}`;
const DIST = resolve(ROOT, "dist");
const CATALOG = resolve(ROOT, process.env.CATALOG_FILE || "catalog.json");
const CATALOG_TAG = process.env.CATALOG_TAG || `catalog-${utcDateStamp()}`;

function fail(message) {
  console.error(`sync-gitee: ${message}`);
  process.exit(1);
}

function utcDateStamp() {
  return new Date().toISOString().slice(0, 10).replaceAll("-", ".");
}

async function api(method, path, { json, form, allow404 = false } = {}) {
  const headers = { Authorization: `token ${TOKEN}` };
  let body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`${API}${path}`, { method, headers, body });
      const text = await res.text();
      if (res.status === 404 && allow404) return null;
      if (!res.ok) {
        throw new Error(`Gitee API ${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 500)}`);
      }
      return text ? JSON.parse(text) : null;
    } catch (error) {
      lastError = error;
      // Only transport hiccups are worth retrying; an HTTP error from Gitee
      // (bad token, quota exceeded) will not get better on its own.
      if (/HTTP \d+/.test(error.message)) break;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw lastError;
}

function tagCommit(tag) {
  try {
    return execFileSync("git", ["rev-list", "-n", "1", tag], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "main";
  }
}

async function listReleases() {
  const all = [];
  for (let page = 1; ; page += 1) {
    const batch = await api("GET", `/releases?per_page=100&page=${page}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

async function ensureRelease(target) {
  const existing = await api("GET", `/releases/tags/${encodeURIComponent(target.tag)}`, { allow404: true });
  if (!existing) {
    if (DRY_RUN) {
      console.log(`  [dry-run] would create release ${target.tag}`);
      return null;
    }
    const created = await api("POST", "/releases", {
      json: {
        tag_name: target.tag,
        name: target.name,
        body: target.body,
        prerelease: false,
        target_commitish: tagCommit(target.tag),
      },
    });
    console.log(`  created release ${target.tag} (id ${created.id})`);
    return created;
  }
  if (existing.name !== target.name || (existing.body ?? "") !== target.body) {
    if (DRY_RUN) {
      console.log(`  [dry-run] would update release ${target.tag}`);
    } else {
      const updated = await api("PATCH", `/releases/${existing.id}`, {
        json: { tag_name: target.tag, name: target.name, body: target.body, prerelease: false },
      });
      console.log(`  updated release ${target.tag}`);
      return updated;
    }
  }
  return existing;
}

async function syncAttachments(release, files) {
  const existing = (await api("GET", `/releases/${release.id}/attach_files`)) || [];
  const byName = new Map(existing.map((a) => [a.name, a]));

  for (const file of files) {
    const size = statSync(file.path).size;
    const current = byName.get(file.name);
    if (current && Number(current.size) === size) {
      console.log(`  = ${file.name} (${size} bytes) up to date`);
      continue;
    }
    if (DRY_RUN) {
      console.log(`  [dry-run] would upload ${file.name} (${size} bytes)`);
      continue;
    }
    if (current) {
      console.log(`  - replacing ${file.name} (gitee size ${current.size}, local size ${size})`);
      await api("DELETE", `/releases/${release.id}/attach_files/${current.id}`);
    }
    console.log(`  + uploading ${file.name} (${size} bytes)`);
    const form = new FormData();
    form.append("file", new Blob([readFileSync(file.path)]), file.name);
    await api("POST", `/releases/${release.id}/attach_files`, { form });
  }

  const wanted = new Set(files.map((f) => f.name));
  for (const attachment of existing) {
    if (wanted.has(attachment.name)) continue;
    if (DRY_RUN) {
      console.log(`  [dry-run] would remove stale attachment ${attachment.name}`);
      continue;
    }
    console.log(`  - removing stale attachment ${attachment.name}`);
    await api("DELETE", `/releases/${release.id}/attach_files/${attachment.id}`);
  }
}

function buildTargets() {
  if (!existsSync(CATALOG)) fail(`${CATALOG} not found — build the catalog first`);
  const catalog = JSON.parse(readFileSync(CATALOG, "utf8"));
  const targets = [];

  for (const plugin of catalog.plugins || []) {
    const files = Object.entries(plugin.assets || {}).map(([platform, asset]) => {
      const path = join(DIST, platform, asset.file);
      if (!existsSync(path)) fail(`missing staged binary ${path} (plugin ${plugin.name}, platform ${platform})`);
      return { name: asset.urls[0].split("/").pop(), path };
    });
    targets.push({
      kind: "plugin",
      tag: `${plugin.name}-v${plugin.version}`,
      name: `${plugin.name} ${plugin.version}`,
      body: `Easy CSV plugin \`${plugin.name}\` ${plugin.version} — installed by the app, see the repository README.`,
      files,
    });
  }

  const sigPath = `${CATALOG}.sig`;
  if (!existsSync(sigPath)) fail(`${sigPath} not found — sign the catalog first`);
  targets.push({
    kind: "catalog",
    tag: CATALOG_TAG,
    name: `catalog ${CATALOG_TAG}`,
    body: "Signed plugin catalog. Fetch: /releases/latest/download/catalog.json",
    files: [
      { name: "catalog.json", path: CATALOG },
      { name: "catalog.json.sig", path: sigPath },
    ],
  });

  // Gitee's per-attachment ceiling; fail before uploading anything half-way.
  for (const target of targets) {
    for (const file of target.files) {
      const size = statSync(file.path).size;
      if (size > 100 * 1024 * 1024) {
        fail(`${target.tag}/${file.name} is ${size} bytes — Gitee rejects attachments above 100 MB`);
      }
    }
  }
  return targets;
}

const targets = buildTargets();
const keepTags = new Set(targets.map((t) => t.tag));
console.log(`sync-gitee: target repository https://gitee.com/${REPO}`);
console.log(`sync-gitee: keeping ${targets.length} release(s): ${[...keepTags].join(", ")}`);

if (!NO_PRUNE) {
  // Prune first: Gitee caps the total attachment size of a repository, so old
  // releases have to go before the new binaries are uploaded.
  const existing = await listReleases();
  for (const release of existing) {
    if (keepTags.has(release.tag_name)) continue;
    if (DRY_RUN) {
      console.log(`  [dry-run] would prune stale Gitee release ${release.tag_name}`);
      continue;
    }
    console.log(`  pruning stale Gitee release ${release.tag_name} (id ${release.id})`);
    await api("DELETE", `/releases/${release.id}`);
  }
}

for (const target of targets) {
  console.log(`sync-gitee: ${target.tag}`);
  const release = await ensureRelease(target);
  if (!release && !DRY_RUN) fail(`could not create ${target.tag}`);
  if (release) await syncAttachments(release, target.files);
  else for (const f of target.files) console.log(`  [dry-run] would upload ${f.name}`);
}

console.log(
  DRY_RUN
    ? "sync-gitee: dry run complete — nothing was changed"
    : `sync-gitee: done — https://gitee.com/${REPO}/releases`,
);