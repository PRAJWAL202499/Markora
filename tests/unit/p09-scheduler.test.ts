import { describe, expect, it } from 'vitest';
// Infrastructure HTTP simulation only; no proof of a live archive or provider job.
// @ts-expect-error standalone operator JavaScript intentionally has no runtime dependency/type package
import { invokeArchive, scheduledRunId } from '../../scripts/invoke-archive.mjs';
describe('P09 protected scheduler client', () => {
  it('retains one UUID/body across transport uncertainty and GitHub reruns', async () => {
    const id = scheduledRunId('synthetic/repo:12');
    expect(scheduledRunId('synthetic/repo:12')).toBe(id);
    expect(scheduledRunId('synthetic/repo:13')).not.toBe(id);
    const requests: { url: string; options: RequestInit }[] = [];
    const result = await invokeArchive({origin:'https://staging.invalid',token:'A'.repeat(43),runId:id,
      fetcher:async(url:string,options:RequestInit)=>{requests.push({url,options});if(requests.length===1)throw new Error('lost response');return Response.json({data:{run_id:id,status:'COMPLETED',processed_count:1,verified_count:1,failed_count:0,remaining:false}});}});
    expect(result.status).toBe('COMPLETED');expect(requests).toHaveLength(2);
    expect(requests[0]!.url).toBe('https://staging.invalid/api/v1/jobs/archive-attendance');
    expect(requests[0]!.options.body).toBe(requests[1]!.options.body);
    expect(JSON.parse(String(requests[0]!.options.body))).toEqual({run_id:id,max_dates:10});
    expect(requests[0]!.options).toMatchObject({method:'POST',redirect:'error',headers:{Authorization:'Job '+'A'.repeat(43)}});
  });
  it('rejects unsafe origin/configuration before sending and reports failed business results', async () => {
    let calls=0;
    const config={origin:'http://staging.invalid',token:'A'.repeat(43),runId:scheduledRunId('fake'),fetcher:async()=>{calls++;return Response.json({});}};
    await expect(invokeArchive(config)).rejects.toThrow();expect(calls).toBe(0);
    await expect(invokeArchive({...config,origin:'https://staging.invalid',fetcher:async()=>Response.json({data:{run_id:config.runId,status:'COMPLETED',processed_count:1,verified_count:0,failed_count:1,remaining:true}})})).rejects.toThrow('incomplete');
  });
});
