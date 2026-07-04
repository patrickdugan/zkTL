'use strict';

const { writeDemoArtifacts, verifyTradeLayerCairoBatchCheckpoint } = require('../src');

const { artifactPath, reportPath, checkpoint } = writeDemoArtifacts();
const verification = verifyTradeLayerCairoBatchCheckpoint(checkpoint);
if (!verification.ok) {
  throw new Error(`demo checkpoint failed verification: ${verification.reason}`);
}

console.log(JSON.stringify({
  ok: true,
  checkpointId: checkpoint.checkpointId,
  artifactPath,
  reportPath
}, null, 2));
