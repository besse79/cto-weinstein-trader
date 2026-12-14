import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
export const dynamic='force-dynamic';
export async function GET(req:Request){
 const query=new URL(req.url).searchParams;
 const horizon=query.get('weeks'),mode=query.get('mode');
 if((mode!=='entier'&&mode!=='fraction')||
    (horizon!=='4'&&horizon!=='8'&&horizon!=='12'&&horizon!=='26'))
   return Response.json({error:'Paramètres invalides'},{status:400});
 try{
  const path=process.env.WEINSTEIN_PORTFOLIO_ARCHIVE;
  if(!path)throw Error('No archive configured');
  const raw=await readFile(path);
  if(createHash('sha256').update(raw).digest('hex')!=='198505cc3e5b48d4aa70d93e1a5731d43e02c18807a02bcfc6a3b6c094530f28')
   throw Error('Archive changed');
  const archive=JSON.parse(raw.toString());
  return Response.json({historicalOnly:true,asOf:'2026-11-13',mode,
  result:archive[mode][horizon],executionAuthorized:false});
 }catch{
  return Response.json({error:'Archive indisponible'},{status:503});
 }
}
