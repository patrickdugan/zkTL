'use strict';

const { parseArgs, writeRaitoFetchJobs } = require('../src/raito_fetch_jobs');

const args = parseArgs(process.argv.slice(2));
const { outPath, scriptPath, jobSet } = writeRaitoFetchJobs(args);

console.log(JSON.stringify({
  ok: true,
  outPath,
  scriptPath,
  jobSetId: jobSet.jobSetId,
  jobs: jobSet.jobCore.jobs.length,
  statuses: jobSet.jobCore.jobs.reduce((acc, job) => {
    acc[job.status] = (acc[job.status] || 0) + 1;
    return acc;
  }, {})
}, null, 2));
