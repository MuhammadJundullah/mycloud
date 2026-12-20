import assert from 'node:assert/strict'
import test from 'node:test'
import {makeHandler} from '../server/api.mjs'
import {bucket,hash,signedRequest} from '../server/s3.mjs'
import {CHUNK} from '../server/uploads.mjs'
import {invalidate} from '../server/library.mjs'

const env={APP_USERNAME:'alice',APP_PASSWORD:'test',SESSION_SECRET:'x'.repeat(32),
  S3_ENDPOINT:'https://sample.s3.hf.co',S3_ACCESS_KEY:'key',S3_SECRET_KEY:'secret',S3_BUCKET:'photos'}
const creds={username:'alice',password:'test'}
const jpeg=Buffer.from('ffd8ffe000104a46494600ffd9','hex')

function mock(){
  const data=new Map(), multipart=new Map()
  let corrupt=false
  async function transport(url,options){
    const {pathname,searchParams:q}=new URL(url)
    const {headers,method,body}=options
    assert.match(headers.authorization,/^AWS4-HMAC-SHA256 Credential=key\//)
    assert.equal(headers['x-amz-content-sha256'],hash(body??''))
    const key=pathname.slice('/photos/'.length)
    if(q.has('list-type')){
      const entries=[...data].map(([k,v])=>'<Contents><Key>'+k+'</Key><Size>'+v.length+'</Size></Contents>')
      return new Response('<ListBucketResult>'+entries.join('')+'</ListBucketResult>')
    }
    if(q.has('uploads')){
      multipart.set(key,[])
      return new Response('<InitiateMultipartUploadResult><UploadId>one+/=</UploadId></InitiateMultipartUploadResult>')
    }
    if(q.has('uploadId')){
      assert.equal(q.get('uploadId'),'one+/=')
      if(method==='PUT'){
        multipart.get(key)[Number(q.get('partNumber'))-1]=body
        return new Response(null,{headers:{etag:'"part"'}})
      }
      assert.match(body,/<ETag>"part"<\/ETag>/)
      data.set(key,Buffer.concat(multipart.get(key)))
      multipart.delete(key)
      return new Response('<CompleteMultipartUploadResult/>')
    }
    if(method==='PUT'){
      if(headers['if-match'] && (!data.has(key) || headers['if-match']!=='"'+hash(data.get(key))+'"'))
        return new Response(null,{status:412})
      if(headers['if-none-match']==='*'&&data.has(key))return new Response(null,{status:412})
      data.set(key,Buffer.from(body))
      return new Response(null)
    }
    if(method==='DELETE'){data.delete(key);return new Response(null,{status:204})}
    if(!data.has(key))return new Response(null,{status:404})
    let value=data.get(key)
    if(method==='HEAD')return new Response(null,{headers:{'content-length':value.length,etag:'"'+hash(value)+'"'}})
    if(corrupt && key.includes('/photos/'))value=Buffer.alloc(value.length)
    if(headers.range){
      const [,a,b]=/bytes=(\d+)-(\d+)/.exec(headers.range)
      return new Response(value.subarray(+a,+b+1),{status:206,headers:{
        'content-length':+b-a+1,'content-range':'bytes '+a+'-'+b+'/'+value.length}})
    }
    return new Response(value,{headers:{'content-length':value.length}})
  }
  let cookie=''
  async function api(path,method='GET',data,headers={},ip='192.0.2.1') {
    const req=new Request('https://example.netlify.app/api/'+path,{method,
      body:Buffer.isBuffer(data)||data instanceof FormData?data:JSON.stringify(data),
      headers:{cookie,'x-mycloud':'1',...headers}})
    // New runtime instance for every request.
    const res=await makeHandler(env,bucket(env,transport))(req,{ip})
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
    return res
  }
  const login=()=>api('login','POST',creds)
  const begin=bytes=>api('uploads','POST',{id:hash(bytes),name:'Foto saya.jpg',date:'2026-10-03T10:00:00',
    size:bytes.length,width:1,height:1,jpeg:jpeg.toString('base64')})
  const send=(id,offset,bytes)=>api('uploads/'+id+'?offset='+offset,'PUT',bytes,{'x-chunk-sha256':hash(bytes)})
  return {api,login,begin,send,data,corrupt(){corrupt=true}}
}

test('private routes, CSRF, login, session tamper and logout',async()=>{
  const {api,login}=mock()
  for(const path of ['gallery','status','uploads/a','media/x/thumb'])assert.equal((await api(path)).status,401)
  assert.equal((await api('login','POST',creds,{'x-mycloud':''})).status,403)
  assert.equal((await api('login','POST',creds,{origin:'https://other.example'})).status,403)
  assert.equal((await api('login','POST',{...creds,password:'bad'})).status,401)
  const r=await login()
  assert.match(r.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/)
  assert.equal((await api('status')).status,200)
  assert.equal((await api('gallery','GET',undefined,{cookie:'__Host-cloud=bad'})).status,401)
  await api('logout','POST')
  assert.equal((await api('gallery')).status,401)
})

for(const size of [256,CHUNK+40,CHUNK*6+42]){
  test('upload, resume, verification, duplicate, gallery, range and removal '+size,async()=>{
    const {api,login,begin,send,data}=mock()
    await login()
    const bytes=Buffer.alloc(size,8)
    jpeg.copy(bytes)
    const start=await (await begin(bytes)).json()
    const id=hash(bytes)
    assert.equal(start.id,id)
    const path='uploads/'+id
    for(let offset=0;offset<size;offset+=CHUNK){
      const part=bytes.subarray(offset,offset+CHUNK)
      const result=await (await send(id,offset,part)).json()
      assert.equal(result.offset,offset+part.length)
      assert.equal((await (await api(path)).json()).offset,result.offset)
      assert.equal((await send(id,offset,part)).status,409)
    }
    let result=await (await api(path+'/finish','POST')).json()
    if(size>6*CHUNK){
      assert.equal(result.state,'processing')
      result=await (await api(path+'/finish','POST')).json()
    }
    assert.equal(result.state,'done')
    assert.equal((await (await begin(bytes)).json()).state,'duplicate')
    assert.ok(![...data.keys()].some(k=>k.includes('pending')))
    invalidate()
    const gallery=await (await api('gallery?kind=photo&q=SAYA')).json()
    assert.equal(gallery.items[0].id,id)
    assert.equal(gallery.photo.size,size)
    assert.equal((await (await api('gallery?kind=video')).json()).total,0)
    const media='media/'+id
    const range=await api(media+'/view','GET',undefined,{range:'bytes=-4'})
    assert.equal(range.status,206)
    assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(-4))
    assert.equal((await api(media+'/view','GET',undefined,{range:'bytes=8-2'})).status,416)
    assert.equal((await api(media+'/thumb')).headers.get('content-type'),'image/jpeg')
    assert.equal((await api(media,'DELETE')).status,200)
    assert.deepEqual([...data.keys()],['media/metadata/security/login.json'])
  })
}

test('reject invalid media, incomplete uploads and corrupted reads',async()=>{
  const {api,login,begin,send,corrupt,data}=mock()
  await login()
  const bad=Buffer.alloc(30)
  await begin(bad)
  assert.equal((await send(hash(bad),0,bad)).status,422)
  await begin(jpeg)
  const path='uploads/'+hash(jpeg)+'/finish'
  assert.equal((await api(path,'POST')).status,409)
  await send(hash(jpeg),0,jpeg)
  corrupt()
  assert.equal((await api(path,'POST')).status,502)
  assert.ok(!data.has('media/metadata/'+hash(jpeg)+'.json'))
})

test('CDN receives no private headers',async()=>{
  const s=bucket(env,async(url,opts)=>{
    if(String(url).startsWith(env.S3_ENDPOINT))return new Response(null,{status:302,headers:{location:'https://cdn.example/object'}})
    assert.deepEqual(opts.headers,{range:'bytes=1-2'})
    return new Response('ok')
  })
  assert.equal(await (await s.get('a',{headers:{range:'bytes=1-2'}})).text(),'ok')
  assert.equal((await s.get('a',{redirect:true})).status,302)
})

test('SigV4 matches botocore reference signature including encoded upload ID',()=>{
  const request=signedRequest(env,'PUT','media/test.jpg',{uploadId:'one+/=',partNumber:1},'hello',new Date('2026-01-01'))
  assert.equal(request.url,env.S3_ENDPOINT+'/photos/media/test.jpg?partNumber=1&uploadId=one%2B%2F%3D')
  assert.ok(request.headers.authorization.endsWith('Signature=32f123399670b41a20f2e6e36ae5b2206d0286c768b5036b3497a7317ace2c90'))
})

test('S3 pagination and private prefix',async()=>{
  let pages=0
  const s=bucket(env,async url=>{
    const p=new URL(url).searchParams
    assert.equal(p.get('prefix'),'media/')
    assert.equal(p.get('list-type'),'2')
    if(pages)assert.equal(p.get('continuation-token'),'a+/=')
    const token=pages++?'':'<NextContinuationToken>a+/=</NextContinuationToken>'
    return new Response('<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Contents><Key>media/'+pages+'</Key><Size>20</Size></Contents>'+token+'</ListBucketResult>')
  })
  assert.deepEqual(await s.list(),new Map([['1',20],['2',20]]))
})

test('Netlify paths are distinct and login is rate limited',async()=>{
  const login=await import('../netlify/functions/login.mjs')
  const cloud=await import('../netlify/functions/cloud.mjs')
  assert.equal(login.config.path,'/api/login')
  assert.equal(login.config.rateLimit.windowLimit,6)
  for(const path of ['gallery','status','uploads','media/*','uploads/*','logout','session'])assert.ok(cloud.config.path.includes('/api/'+path))
})

async function pairPhone(){
  const context=mock()
  const {api,login}=context
  await login()
  assert.equal((await api('backup/token','POST',undefined,{'x-mycloud':''})).status,403)
  assert.equal((await api('backup/token','POST')).status,200)
  const {token}=await (await api('backup/copy','POST')).json()
  const headers={authorization:'Bearer '+token,cookie:'','x-mycloud':''}
  return {...context,headers}
}

test('Shortcuts token is scoped, revocable and never returned in status',async()=>{
  const {api,headers,data}=await pairPhone()
  assert.equal((await api('backup/test','POST')).status,401)
  assert.equal((await api('backup/test','POST',undefined,headers)).status,200)
  assert.equal(data.size,2)
  const status=await (await api('backup/status')).json()
  assert.equal(status.last,null)
  assert.equal(status.active,true)
  assert.equal(status.token,undefined)
  assert.equal((await api('backup/token','POST',undefined,{cookie:''})).status,401)
  for(const path of ['gallery','backup/status','media/abc/download'])
    assert.equal((await api(path,'GET',undefined,headers)).status,401)
  assert.equal((await api('backup/copy','POST',undefined,{...headers,'x-mycloud':'1'})).status,401)
  await api('backup/token','POST')
  assert.equal((await api('backup/test','POST',undefined,headers)).status,401)
  const {token}=await (await api('backup/copy','POST')).json()
  headers.authorization='Bearer '+token
  assert.equal((await api('backup/test','POST',undefined,headers)).status,200)
  await api('backup/token','DELETE')
  assert.equal((await api('backup/test','POST',undefined,headers)).status,401)
  assert.equal((await api('backup/copy','POST')).status,409)
})

test('Shortcuts form verifies bytes, persists status, prevents duplicates across clients',async()=>{
  const {api,headers,data,begin}=await pairPhone()
  const body=new FormData()
  body.set('file',new Blob([jpeg]),'IMG_0001.jpg')
  body.set('thumbnail',new Blob([jpeg]),'preview.jpg')
  body.set('date','2026-10-03 10:00:00')
  const upload=()=>api('backup','POST',body,headers)
  assert.equal((await (await upload()).json()).state,'done')
  assert.deepEqual(data.get('media/photos/2026/10/'+hash(jpeg)+'.jpg'),jpeg)
  assert.equal((await (await upload()).json()).state,'duplicate')
  assert.equal((await (await begin(jpeg)).json()).state,'duplicate')
  const status=await (await api('backup/status')).json()
  assert.equal(status.last.state,'duplicate')
  assert.equal(status.last.name,'IMG_0001.jpg')
  const list=await (await api('gallery')).json()
  assert.equal(list.total,1)
  assert.equal(list.items[0].date,'2026-10-03T10:00:00')
})

test('Shortcuts rejects unsupported, oversized, malformed and corrupted data',async()=>{
  const {api,headers,corrupt}=await pairPhone()
  const body=new FormData()
  const send=()=>api('backup','POST',body,headers)
  body.set('file',new Blob(['<script>']),'bad.jpg')
  assert.equal((await send()).status,422)
  body.set('file',new Blob([Buffer.alloc(4*1024**2+1)]),'large.jpg')
  assert.equal((await send()).status,413)
  body.set('file',new Blob([jpeg]),'photo.jpg')
  body.set('name','../unsafe.jpg')
  assert.equal((await send()).status,422)
  body.delete('name')
  corrupt()
  assert.equal((await send()).status,502)
  assert.equal((await (await api('backup/status')).json()).last,null)
})

test('Shortcuts split mode reassembles a video and cleans staged chunks',async()=>{
  const {api,headers,data,begin}=await pairPhone()
  const bytes=Buffer.alloc(5*1024**2,42)
  bytes.write('ftypqt  ',4)
  const form=new FormData()
  const parts=bytes.toString('base64').match(/.{2097152}|.+/g)
  form.set('sha256',hash(bytes))
  form.set('count',String(parts.length))
  form.set('name','IMG_11.mov')
  for(const [i,part] of parts.entries()){
    form.set('data',part)
    form.set('part',String(i+1))
    const result=await (await api('backup','POST',form,headers)).json()
    assert.equal(result.state,i===parts.length-1?'done':'partial')
  }
  assert.ok(![...data.keys()].some(key=>key.startsWith('media/pending')))
  const gallery=await (await api('gallery')).json()
  assert.equal(gallery.video.size,bytes.length)
  assert.equal(gallery.items[0].preview,false)
  assert.equal((await (await begin(bytes)).json()).state,'duplicate')
})

test('pairing requires login, is short-lived, single use and rotates upload-only credentials',async()=>{
  const {api,login,data}=mock()
  const key='media/metadata/shortcuts/device.json'
  const issue=async()=>(await api('backup/pair','POST')).json()
  const fromPhone={cookie:'','x-mycloud':'','content-type':'text/plain'}
  const claim=code=>api('backup/claim','POST',Buffer.from(code),fromPhone)
  assert.equal((await api('backup/pair','POST')).status,401)
  await login()
  assert.equal((await api('backup/pair','POST',null,{'x-mycloud':''})).status,403)
  const expired=await issue()
  assert.ok(expired.expires>Date.now() && expired.expires<=Date.now()+300000)
  const state=JSON.parse(data.get(key))
  assert.ok(!data.get(key).toString().includes(expired.code))
  state.pending.expires=Date.now()-1
  data.set(key,Buffer.from(JSON.stringify(state)))
  assert.equal((await claim(expired.code)).status,410)
  assert.equal((await claim('invalid')).status,401)
  const superseded=await issue()
  const {code}=await issue()
  assert.equal((await claim(superseded.code)).status,410)
  assert.equal((await api('backup/copy','POST')).status,409)
  const responses=await Promise.all([claim(code),claim(code)])
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409])
  const success=responses.find(r=>r.ok)
  assert.match(success.headers.get('cache-control'),/no-store/)
  const authorization=await success.text()
  assert.match(authorization,/^Bearer mc1\.[0-9a-f]{32}\.[0-9a-f]{64}$/)
  const phone={...fromPhone,authorization}
  assert.equal((await claim(code)).status,410)
  assert.equal((await api('gallery','GET',undefined,phone)).status,401)
  assert.equal((await (await api('backup/status')).json()).paired,true)
  const next=await issue()
  assert.equal((await api('backup/test','POST',undefined,phone)).status,200)
  assert.equal((await claim(next.code)).status,200)
  assert.equal((await api('backup/test','POST',undefined,phone)).status,401)
  const pending=await issue()
  await api('backup/token','DELETE')
  assert.equal((await claim(pending.code)).status,410)
})

test('installed Shortcut uploads JSON chunks, checks integrity and deduplicates',async()=>{
  const {api,login,data}=mock()
  await login()
  const {code}=await (await api('backup/pair','POST')).json()
  const guest={cookie:'','x-mycloud':''}
  const authorization=await (await api('backup/claim','POST',Buffer.from(code),guest)).text()
  const photo=Buffer.concat([jpeg,Buffer.alloc(2*1024**2)])
  const encoded=photo.toString('base64')
  const parts=encoded.match(/.{2097152}|.+/g)
  const payload={date:'2026-10-03 10:00:00',name:'IMG_77.jpg',sha256:hash(encoded).toUpperCase(),
    preview:jpeg.toString('base64'),count:String(parts.length),encoding:'base64'}
  const send=async i=>api('backup','POST',{...payload,data:parts[i],part:String(i+1)},
    {...guest,authorization,'content-type':'application/json; charset=utf-8'})
  for(const expected of ['done','duplicate']){
    assert.equal((await (await send(0)).json()).state,'partial')
    assert.equal((await (await send(1)).json()).state,expected)
  }
  assert.deepEqual(data.get('media/photos/2026/10/'+hash(photo)+'.jpg'),photo)
  assert.deepEqual(data.get('media/thumbnails/'+hash(photo)+'.jpg'),jpeg)
})

test('oldest first: resume without resending duplicates and stop at page boundary',async()=>{
  const {api,headers,data}=await pairPhone()
  const send=input=>api('backup','POST',input,{...headers,'content-type':'application/json'})
  const plan=async total=>(await send({action:'plan',total})).json()
  const status=async()=>(await (await api('backup/status')).json()).progress
  const id=hash(jpeg)
  const file={name:'Oldest.jpg',date:'2001-01-01 10:00:00',sha256:id,encoding:'raw',
    data:jpeg.toString('base64'),part:1,count:1}
  const check=(batch,index)=>send({action:'check',batch,index,sha256:id})
  let {first,last,batch}=await plan(22)
  assert.deepEqual([first,last],[1,20])
  assert.equal((await (await check(batch,1)).json()).state,'upload')
  assert.equal((await send({...file,batch,index:1,data:'AAAA'})).status,422)
  assert.equal((await status()).processed,0)
  assert.equal((await send({...file,batch,index:1})).status,200)
  assert.equal((await check(batch,3)).status,409)
  const next=await plan(22)
  assert.deepEqual([next.first,next.last],[2,21])
  assert.equal((await check(batch,2)).status,409)
  batch=next.batch
  for(let index=1;index<=20;index++){
    assert.equal((await (await check(batch,index)).json()).state,'duplicate')
  }
  assert.equal((await check(batch,21)).status,409)
  const tail=await plan(22)
  assert.deepEqual([tail.first,tail.last],[22,22])
  const large=await send({action:'oversize',batch:tail.batch,index:1,count:13,name:'big.heic'})
  assert.equal((await large.json()).state,'skipped')
  assert.equal((await (await send({action:'finish',batch:tail.batch})).json()).summary,
    '0 foto baru tersimpan · 0 sudah ada · 1 dilewati.')
  assert.deepEqual(await status(),{processed:22,total:22,duplicates:20,skipped:1,lastSkipped:'big.heic'})
  assert.equal((await plan(22)).state,'caughtup')
  assert.equal((await plan(23)).first,23)
  assert.equal((await plan(12)).first,1)
  assert.equal((await api('backup/reset','POST',undefined,headers)).status,403)
  assert.equal((await api('backup/reset','POST')).status,200)
  assert.equal(await status(),null)
  assert.equal((await plan(0)).state,'caughtup')
  assert.equal((await plan(22)).first,1)
  assert.ok(data.has('media/photos/2001/01/'+id+'.jpg'))
})

test('first iPhone check distinguishes missing index, stale batch and out-of-order photos',async()=>{
  const {api,headers}=await pairPhone()
  const send=body=>api('backup','POST',body,{...headers,'content-type':'application/json'})
  const {batch}=await (await send({action:'plan',total:2,limit:21})).json()
  const check={action:'check',batch,sha256:hash(jpeg),index:'1'}
  for(const [change,reason] of [[{index:''},/Nomor foto/],[{index:'2'},/menunggu foto nomor 1/],
    [{batch:''},/tidak mengirim kode/],[{batch:'other'},/Kode sesi berbeda/]]){
    const res=await send({...check,...change})
    assert.equal(res.status,409)
    assert.match((await res.json()).detail,reason)
    assert.equal((await (await api('backup/status')).json()).progress.processed,0)
  }
  assert.equal((await (await send({...check,batch:' '+batch+'\n'})).json()).state,'upload')
})

test('iPhone uses server positions and cannot confirm or skip an unfinished first photo',async()=>{
  const {api,headers}=await pairPhone()
  const send=async body=>(await api('backup','POST',body,{...headers,'content-type':'application/json'})).json()
  const {batch,positions}=await send({action:'plan',total:2,limit:21})
  assert.deepEqual(positions,[1,2])
  const file={batch,index:String(positions[0]),sha256:hash(jpeg)}
  const confirm={...file,action:'confirm'}
  assert.equal((await send({...file,action:'check'})).state,'upload')
  assert.equal((await send(confirm)).state,'error')
  assert.equal((await send({...file,index:'2',action:'check'})).state,'error')
  assert.equal((await send({...file,name:'first.jpg',encoding:'raw',data:jpeg.toString('base64'),part:'1',count:'1'})).state,'done')
  assert.equal((await send({...confirm,sha256:hash('other')})).state,'error')
  assert.equal((await send(confirm)).state,'confirmed')
  const resumed=await send({action:'plan',total:2,limit:22})
  assert.equal(resumed.first,2)
  assert.deepEqual(resumed.positions,[1])
  assert.equal((await send(confirm)).state,'error')
  assert.equal((await send({...file,batch:resumed.batch,action:'check'})).state,'duplicate')
  assert.deepEqual((await send({action:'plan',total:2,limit:23})).positions,[])
})

test('session summary counts only confirmed uploads in this batch',async()=>{
  const {api,headers}=await pairPhone()
  const send=async body=>(await api('backup','POST',body,{...headers,'content-type':'application/json'})).json()
  const {batch}=await send({action:'plan',total:1,limit:21})
  const file={batch,index:1,sha256:hash(jpeg)}
  assert.equal((await send({...file,action:'check'})).state,'upload')
  assert.equal((await send({action:'finish',batch})).state,'error')
  assert.equal((await send({...file,name:'foto.jpg',encoding:'raw',data:jpeg.toString('base64'),part:1,count:1})).state,'done')
  assert.deepEqual(await send({action:'finish',batch}),
    {state:'complete',summary:'1 foto baru tersimpan · 0 sudah ada · 0 dilewati.'})
})

test('iPhone diagnostics, partial uploads and failed attempts do not advance or expose private data',async()=>{
  const {api,headers}=await pairPhone()
  const send=input=>api('backup','POST',input,{...headers,'content-type':'application/json'})
  const status=async()=>(await api('backup/status')).json()
  assert.deepEqual(await (await send({action:'begin'})).json(),{state:'authorized',limit:21})
  assert.equal((await status()).progress,null)
  assert.equal((await status()).activity.stage,'authorized')
  const {batch}=await (await send({action:'plan',total:'21',limit:'21'})).json()
  assert.equal((await status()).progress.more,true)
  assert.equal((await status()).activity.stage,'ready')
  const finish=()=>send({action:'finish',batch})
  assert.equal((await finish()).status,409)
  const payload={encoding:'raw',sha256:hash(jpeg),batch,index:1,part:1,count:1,
    date:'2026-01-02 03:04:05',name:'private.jpg',data:jpeg.toString('base64')}
  await send({action:'check',batch,index:1,sha256:payload.sha256})
  assert.equal((await status()).activity.stage,'upload')
  await send({...payload,count:2,data:'a'.repeat(2097152)})
  assert.equal((await status()).activity.stage,'partial')
  assert.equal((await finish()).status,409)
  const error=await send({...payload,data:'bad-data'})
  assert.equal((await error.json()).state,'error')
  const failed=await status()
  assert.equal(failed.activity.stage,'receive')
  assert.equal(failed.activity.status,422)
  assert.equal(failed.progress.processed,0)
  for(const value of [headers.authorization,batch,payload.sha256,payload.name,'bad-data'])
    assert.ok(!JSON.stringify(failed.activity).includes(value))
  assert.equal((await send(payload)).status,200)
  assert.equal((await status()).activity.stage,'done')
  assert.equal((await finish()).status,409)
  const next=await (await send({action:'plan',total:2,limit:22})).json()
  await send({...payload,batch:next.batch,action:'check'})
  assert.deepEqual(await (await send({action:'finish',batch:next.batch})).json(),
    {state:'complete',summary:'0 foto baru tersimpan · 1 sudah ada · 0 dilewati.'})
  assert.equal((await finish()).status,409)
  assert.equal((await (await send({action:'begin'})).json()).limit,23)
  assert.equal((await send({action:'plan',total:'0',limit:'23'})).status,409)
  assert.equal((await status()).progress.processed,2)
  for(const total of ['3.628','3,628','3 628']){
    assert.equal((await send({action:'plan',total})).status,200)
    assert.equal((await status()).progress.total,3628)
  }
})

test('login history is private, persists across handlers and reports progressive IP locks',async t=>{
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const {api,data}=mock()
  const bad={username:'private-user',password:'never-log-me'}
  const attempt=(body,ip)=>api('login','POST',body,{'x-forwarded-for':String(Math.random())},ip)
  assert.equal((await api('login-history')).status,401)
  for(const minutes of [1,20,60,360,1440]){
    for(let i=0;i<2;i++)assert.equal((await attempt(bad)).status,401)
    const lock=await attempt(bad)
    assert.equal(lock.status,429)
    assert.equal(lock.headers.get('retry-after'),String(minutes*60))
    now+=1000
    const blocked=await attempt(creds)
    assert.equal(blocked.status,429)
    assert.equal(blocked.headers.get('retry-after'),String(minutes*60-1))
    assert.equal((await attempt(creds,'192.0.2.2')).status,200)
    now+=minutes*60000-1000
  }
  assert.equal((await attempt(creds)).status,200)
  const log=await (await api('login-history')).json()
  assert.deepEqual(log.events.slice(0,5).map(e=>e.result),['success','success','blocked','locked','failed'])
  assert.equal(log.events[0].ip,'192.0.2.1')
  assert.doesNotMatch(data.get('media/metadata/security/login.json').toString(),/private-user|never-log-me|alice|__Host-cloud/)
  assert.equal((await attempt(bad)).status,401)
  assert.equal((await attempt(bad)).status,401)
  assert.equal((await attempt(creds)).status,200)
})

test('three simultaneous failures trigger a single lock',async()=>{
  const {api,login}=mock()
  const results=await Promise.all([1,2,3].map(()=>api('login','POST',{...creds,password:'incorrect'})))
  assert.deepEqual(results.map(r=>r.status).sort(),[401,401,429])
  assert.equal((await login()).status,429)
})
