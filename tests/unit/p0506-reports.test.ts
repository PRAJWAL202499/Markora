import { describe, expect, it } from 'vitest';
import { activeOpenApi, correctionOperationSchema } from '@markora/contracts';
import { csvCell, csvRows } from '../../apps/api/src/modules/reports/service.js';
describe('safe CSV and strict correction contracts',()=>{
  it.each(['=','+','-','@','\t','\r'])('neutralizes a cell beginning with %j',prefix=>{expect(csvCell(prefix+'formula')).toBe('"\''+prefix+'formula"');});
  it('quotes commas, embedded quotes, CRLF and empty cells without altering normal data',()=>{expect(csvRows([['Name','Value'],['normal','a,b"c\r\nd'],['',null]])).toBe('"Name","Value"\r\n"normal","a,b""c\r\nd"\r\n"",""\r\n');});
  it('documents CSV and jobs correctly and rejects incompatible operation fields',()=>{
    const spec=activeOpenApi();expect(spec.paths['/admin/export']!.get).toHaveProperty('responses.200.content.text/csv');expect(spec.paths['/jobs/scan-stale-sessions']!.post).toHaveProperty('security',[{JobBearer:[]},{UserBearer:[]}]);
    expect(correctionOperationSchema.safeParse({kind:'ADD',intent:'IN',effective_at:'2026-11-18T04:00:00Z',target_id:'11111111-1111-4111-8111-111111111111'}).success).toBe(false);
  });
});
