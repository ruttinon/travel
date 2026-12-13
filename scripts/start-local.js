'use strict';

const {spawnSync} = require('node:child_process');
const {existsSync} = require('node:fs');
const path = require('node:path');

function start() {
  const root = path.resolve(__dirname, '..');
  process.chdir(root);

  if (existsSync('.env.goaround.local')) process.loadEnvFile('.env.goaround.local');
  if (process.env.GOAROUND_AUTH_ENV_FILE) process.loadEnvFile(process.env.GOAROUND_AUTH_ENV_FILE);

  const port = Number(process.env.PORT || 58255);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('Set PORT to a number between 1024 and 65535 in .env.goaround.local.');
  }
  const origin = `http://localhost:${port}`;
  const data = path.resolve(process.env.UNFOLD_DATA_DIR || 'preview-data');
  Object.assign(process.env, {
    PORT: String(port),
    UNFOLD_DATA_DIR: data,
    UNFOLD_PREVIEW_ROLES: '1',
    UNFOLD_SEED_CHIANG_MAI: '1',
    UNFOLD_STAGING: '0',
    TRAVAL_ENABLE_DEMO_AUTH: '0',
    TRAVAL_FACEBOOK_LOCAL_URL: process.env.TRAVAL_FACEBOOK_LOCAL_URL || origin
  });

  if (!existsSync(path.join(data, 'osm-places.sqlite'))) {
    const result = spawnSync(process.execPath, ['scripts/osm/import_osm_places.js'], {stdio: 'inherit'});
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Could not prepare the local map database.');
  }

  const backend = require('../backend/server.js');
  backend.server.once('listening', () => console.log(`[GOAROUND] ${origin}/login.html`));
  backend.listen(port, 0);
}

try {
  start();
} catch (error) {
  console.error(`[GoAround] ${error.message}`);
  process.exitCode = 1;
}
