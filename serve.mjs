// Shows the latest report on the Sprite's own URL. It can read one file and nothing else.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const report=new URL('live.html',import.meta.url);
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"};
export const app=(file=report)=>createServer(async(req,res)=>{
  if(!['GET','HEAD'].includes(req.method)||req.url.split('?')[0]!=='/'){res.writeHead(404,headers).end('Not found');return}
  let page,status=200;
  try{page=await readFile(file)}
  catch{status=503;page='<!doctype html><title>Spare Hour</title><p>No report yet. The first scan has not finished.</p>'}
  res.writeHead(status,headers).end(req.method==='HEAD'?undefined:page);
});
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)app().listen(8080);
