import { useEffect, useState } from 'react';
import { outletSchema, pageSchema, type Outlet } from '@markora/contracts';
import { useResource } from '../lib/useResource.js';
import { Loading, ResourceError } from './Feedback.js';

const outletsPage = pageSchema(outletSchema);
export function OutletPicker({ value, onChange, activeOnly = false, onMetadata, aggregate = false }: { value: string; onChange: (id: string) => void; activeOnly?: boolean; aggregate?:boolean; onMetadata?: (outlet:Outlet)=>void }) {
  const [cursor, setCursor] = useState<string | null>(null);
  const resource = useResource((aggregate?'/admin/reports/outlets':'/admin/outlets')+'?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), outletsPage);
  useEffect(() => {
    if (!value && resource.data) {
      const first = resource.data.items.find(item => !activeOnly || item.active);
      if (first) onChange(first.id);
    }
  }, [resource.data, value, activeOnly, onChange]);
  useEffect(()=>{const selected=resource.data?.items.find(o=>o.id===value);if(selected)onMetadata?.(selected);},[resource.data,value,onMetadata]);
  if (resource.loading) return <Loading text="Loading outlets…" />;
  if (resource.error) return <ResourceError message={resource.error} retry={resource.refresh} denied={resource.denied} />;
  const outlets = resource.data?.items ?? [];
  return <div className="outlet-picker"><label>Outlet<select aria-label="Outlet" value={value} onChange={event => onChange(event.target.value)} required>
    <option value="">Choose an outlet</option>
    {value && !outlets.some(item => item.id === value) && <option value={value}>Selected outlet</option>}
    {outlets.map(outlet => <option key={outlet.id} value={outlet.id} disabled={activeOnly && !outlet.active}>{outlet.name} · {outlet.code}{outlet.active ? '' : ' (inactive)'}</option>)}
  </select></label>
    {!outlets.length && <p className="field-help">No outlets are available. A super administrator can create one in Outlets.</p>}
    {resource.data?.next_cursor && <button className="text-link" type="button" onClick={() => setCursor(resource.data!.next_cursor)}>More outlets</button>}
    {cursor && <button className="text-link" type="button" onClick={() => setCursor(null)}>First outlets</button>}
  </div>;
}
