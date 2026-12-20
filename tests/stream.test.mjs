import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {makeHandler} from '../server/api.mjs'
import edge from '../netlify/edge-functions/media.js'

const env={APP_USERNAME:'test',APP_PASSWORD:'password',SESSION_SECRET:'x'.repeat(32),
  S3_ENDPOINT:'https://example.s3.hf.co',S3_BUCKET:'photos',S3_ACCESS_KEY:'mock',S3_SECRET_KEY:'mock'}
const url='https://example.netlify.app/api/'
const block=Buffer.alloc(1024**2,7)
for(const blocks of [25,70,100])test(`Netlify Edge streams ${blocks} MiB without a CDN redirect`,async t=>{
  const size=blocks*block.length
  const sha=createHash('sha256')
  for(let i=0;i<blocks;i++)sha.update(block)
  const id=sha.digest('hex')
  const row={id,name:'Klip asli.MOV',size,width:1920,height:1080,date:'2026-01-01T01:00:00'}
  const old=globalThis.Netlify
  globalThis.Netlify={env:{get:k=>env[k]}}
  t.after(()=>{globalThis.Netlify=old})
  const login=await makeHandler(env,{head:async()=>null,json:async()=>null,save:async()=>{}})(new Request(url+'login',{method:'POST',headers:{'x-mycloud':'1'},
    body:JSON.stringify({username:env.APP_USERNAME,password:env.APP_PASSWORD})}))
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const file=url+'media/'+id+'/'
  const send=(mode,range,method='GET')=>edge(new Request(file+mode,{method,headers:{cookie,...(range?{range}:{})}}))
  let open=0,read=0,redirect=false,wrongRange=false,cancelled=false
  const transport=t.mock.method(globalThis,'fetch',async (endpoint,opts)=>{
    if(endpoint.endsWith('.json'))return Response.json(row)
    open++
    if(redirect)return new Response(null,{status:302,headers:{location:'https://cdn.example/movie'}})
    const range=opts.headers.range
    if(range){
      const [,a,b]=/bytes=(\d+)-(\d+)/.exec(range)
      if(wrongRange)return new Response(block)
      // No Content-Length on this upstream response.
      return new Response(new ReadableStream({
        start(c){c.enqueue(block.subarray(0,b-a+1));c.close()}
      }),{status:206,headers:{'content-range':'bytes '+a+'-'+b+'/'+size}})
    }
    let sent=0
    return new Response(new ReadableStream({
      pull(controller){
        read++
        controller.enqueue(block)
        if(++sent===blocks)controller.close()
      },cancel(){cancelled=true}
    }),{headers:{'content-length':size}})
  })
  assert.equal((await edge(new Request(file+'view'))).status,401)
  assert.equal(transport.mock.callCount(),0)
  const head=await send('download',null,'HEAD')
  assert.equal(head.headers.get('content-length'),String(size))
  assert.equal(open,0)
  const dl=await send('download')
  assert.equal(dl.status,200)
  assert.equal(dl.headers.get('content-type'),'video/quicktime')
  assert.match(dl.headers.get('content-disposition'),/Klip%20asli.MOV/)
  assert.match(dl.headers.get('cache-control'),/no-store/)
  assert.ok(read<blocks)
  const sum=createHash('sha256')
  for await(const data of dl.body)sum.update(data)
  assert.equal(read,blocks)
  assert.equal(sum.digest('hex'),id)
  const view=await send('view')
  assert.equal(view.status,200)
  await view.body.cancel()
  assert.equal(cancelled,true)
  for(const [range,start,end] of [['bytes=0-1',0,1],['bytes=18000000-18000999',18000000,18000999],
    ['bytes=-8',size-8,size-1],['bytes='+(size-10)+'-',size-10,size-1]]){
    const res=await send('view',range)
    assert.equal(res.status,206)
    assert.equal(res.headers.get('content-range'),'bytes '+start+'-'+end+'/'+size)
    assert.equal(res.headers.get('content-length'),String(end-start+1))
    assert.equal((await res.arrayBuffer()).byteLength,end-start+1)
  }
  assert.equal((await send('view','bytes='+size+'-')).status,416)
  wrongRange=true
  assert.equal((await send('view','bytes=10-20')).status,502)
  redirect=true
  assert.equal((await send('view')).headers.get('location'),'https://cdn.example/movie')
})
