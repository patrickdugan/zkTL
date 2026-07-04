'use strict';

const fs = require('fs');
const path = require('path');
const { hashCanonical } = require('./hash_utils');

const DEFAULT_TESTNET4_BRIDGE_RPC = 'http://127.0.0.1:5000';

function parseArgs(argv) {
  const out = {
    raitoBridgeRpc: process.env.RAITO_BRIDGE_RPC || DEFAULT_TESTNET4_BRIDGE_RPC,
    out: path.join('artifacts', 'raito_testnet4_bridge_latest.json')
  };
  for (const arg of argv) {
    if (arg.startsWith('--raito-bridge-rpc=')) out.raitoBridgeRpc = arg.slice('--raito-bridge-rpc='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
  }
  return out;
}

async function fetchJson(baseUrl, route, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}${route}`, {
      signal: controller.signal,
      headers: { accept: 'application/json' }
    });
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch (_err) {
      // Preserve non-JSON bodies for diagnostics.
    }
    return {
      ok: res.ok,
      status: res.status,
      body
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err.message
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeRaitoBridge(options = {}) {
  const raitoBridgeRpc = options.raitoBridgeRpc || DEFAULT_TESTNET4_BRIDGE_RPC;
  const [head, roots] = await Promise.all([
    fetchJson(raitoBridgeRpc, '/head', options.timeoutMs),
    fetchJson(raitoBridgeRpc, '/roots', options.timeoutMs)
  ]);
  const headHeight = typeof head.body === 'number' ? head.body : null;
  const bridgeCore = {
    protocol: 'tlzk_raito_testnet4_bridge_probe_v1',
    raitoBridgeRpc,
    checkedAt: new Date().toISOString(),
    endpoints: {
      head,
      roots
    },
    headHeight,
    ready: Boolean(head.ok && roots.ok && Number.isSafeInteger(headHeight))
  };
  return {
    kind: 'tlzk_raito_testnet4_bridge_probe',
    bridgeProbeId: hashCanonical(bridgeCore),
    bridgeCore
  };
}

async function writeRaitoBridgeProbe(options = {}) {
  const probe = await probeRaitoBridge(options);
  const outPath = path.resolve(options.out || path.join('artifacts', 'raito_testnet4_bridge_latest.json'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(probe, null, 2)}\n`);
  return {
    outPath,
    probe
  };
}

module.exports = {
  DEFAULT_TESTNET4_BRIDGE_RPC,
  parseArgs,
  fetchJson,
  probeRaitoBridge,
  writeRaitoBridgeProbe
};
