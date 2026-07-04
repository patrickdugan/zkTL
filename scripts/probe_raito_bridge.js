'use strict';

const { parseArgs, writeRaitoBridgeProbe } = require('../src/raito_bridge_probe');

writeRaitoBridgeProbe(parseArgs(process.argv.slice(2)))
  .then(({ outPath, probe }) => {
    console.log(JSON.stringify({
      ok: probe.bridgeCore.ready,
      outPath,
      bridgeProbeId: probe.bridgeProbeId,
      raitoBridgeRpc: probe.bridgeCore.raitoBridgeRpc,
      headHeight: probe.bridgeCore.headHeight,
      headStatus: probe.bridgeCore.endpoints.head.status,
      rootsStatus: probe.bridgeCore.endpoints.roots.status
    }, null, 2));
    if (!probe.bridgeCore.ready) process.exitCode = 1;
  })
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
