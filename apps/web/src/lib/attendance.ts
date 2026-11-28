import type { BrowserApi } from './api.js';
export function localTime(value:string|null,timezone:string) {return value ? new Date(value).toLocaleString('en-IN',{timeZone:timezone,day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'Unknown';}
export function hours(seconds:number) {return (seconds/3600).toLocaleString('en-IN',{maximumFractionDigits:2});}
export function localToday(timezone='Asia/Kolkata') {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  return ['year','month','day'].map(key=>parts.find(p=>p.type===key)!.value).join('-');
}
export async function downloadCsv(client:BrowserApi,outlet:string,from:string,to:string) {
  const blob=await client.request<Blob>('/admin/export?outlet_id='+outlet+'&from_date='+from+'&to_date='+to);
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='Markora-'+from+'-'+to+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function downloadArchive(client:BrowserApi,id:string,outletCode:string,date:string) {
  const blob=await client.request<Blob>('/admin/archives/'+encodeURIComponent(id)+'/download');
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='attendance_'+outletCode+'_'+date+'.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
