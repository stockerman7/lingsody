#!/usr/bin/env node
// Generates target-specific manifest.json from manifest.base.json.
// Usage: node scripts/build-manifest.mjs --target=unified|disney|netflix [--out=manifest.json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPTIONAL_AI_HOST_PERMISSIONS } from '../src/core/ai-providers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const YOUTUBE_OPTIONAL_HOST_PERMISSION = 'https://www.youtube.com/*';

const TARGET_CONFIGS = {
  unified: {
    extraOptionalHostPermissions: [YOUTUBE_OPTIONAL_HOST_PERMISSION],
    commands: {
      'toggle-extension': {
        suggested_key: {
          default: 'Alt+Shift+L',
          mac: 'Alt+Shift+L',
        },
        description: '__MSG_cmdToggleExtension__',
      },
      'toggle-side-panel': {
        suggested_key: {
          default: 'Alt+Shift+S',
          mac: 'Alt+Shift+S',
        },
        description: '__MSG_cmdToggleSidePanel__',
      },
      'run-ai-sync': {
        description: '__MSG_cmdRunAiSync__',
      },
    },
    host_permissions: [
      'https://*.disneyplus.com/*',
      'https://www.netflix.com/*',
      'https://*.nflxvideo.net/*',
      'https://generativelanguage.googleapis.com/*',
    ],
    content_scripts: [
      {
        matches: ['https://*.disneyplus.com/*'],
        js: [
          'src/platforms/disney/main/network-bridge.js',
          'src/platforms/disney/main/player-bridge.js',
        ],
        run_at: 'document_start',
        world: 'MAIN',
      },
      {
        matches: ['https://www.netflix.com/*'],
        js: ['src/platforms/netflix/main/netflix-bridge.js'],
        run_at: 'document_start',
        world: 'MAIN',
      },
      {
        matches: ['https://*.disneyplus.com/*', 'https://www.netflix.com/*'],
        js: ['src/content/loader.js'],
        run_at: 'document_idle',
        world: 'ISOLATED',
      },
    ],
    web_accessible_resources: [
      {
        resources: [
          'src/content/*',
          'src/core/*',
          'src/platforms/*',
          'src/storage/*',
          'src/ui/*',
        ],
        matches: [
          'https://*.disneyplus.com/*',
          'https://www.netflix.com/*',
          'https://www.youtube.com/*',
        ],
      },
    ],
  },
  disney: {
    commands: {
      'toggle-extension': {
        suggested_key: {
          default: 'Alt+Shift+D',
          mac: 'Alt+Shift+D',
        },
        description: '__MSG_cmdToggleExtension__',
      },
      'toggle-side-panel': {
        suggested_key: {
          default: 'Alt+Shift+S',
          mac: 'Alt+Shift+S',
        },
        description: '__MSG_cmdToggleSidePanel__',
      },
      'run-ai-sync': {
        description: '__MSG_cmdRunAiSync__',
      },
    },
    host_permissions: [
      'https://*.disneyplus.com/*',
      'https://generativelanguage.googleapis.com/*',
    ],
    content_scripts: [
      {
        matches: ['https://*.disneyplus.com/*'],
        js: [
          'src/platforms/disney/main/network-bridge.js',
          'src/platforms/disney/main/player-bridge.js',
        ],
        run_at: 'document_start',
        world: 'MAIN',
      },
      {
        matches: ['https://*.disneyplus.com/*'],
        js: ['src/content/loader.js'],
        run_at: 'document_idle',
        world: 'ISOLATED',
      },
    ],
    web_accessible_resources: [
      {
        resources: [
          'src/content/*',
          'src/core/*',
          'src/platforms/contract.js',
          'src/platforms/registry.js',
          'src/platforms/disney/*',
          'src/storage/*',
          'src/ui/*',
        ],
        matches: ['https://*.disneyplus.com/*'],
      },
    ],
  },
  netflix: {
    commands: {
      'toggle-extension': {
        description: '__MSG_cmdToggleExtension__',
      },
      'toggle-side-panel': {
        description: '__MSG_cmdToggleSidePanel__',
      },
      'run-ai-sync': {
        description: '__MSG_cmdRunAiSync__',
      },
    },
    host_permissions: [
      'https://www.netflix.com/*',
      'https://*.nflxvideo.net/*',
      'https://generativelanguage.googleapis.com/*',
    ],
    content_scripts: [
      {
        matches: ['https://www.netflix.com/*'],
        js: ['src/platforms/netflix/main/netflix-bridge.js'],
        run_at: 'document_start',
        world: 'MAIN',
      },
      {
        matches: ['https://www.netflix.com/*'],
        js: ['src/content/loader.js'],
        run_at: 'document_idle',
        world: 'ISOLATED',
      },
    ],
    web_accessible_resources: [
      {
        resources: [
          'src/content/*',
          'src/core/*',
          'src/platforms/contract.js',
          'src/platforms/registry.js',
          'src/platforms/netflix/*',
          'src/storage/*',
          'src/ui/*',
        ],
        matches: ['https://www.netflix.com/*'],
      },
    ],
  },
};

export function buildManifestObject(baseManifest, target = 'unified') {
  const cfg = TARGET_CONFIGS[target];
  if (!cfg) {
    throw new Error(`Unsupported target "${target}". Expected one of: ${Object.keys(TARGET_CONFIGS).join(', ')}`);
  }
  const extraOptional = Array.isArray(cfg.extraOptionalHostPermissions)
    ? cfg.extraOptionalHostPermissions
    : [];
  const basePermissions = Array.isArray(baseManifest.permissions) ? baseManifest.permissions : [];
  const permissions =
    target === 'unified'
      ? basePermissions
      : basePermissions.filter((perm) => perm !== 'scripting');
  return {
    ...baseManifest,
    permissions,
    commands: cfg.commands,
    host_permissions: cfg.host_permissions,
    optional_host_permissions: [...OPTIONAL_AI_HOST_PERMISSIONS, ...extraOptional],
    content_scripts: cfg.content_scripts,
    web_accessible_resources: cfg.web_accessible_resources,
  };
}

function parseCliArgs(argv) {
  let target = 'unified';
  let outPath = path.join(ROOT_DIR, 'manifest.json');
  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim();
    } else if (arg.startsWith('--out=')) {
      const raw = arg.slice('--out='.length).trim();
      outPath = path.isAbsolute(raw) ? raw : path.resolve(ROOT_DIR, raw);
    }
  }
  return { target, outPath };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const { target, outPath } = parseCliArgs(process.argv.slice(2));
  const basePath = path.join(ROOT_DIR, 'manifest.base.json');
  const baseManifest = JSON.parse(fs.readFileSync(basePath, 'utf8'));
  const manifest = buildManifestObject(baseManifest, target);
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`[build-manifest] Generated ${path.relative(ROOT_DIR, outPath)} for target="${target}" (v${manifest.version})`);
}
