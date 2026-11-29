import {scanMkdResearch} from '../../../../src/mkd-scanner.mjs';
export const dynamic='force-dynamic';

/** Explicit, opt-in MKD research scan. Never reads or writes the paper ledger. */
export async function GET(request:Request){
 const p=new URL(request.url).searchParams;
 if(process.env.MKD_READ_ONLY_ENABLED!=='true')
  return Response.json({error:'MKD research disabled'},{status:404});
 const symbol=p.get('symbol')??'',mic=p.get('mic')??'',currency=p.get('currency')??'';
 const start=p.get('start')??'',end=p.get('end')??'',asOf=p.get('as_of')??new Date().toISOString();
 const mode=p.get('mode')??'certified';
 if(!/^[A-Z0-9.^-]{1,24}$/.test(symbol)||!/^[A-Z0-9]{4}$/.test(mic)||
  !['EUR','USD'].includes(currency)||!['certified','observed'].includes(mode)||
  !/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||
  !Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end))||start>end||
  Date.parse(end)-Date.parse(start)>366*86400000)
  return Response.json({error:'Invalid research scan parameters'},{status:400});
 try{
  const result=await scanMkdResearch({baseUrl:process.env.MKD_API_URL||'',symbol,mic,start,end,asOf,
   benchmarkSymbol:currency==='EUR'?'EXSA.DE':'SPY',benchmarkMic:currency==='EUR'?'XETR':'ARCX',observed:mode==='observed'});
  if(result.currency!==currency)throw Error('Requested currency mismatch');
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
 }catch{
  return Response.json({error:'MKD research scan unavailable',paperEligible:false,executionAuthorized:false},{status:503});
 }
}
