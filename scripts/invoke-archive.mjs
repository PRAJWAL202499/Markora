import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function scheduledRunId(identity) {
  const bytes = createHash('sha256').update('Markora-staging-archive:' + identity).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex');
  return [h.slice(0,8), h.slice(8,12), h.slice(12,16), h.slice(16,20), h.slice(20)].join('-');
}
export async function invokeArchive({ origin, token, runId, bypass, fetcher = fetch }) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password || !/^[A-Za-z0-9_-]{43}$/.test(token ?? '') ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(runId ?? '')) throw new Error('Invalid private staging invocation configuration');
  const body = JSON.stringify({ run_id: runId, max_dates: 10 });
  let result;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetcher(origin + '/api/v1/jobs/archive-attendance', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(65000), body,
        headers: { 'Content-Type': 'application/json', Authorization: 'Job ' + token, ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}) }
      });
      if (!response.ok) throw new Error('HTTP invocation failed');
      const payload = await response.json(); result = payload.data;
      if (result?.run_id !== runId || !['RUNNING','COMPLETED','FAILED'].includes(result?.status)) throw new Error('Invalid job result');
      if (!['processed_count','verified_count','failed_count'].every(key => Number.isSafeInteger(result[key]) && result[key] >= 0) || typeof result.remaining !== 'boolean') throw new Error('Invalid job counts');
      if (result.status === 'COMPLETED' && result.failed_count === 0) return result;
    } catch { /* Exact same body/UUID on uncertain transport; never disclose provider response. */ }
  }
  throw new Error('Archive invocation failed or incomplete; inspect durable job status and resume the same run UUID');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runId = process.env.MARKORA_ARCHIVE_RUN_ID || (process.env.MARKORA_RUN_IDENTITY ? scheduledRunId(process.env.MARKORA_RUN_IDENTITY) : '');
  invokeArchive({ origin: process.env.MARKORA_STAGING_ORIGIN, token: process.env.JOB_TOKEN, runId, bypass: process.env.VERCEL_AUTOMATION_BYPASS_SECRET })
    .then(result => console.log(JSON.stringify({ run_id: runId, status: result.status, processed_count: result.processed_count, verified_count: result.verified_count, remaining: result.remaining })))
    .catch(() => { console.error('FAIL staging archive run ' + (/^[0-9a-f-]{36}$/.test(runId) ? runId : 'unconfigured') + '; inspect private deployment/job logs'); process.exitCode = 1; });
}
