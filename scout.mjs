import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {advise,connect,order,rank} from './advise.mjs';

const directory='http://sprite.internal/v1/gateway/list?provider=';
// The connector may hold wider GitHub rights than this needs, so only these two public reads are allowed.
const allowed=/^\/(?:search\/issues\?|repos\/[\w.-]+\/[\w.-]+\/issues\/\d+\/comments\?)/;
const money=/(?:[$€₹]\s?\d+(?:,\d+)*(?:\.\d+)?(?:k\b)?|\bUSD\s?\d+(?:,\d+)*)/i;
const slug=/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/;
function parts(url){
  const m=slug.exec(url);
  if(!m || m[1].split('/').some(x=>x==='.'||x==='..'))throw Error('Expected public GitHub issue URL');
  return m;
}
let gateway;
export async function findGateway(provider,get=fetch){
  let reply;
  try{reply=await get(directory+provider,{signal:AbortSignal.timeout(15000)})}
  catch{throw Error('No connector gateway here. Run live mode on a Sprite.')}
  if(!reply.ok)throw Error('Connector list returned '+reply.status);
  const found=((await reply.json()).connections||[]).find(c=>c.provider===provider)?.gateway_base_url||'';
  if(!/^http:\/\/sprite\.internal\/v1\/gateway\/([a-z]+)\/[\w-]+$/.test(found)||found.split('/')[5]!==provider)
    throw Error(`Add a ${provider} connector in Fly and allow this Sprite to use it.`);
  return found;
}
// The connector can search private issues, so every search has to say it wants public ones only.
export function permitted(route){
  if(!allowed.test(route))return false;
  const url=new URL(route,'http://check');
  if(url.pathname!=='/search/issues')return true;
  const words=(url.searchParams.getAll('q').join(' ')).toLowerCase().split(/\s+/);
  return words.includes('is:public')&&!words.some(word=>word==='or'||/is:private|[()]/.test(word));
}
export async function request(route){
  if(!permitted(route))throw Error('Blocked: only public issue search and comments are read');
  gateway??=await findGateway('github');
  const response=await fetch(gateway+route,{
    redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'SpareHour-scout'},
    signal:AbortSignal.timeout(15000)});
  if(!response.ok) throw Error('GitHub connector returned '+response.status);
  return response.json();
}
const open='is:issue is:open is:public no:assignee archived:false label:"💎 Bounty"';
async function find(get,q,extra){
  const found=await get('/search/issues?'+new URLSearchParams({q,sort:'updated',order:'desc',...extra}));
  if(!Array.isArray(found.items)||found.incomplete_results)throw Error('Incomplete search. Retry later.');
  return found.items;
}
export function pick(items,perRepo=2,limit=24){
  const seen=new Set(),count={};
  return items.filter(({html_url})=>{
    const repo=parts(html_url)[1];
    if(seen.has(html_url)||seen.size>=limit||(count[repo]||0)>=perRepo)return false;
    seen.add(html_url);count[repo]=(count[repo]||0)+1;return true;
  });
}
export async function scan(get=request) {
  const active=await find(get,open,{per_page:'12'});
  // An empty page has meant a broken query, not an empty market, so never report it as "nothing found".
  if(!active.length)throw Error('Search returned no issues. Check the query before trusting this.');
  // Busy issues are usually taken, so look at quiet ones too. A few repositories post most of them.
  const quiet=[];
  for(const page of ['1','2'])quiet.push(...await find(get,open+' comments:<15',{per_page:'100',page}));
  const issues=pick([...active,...quiet]);
  const observations=[],history=new Map();
  for(const issue of issues){
    const [,repo,id]=parts(issue.html_url);
    const last=Math.ceil(issue.comments/100);
    const pages=last>1?[1,last]:last?[1]:[];
    const notes=[];
    for (const page of pages){
      const batch=await get('/repos/'+repo+'/issues/'+id+'/comments?per_page=100&page='+page);
      if(!Array.isArray(batch))throw Error('Comments unavailable for '+repo);
      notes.push(...batch);
    }
    if(!history.has(repo)){
      const pulls=await get('/search/issues?'+new URLSearchParams({q:'is:pr is:public is:merged repo:'+repo,per_page:'1'}));
      history.set(repo,pulls.incomplete_results?undefined:pulls.total_count);
    }
    observations.push({issue,notes,read:notes.length,merged:history.get(repo)});
  }
  return observations;
}

export function assess({issue,notes,read,merged}){
  const url=issue.html_url;
  parts(url);
  const authorText=issue.title+'\n'+(issue.body||'');
  const bot=notes.find(c=>c.user?.login==='algora-pbc[bot]' && money.test(c.body) && /bounty/i.test(c.body));
  const amount=(bot?.body||authorText).match(money)?.[0]||'Unpriced';
  const mentions=notes.filter(c=>/\/attempt\b|\/opire\s+try\b|\/pull\/\d+/i.test(c.body)).length;
  const flags=[];
  let tier=1;
  if(issue.state!=='open'||issue.assignees?.length)flags.push('Closed or assigned');
  if(/\btest bounty\b|\bbounty proposal\b/i.test(authorText))flags.push('Test or proposal');
  if(mentions>=3)flags.push('Multiple attempts or pull requests mentioned');
  if(merged===0)flags.push('This repository has never merged a pull request');
  if(flags.length)tier=2;
  if(!bot)flags.push('No price from a recognized bounty bot');
  if(read<issue.comments)flags.push('Partial comment history');
  if(mentions>0 && mentions<3)flags.push('Another contributor may be working');
  if(!flags.length){tier=0;flags.push('Bot price found and no competing signals in the comments')}
  return {url,title:issue.title,amount,tier,read,total:issue.comments,mentions,merged,flags,
    evidence:bot?.html_url?.startsWith(url+'#issuecomment-')?bot.html_url:url};
}
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function plan(items,previous=[]){
  const old=new Map(previous.map(row=>[row.url,row]));
  return items.map(assess).map(r=>{
    const before=old.get(r.url);
    const change=!before?'First seen':(before.rule??before.tier)!==r.tier?'Priority changed':
      before.amount!==r.amount?'Price changed':r.total!==before.total?'Discussion changed':'No fresh signal';
    // Nothing new means Claude's last answer still stands, so it isn't asked or paid for again.
    const ai=change==='No fresh signal'?before.ai:undefined;
    return {...r,change,rule:r.tier,tier:Math.max(r.tier,ai?ai.bait?rank.skip:rank[ai.verdict]:0),...(ai&&{ai})};
  }).sort(order);
}
const labels=['Check payout','Verify first','Skip'];
export function render(rows,stamp,note=''){
  const priority=rows.filter(r=>r.tier===0);
  const verdict=priority.length?'Confirm the reward before starting':'Keep your next hour free';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spare Hour · Public bounty review</title>
<style>body{background:#f4f6f7;color:#192a39;max-width:880px;padding:4%;margin:auto;font:16px/1.5 system-ui}h1{font-size:clamp(32px,6vw,49px);letter-spacing:-.045em;line-height:1.1;margin:16px 0}header{border-top:5px solid #17493c;padding-top:14px}small{font-size:14px;color:#445b66}section{display:flex;gap:15px;justify-content:space-between;flex-wrap:wrap}article{margin:14px 0;padding:22px;background:white;border:1px solid #dae2df;border-radius:16px;break-inside:avoid}h2{font-size:20px;margin:10px 0;overflow-wrap:anywhere}a{color:#124e44}b{color:#963c18}p{margin:12px 0}summary{cursor:pointer}.ai{border-left:3px solid #17493c;padding-left:12px}.bait{background:#fdf0e7;border-left:3px solid #963c18;padding:10px 12px}button{padding:9px 16px;border-radius:25px;background:white;border:1px solid #93aca6;color:inherit;font:inherit;cursor:pointer}button[aria-pressed=true]{background:#17493c;color:white}</style>
<header><section><strong>SPARE HOUR</strong><small>${esc(stamp)}</small></section>
<h1>${verdict}</h1><p>${rows.length} public issues checked. ${priority.length} worth a payout check. ${rows.filter(r=>r.tier===2).length} skipped${rows.some(r=>r.merged===0)?', '+rows.filter(r=>r.merged===0).length+' of them in repositories that have never merged a pull request':''}.</p>${rows.some(r=>r.ai?.bait)?`<p class="bait"><strong>${rows.filter(r=>r.ai?.bait).length} asked for something private,</strong> such as the hidden instructions of the AI agent doing the work.</p>`:''}</header>
<p>Prices are public claims. Funding, eligibility and acceptance remain unverified. A discussion signal counts one sampled comment mentioning an attempt or pull request. Several can be from one author.${rows.some(r=>r.ai)?' Claude reads each discussion too. It can lower a rating but never raise one.':''}</p>${note?`<p><b>${esc(note)}</b></p>`:''}
<section><button aria-pressed="true" onclick="filterRows(this)">All issues</button><button aria-pressed="false" onclick="filterRows(this)">Hide skipped</button></section>
<p id="empty" hidden>No leads left after filtering. Try a fresh scan later.</p>
${rows.map(r=>`<article data-tier="${r.tier}"><section><b>${labels[r.tier]} · ${esc(r.amount)}</b><small>${esc(r.change)} · ${esc(r.url.slice(19).replace('/issues/','#'))}</small></section>
<h2><a href="${esc(r.url)}">${esc(r.title)}</a></h2><p>${r.flags.map(esc).join(' · ')}</p>${r.ai?.bait?'<p class="bait"><strong>Asks for something private.</strong> The issue tells contributors to hand over details no real task needs.</p>':''}${r.ai?`<p class="ai"><strong>Claude:</strong> ${esc(r.ai.reason)} <small>Work: ${esc(r.ai.effort)}</small></p>`:''}
<section><small>${r.mentions} signal${r.mentions===1?'':'s'} · ${r.read} comments checked of ${r.total}${Number.isInteger(r.merged)?' · '+r.merged.toLocaleString('en')+' pull requests ever merged here':''}</small><a href="${esc(r.evidence)}">View evidence</a></section>
${r.tier<2?'<details><summary>Before spending time</summary>Check the sponsor page for payment terms and country support. Look for linked pull requests and ask the maintainer whether a new contribution is welcome.</details>':''}</article>`).join('')}
<script>function filterRows(btn){let buttons=document.querySelectorAll('button');buttons.forEach(b=>b.setAttribute('aria-pressed',b===btn));document.querySelectorAll('article').forEach(a=>a.hidden=btn===buttons[1]&&a.dataset.tier==='2');document.getElementById('empty').hidden=!!document.querySelector('article:not([hidden])')}</script></html>`;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const mode=process.argv[2]||'sample';
  if(!['sample','live'].includes(mode))throw Error('Use sample or live');
  const live=mode==='live';
  const file=mode+'.json';
  const previous=live && existsSync(file)?JSON.parse(readFileSync(file)): [];
  const observations=live?await scan():JSON.parse(readFileSync(new URL('observations.json',import.meta.url)));
  let rows=plan(observations,previous);
  const stamp=live?'Sprite run · '+new Date().toLocaleString('en-GB',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})+' IST':'GitHub sample · 27 Dec 2026 IST';
  const save=note=>{writeFileSync(mode+'.html',render(rows,stamp,note));writeFileSync(file,JSON.stringify(rows,null,2))};
  save();
  if(live){
    // The rules-only report is already saved, so a problem with Claude never costs the day's report.
    try{
      const read=await advise(rows,observations,await connect(findGateway));
      rows=read.rows;save();
      console.log(`Claude read ${read.asked} new or changed issues.`,read.usage?`Tokens in ${read.usage.input_tokens}, out ${read.usage.output_tokens}.`:'');
    }catch(error){
      save('Claude did not read this run. These verdicts come from the rules alone.');
      console.log('Rules only:',error.status??'',error.message.slice(0,200));
    }
  }
  for(const r of rows) console.log(labels[r.tier],r.amount,r.url,r.mentions);
}
