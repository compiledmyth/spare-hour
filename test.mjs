import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scan,assess,plan,render,request,findGateway,pick} from './scout.mjs';
import {app} from './serve.mjs';
const issue={html_url:'https://github.com/owner/repo/issues/3',title:'Bounty $25',state:'open',comments:1};
const price={body:'$25 bounty',user:{login:'algora-pbc[bot]'},html_url:issue.html_url+'#issuecomment-88'};
const lead={issue,notes:[price],read:1};
test('no trusted price in user text',()=>{
  assert.equal(assess({...lead,notes:[{...price,user:{login:'other'}}]}).tier,1);
  assert.equal(assess(lead).tier,0);
});
test('partial history stays on hold',()=>assert.equal(assess({...lead,read:0}).tier,1));
test('skip test, closed, or assigned issues',()=>{
  for(const overrides of [{body:'Test bounty'},{state:'closed'},{assignees:[{}]}]){
    assert.equal(assess({...lead,issue:{...issue,...overrides}}).tier,2);
  }
});
test('one signal per comment and new priority tracked',()=>{
  const attempts=Array.from({length:3},()=>({body:'/attempt https://github.com/owner/repo/pull/4'}));
  const [next]=plan([{issue:{...issue,comments:4},notes:[price,...attempts],read:4}],plan([lead]));
  assert.equal(next.tier,2);
  assert.equal(next.mentions,3);
  assert.equal(next.change,'Priority changed');
});
test('read only first and last pages',async()=>{
  const calls=[];
  const data=await scan(async path=>{
    calls.push(path);
    if(path.includes('is%3Amerged'))return {total_count:12};
    return path.startsWith('/search')?{items:[{...issue,comments:501}]}:[price];
  });
  assert.equal(data.length,1);
  assert.equal(data[0].merged,12);
  assert.deepEqual(calls.filter(path=>path.includes('/comments')).map(path=>path.match(/page=\d+$/)[0]),['page=1','page=6']);
  assert.equal(data[0].read,2);
});
test('no notes for empty threads',async()=>{
  const calls=[];
  const out=await scan(async path=>{calls.push(path);return {items:[{...issue,comments:0}]}});
  assert.ok(!calls.some(path=>path.includes('/comments')));assert.equal(out[0].read,0);
});
test('unexpected URLs and incomplete searches stop the run',async()=>{
  await assert.rejects(scan(async()=>({items:[{...issue,html_url:'https://example.com'}]})));
  await assert.rejects(scan(async()=>({items:[],incomplete_results:true})));
});
test('untrusted titles are escaped',()=>{
  const report=render(plan([{...lead,issue:{...issue,title:'<img src=x>'}}]),'demo');
  assert.ok(!report.includes('<img'));
  assert.ok(report.includes('&lt;img'));
});
test('anything but public issue reads is refused before a call is made',async()=>{
  for(const route of ['/user/repos','/repos/owner/private/contents/x','/repos/owner/repo/issues/3','/search/code?q=x','/repos/o/r/issues/3/comments/../../../?'])
    await assert.rejects(request(route),/Blocked/);
});
test('the gateway address comes from the Sprite and must be the internal one',async()=>{
  const reply=connections=>async()=>({ok:true,json:async()=>({connections})});
  const good='http://sprite.internal/v1/gateway/github/abc_123';
  assert.equal(await findGateway(reply([{provider:'slack',gateway_base_url:'x'},{provider:'github',gateway_base_url:good}])),good);
  await assert.rejects(findGateway(reply([])),/Add a GitHub connector/);
  await assert.rejects(findGateway(reply([{provider:'github',gateway_base_url:'https://example.com/github/abc'}])),/Add a GitHub connector/);
  await assert.rejects(findGateway(async()=>({ok:false,status:500})),/500/);
});
test('a repository that never merged anything is skipped, an unknown one is not',()=>{
  const [row]=plan([{...lead,merged:0}]);
  assert.equal(row.tier,2);
  assert.match(row.flags.join(),/never merged/);
  assert.equal(assess({...lead,merged:7}).tier,0);
  assert.equal(assess({...lead,merged:undefined}).tier,0);
});
test('merge history is asked once per repository',async()=>{
  let asked=0;
  await scan(async path=>{
    if(path.includes('is%3Amerged')){asked++;return {total_count:0}}
    return {items:[{...issue,comments:0},{...issue,comments:0,html_url:'https://github.com/owner/repo/issues/9'}]};
  });
  assert.equal(asked,1);
});
test('an empty search is an error, never a clean report',async()=>{
  await assert.rejects(scan(async()=>({items:[],total_count:0})),/no issues/);
});
test('no repository can fill the list, and no issue appears twice',()=>{
  const item=(repo,id)=>({html_url:`https://github.com/${repo}/issues/${id}`});
  const many=Array.from({length:30},(_,id)=>item('loud/repo',id+1));
  assert.equal(pick([...many,item('quiet/one',1),item('quiet/one',1)]).length,3);
  assert.equal(pick(Array.from({length:40},(_,id)=>item('owner/r'+id,1))).length,24);
});
test('prices in thousands keep the k',()=>{
  const amount=body=>assess({...lead,notes:[{...price,body:body+' bounty'}]}).amount;
  assert.equal(amount('$9k'),'$9k');assert.equal(amount('$10,000'),'$10,000');assert.equal(amount('$700,'),'$700');
});
test('the page serves the report and nothing else',async()=>{
  const start=file=>new Promise(done=>{const s=app(file).listen(0,'127.0.0.1',()=>done([s,'http://127.0.0.1:'+s.address().port]))});
  const [up,url]=await start(new URL('sample.html',import.meta.url));
  const [empty,none]=await start(new URL('missing.html',import.meta.url));
  try{
    const page=await fetch(url);
    assert.equal(page.status,200);assert.match(await page.text(),/SPARE HOUR/);
    for(const path of ['/live.json','/scout.mjs','/..%2f..%2fetc/passwd'])assert.equal((await fetch(url+path)).status,404);
    assert.equal((await fetch(url,{method:'POST'})).status,404);
    assert.equal((await fetch(none)).status,503);
  }finally{up.close();empty.close();up.closeAllConnections();empty.closeAllConnections()}
});
