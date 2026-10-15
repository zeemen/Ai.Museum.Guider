'use strict';
const $ = id => document.getElementById(id);
let token = '', loaded = null, reviewedSource = null;
const show = (id, data) => { $(id).textContent = JSON.stringify(data, null, 2); };
const parse = id => JSON.parse($(id).value);
async function call(operation, payload = {}) {
  if (!token) throw new Error('请先连接操作员令牌');
  const res = await fetch('/v1/tools/' + operation, {method:'POST', headers:{'Authorization':'Bearer '+token, 'Content-Type':'application/json'}, body:JSON.stringify(payload), credentials:'omit'});
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || ('请求失败：' + res.status));
  return body.data;
}
function action(id, fn) { $(id).addEventListener('click', async () => {
  $(id).disabled = true;
  try { await fn(); $('status').textContent = '操作完成'; }
  catch (error) { $('status').textContent = error.message; }
  finally { $(id).disabled = false; }
}); }
$('login').addEventListener('submit', async e => {
  e.preventDefault(); token = $('token').value; $('token').value = '';
  try { show('release-result', await call('release.get')); $('status').textContent = '已连接。写入及审核权限由服务端检查。'; }
  catch (e) { token = ''; $('status').textContent = e.message; }
});
$('logout').onclick = () => { token=''; loaded=null; reviewedSource=null; $('token').value=''; location.reload(); };
document.querySelectorAll('nav button').forEach(button => button.onclick = () => {
  document.querySelectorAll('.page').forEach(p => p.hidden = p.id !== button.dataset.page);
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b === button));
  $('title').textContent = button.textContent;
});
document.querySelector('nav button').classList.add('active');
$('kind').onchange = () => { loaded=null; $('records').replaceChildren(); $('editor').value='{}'; };
action('load-records', async () => {
  const kind = $('kind').value;
  const rows = await call(kind+'.list', {limit:50, offset:Number($('offset').value)});
  $('records').replaceChildren();
  for (const row of rows) {
    const b = document.createElement('button');
    const key = kind === 'source' ? 'source_id' : kind === 'term' ? 'term_id' : kind === 'knowledge-pack' ? 'pack_id' : 'entity_id';
    b.textContent = (row.name || row.title || row.canonical || row[key]) + ' · ' + row[key];
    b.onclick = () => { loaded={kind, identifier:row[key], expected:structuredClone(row)}; $('editor').value=JSON.stringify(row,null,2); };
    $('records').append(b);
  }
});
action('create-record', async () => { await call($('kind').value+'.create', {payload:parse('editor')}); loaded=null; });
action('save-record', async () => {
  if (!loaded || loaded.kind !== $('kind').value) throw new Error('先载入待修改记录');
  const result = await call(loaded.kind+'.replace', {identifier:loaded.identifier, expected:loaded.expected, payload:parse('editor')});
  loaded.expected=structuredClone(result); $('editor').value=JSON.stringify(result,null,2);
});
action('upload', async () => {
  const file=$('upload-file').files[0];
  if (!file || file.size > 10000000) throw new Error('请选择最多 10 MB 的 PDF/DOCX');
  const bytes = new Uint8Array(await file.arrayBuffer()); let binary='';
  for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  show('source-result', await call('document.ingest',{source_id:$('source-id').value,filename:file.name,content_base64:btoa(binary)}));
});
action('chunks', async () => show('source-result', await call('source.chunks',{source_id:$('source-id').value})));
action('read-source', async () => { reviewedSource=await call('source.get',{identifier:$('source-id').value}); show('source-result', reviewedSource); });
action('review-source', async () => {
  if (!reviewedSource || reviewedSource.source_id !== $('source-id').value) throw new Error('先载入待审来源');
  reviewedSource=await call('source.review',{expected:reviewedSource,payload:{...reviewedSource,review_status:$('source-status').value,version:reviewedSource.version+1}});
  show('source-result',reviewedSource);
});
action('bind', async () => show('assert-result',await call('chunk.bind',parse('assertion'))));
action('create-assertion', async () => show('assert-result',await call('assertion.create',{payload:parse('assertion')})));
action('list-assertions', async () => show('assert-result',await call('assertion.list',{entity_id:$('assert-entity').value})));
action('review-assertion', async () => show('assert-result',await call('assertion.review',{assertion_id:$('assert-id').value,review_status:$('assert-status').value})));
action('load-questions', async () => show('questions-result',await call('question.list')));
action('load-gaps', async () => show('questions-result',await call('gap.list')));
action('add-question', async () => show('questions-result',await call('question.add',{record:parse('question')})));
action('import-events', async () => {
  const file=$('events-file').files[0]; if (!file || file.size>8000000) throw new Error('请选择最多 8 MB 的事件 JSON 文件');
  show('experience-result',await call('ux.import',{events:JSON.parse(await file.text()),mode:$('events-mode').value}));
});
action('load-ux', async () => {
  const report=await call('ux.report'); $('metrics').replaceChildren();
  for (const key of ['data_mode','conversation','corrections','false_cut','gestures','latency']) {
    const card=document.createElement('div'); card.className='metric';
    const title=document.createElement('b'); title.textContent=key;
    const data=document.createElement('pre'); data.textContent=JSON.stringify(report[key],null,2);
    card.append(title,data); $('metrics').append(card);
  }
});
action('load-replay', async () => show('experience-result',await call('conversation.replay',{session_id:$('replay-session').value})));
action('load-devices', async () => show('devices-result',await call('device.list')));
action('load-release', async () => show('release-result',await call('release.get')));
