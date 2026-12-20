import {randomBytes,timingSafeEqual} from 'node:crypto'
import {fail,hash,mac} from './s3.mjs'
import {catalog,formats,invalidate,meta,original,thumb,validate} from './library.mjs'
import {safeEqual} from './session.mjs'
import {matches} from './uploads.mjs'
import {queue,progress,reset} from './queue.mjs'

const settings='metadata/shortcuts/device.json'
const lastKey='metadata/shortcuts/latest.json'
const eventKey=nonce=>'metadata/shortcuts/event-'+nonce+'.json'
const random=()=>randomBytes(16).toString('hex')
const token=(key,nonce)=>'mc1.'+nonce+'.'+mac(key,'shortcuts-upload:'+nonce).toString('hex')
const mib=1024**2
const maximum=18*mib

// The pending challenge and active credential share one object. A conditional
// write prevents two clients from redeeming the same challenge concurrently.
const pairingCode=(key,id)=>'mcp1.'+id+'.'+mac(key,'shortcuts-pair:'+id).toString('hex')
export async function claimBackup(s,key,req){
  const code=(await req.text()).trim()
  const parts=/^mcp1\.([0-9a-f]{32})\.[0-9a-f]{64}$/.exec(code)
  if(!parts || !safeEqual(code,pairingCode(key,parts[1])))fail(401,'Kode tidak valid.')
  const etag=(await s.head(settings))?.headers.get('etag')
  const pending=(await s.json(settings))?.pending
  if(!pending || pending.expires<=Date.now() || !safeEqual(pending.digest,hash(code)))
    fail(410,'Kode telah dipakai atau kedaluwarsa. Hubungkan ulang dari MyCloud.')
  if(!etag)fail(502,'Gateway tidak menyediakan ETag. Kode tidak ditukarkan.')
  const device={nonce:random(),created:new Date().toISOString(),paired:true}
  await s.save(settings,device,{'if-match':etag})
  return new Response('Bearer '+token(key,device.nonce),{headers:{'content-type':'text/plain; charset=utf-8'}})
}

// Only authenticated web sessions can change the active device or obtain its token.
export async function manageBackup(s,key,path,method){
  const issuing=path==='/api/backup/pair' && method==='POST'
  const head=issuing?await s.head(settings):null
  const device=await s.json(settings)
  if(path==='/api/backup/status' && method==='GET'){
    const [last,scan,event]=await Promise.all([s.json(lastKey),progress(s,device?.nonce),
      device?.nonce?s.json(eventKey(device.nonce)):null])
    const activity=event && (!scan?.activity || event.at>scan.activity.at)?event:scan?.activity
    if(scan)delete scan.activity
    return {active:!!device?.nonce,paired:!!device?.paired,created:device?.created,last:last||null,
      progress:scan,activity:activity||null}
  }
  if(path==='/api/backup/reset' && method==='POST'){
    await reset(s,device?.nonce)
    if(device?.nonce)await s.remove(eventKey(device.nonce))
    return {ok:true}
  }
  if(issuing){
    const etag=head?.headers.get('etag')
    if(head && !etag)fail(502,'Gateway tidak menyediakan ETag untuk menghubungkan perangkat.')
    const code=pairingCode(key,random())
    const expires=Date.now()+5*60*1000
    await s.save(settings,{...device,pending:{digest:hash(code),expires}},
      etag?{'if-match':etag}:{'if-none-match':'*'})
    return {code,expires}
  }
  if(path==='/api/backup/token'){
    if(method==='DELETE'){
      await s.remove(settings)
      return {active:false}
    }
    if(method==='POST'){
      const next={nonce:random(),created:new Date().toISOString()}
      await s.save(settings,next)
      return {active:true,created:next.created}
    }
  }
  if(path==='/api/backup/copy' && method==='POST'){
    if(!device?.nonce)fail(409,'Buat token baru terlebih dahulu.')
    return {token:token(key,device.nonce)}
  }
  fail(404,'Rute backup tidak ditemukan.')
}

export function checkToken(req,key){
  const value=req.headers.get('authorization')||''
  const parts=/^Bearer mc1\.([a-f0-9]{32})\.[a-f0-9]{64}$/.exec(value)
  if(!parts || !timingSafeEqual(Buffer.from(value),Buffer.from('Bearer '+token(key,parts[1]))))
    fail(401,'Token backup tidak valid.')
  return parts[1]
}

async function receive(s,form,nonce,limit){
  const file=form.get('file')
  if(file && typeof file.arrayBuffer==='function'){
    if(!file.size || file.size>4*mib)fail(413,'Gunakan mode potongan untuk file di atas 4 MiB.')
    return {bytes:Buffer.from(await file.arrayBuffer()),name:form.get('name')||file.name}
  }

  // Optional split mode. Each Shortcuts match is 2 MiB of Base64 text.
  const part=Number(form.get('part')),count=Number(form.get('count'))
  const digest=String(form.get('sha256')||'').toLowerCase()
  const text=form.get('data')
  if(!Number.isInteger(count)||count<1||count>12)fail(413,'Pilih file hingga 18 MiB atau gunakan unggahan web.')
  if(!Number.isInteger(part)||part<1||part>count||!/^[a-f0-9]{64}$/.test(digest)
    || typeof text!=='string'||!text.length||text.length%4||text.length>2*mib
    || (part<count && text.length!==2*mib) || /[^a-zA-Z0-9+/=]/.test(text))
    fail(422,'Potongan Base64 tidak valid.')
  const bytes=Buffer.from(text,'base64')
  if(bytes.toString('base64')!==text)fail(422,'Base64 tidak lengkap.')
  const key=i=>'pending/shortcuts/'+nonce+'/'+digest+'/'+i
  if(part<count){
    const {used}=await catalog(s)
    if(used+bytes.length>limit) fail(413,'Ruang sementara tidak cukup.')
    await s.put(key(part),bytes,'application/octet-stream')
    return {pending:true,part,count}
  }
  const previous=Array.from({length:count-1},(_,i)=>key(i+1))
  const chunks=await Promise.all(previous.map(async name=>Buffer.from(await (await s.get(name)).arrayBuffer())))
  const combined=Buffer.concat([...chunks,bytes])
  const source=form.get('encoding')==='base64'?combined.toString('base64'):combined
  if(combined.length>maximum||hash(source)!==digest)fail(422,'SHA-256 tidak cocok. Ulangi dengan file asli.')
  return {bytes:combined,name:form.get('name'),previous}
}

function extension(data){
  if(data.toString('ascii',4,8)==='ftyp'){
    const brand=data.toString('ascii',8,12)
    if(/^avi/.test(brand))return 'avif'
    if(/^(hei|hev|mif|msf)/.test(brand))return 'heic'
    return brand.startsWith('qt')?'mov':'mp4'
  }
  return ['jpg','png','gif','webp','tiff','webm','mov'].find(ext=>matches(data,ext))
}

async function store(s,form,input,limit){
  const {bytes}=input
  const id=hash(bytes)
  const ext=extension(bytes)
  if(!ext)fail(422,'Jenis media tidak dikenali.')
  let name=String(input.name||'').trim()||'iPhone-'+id.slice(0,12)
  const suffix=name.split('.').pop().toLowerCase()
  if(!name.includes('.') || !Object.hasOwn(formats,suffix) ||
    formats[suffix].split('/')[0]!==formats[ext].split('/')[0] || !matches(bytes,suffix))name+='.'+ext
  const date=String(form.get('date')||new Date().toISOString().slice(0,19)).replace(' ','T')
  const row=validate({id,name,date,width:Number(form.get('width')),height:Number(form.get('height')),size:bytes.length})
  const existing=await s.json(meta(id))
  if(existing){
    const old=validate(existing)
    const head=await s.head(original(old))
    if(old.id!==id||!head||Number(head.headers.get('content-length'))!==bytes.length)
      fail(409,'Cadangan lama tidak lengkap. Periksa bucket.')
    return {state:'duplicate',name:row.name,size:row.size}
  }
  const preview=form.get('thumbnail')
  let jpeg
  if(preview && typeof preview.arrayBuffer==='function'){
    jpeg=Buffer.from(await preview.arrayBuffer())
    if(jpeg.length>300000||!matches(jpeg,'jpg')||jpeg.readUInt16BE(jpeg.length-2)!==0xffd9)
      fail(422,'Gunakan thumbnail JPEG maksimal 300 KB.')
  }else row.preview=false
  const {used}=await catalog(s)
  if(used+row.size+(jpeg?.length||0)+Buffer.byteLength(JSON.stringify(row))>limit)
    fail(413,'Ruang penyimpanan tidak cukup.')
  const key=original(row)
  if(!await s.head(key))await s.put(key,bytes,formats[row.ext],{'if-none-match':'*'})
  const readBack=await s.get(key)
  if(hash(Buffer.from(await readBack.arrayBuffer()))!==id)fail(502,'Verifikasi SHA-256 gagal.')
  if(jpeg){
    await s.put(thumb(id),jpeg,'image/jpeg')
    const saved=await s.head(thumb(id))
    if(!saved || Number(saved.headers.get('content-length'))!==jpeg.length)fail(502,'Verifikasi thumbnail gagal.')
  }
  await s.save(meta(id),row,{'if-none-match':'*'})
  if((await s.json(meta(id)))?.id!==id)fail(502,'Verifikasi metadata gagal.')
  invalidate()
  return {state:'done',name:row.name,size:row.size}
}

export async function deviceBackup(s,nonce,req,limit,test){
  if((await s.json(settings))?.nonce!==nonce)fail(401,'Token sudah dicabut atau diganti.')
  if(test){
    const probe='pending/probe-'+random()+'.json'
    const value=random()
    await s.save(probe,{value})
    try{
      if((await s.json(probe))?.value!==value) fail(502,'Tes baca gagal.')
      await s.list(true)
    }finally{await s.remove(probe)}
    return {ok:true}
  }
  // Record only safe stage names and application errors, never the request,
  // Authorization header, image data or upstream exception text.
  const trace={stage:'request'}
  const record=event=>s.save(eventKey(nonce),{...event,at:new Date().toISOString()}).catch(()=>{})
  try{
    const result=await processBackup(s,nonce,req,limit,trace)
    if(result.state==='authorized')await record({stage:'authorized'})
    if(result.state==='partial')await record({stage:'partial',part:result.part,count:result.count})
    return result
  }catch(error){
    const known=Number.isInteger(error.status) && error.status>=400 && error.status<=599
    await record({stage:trace.stage,status:known?error.status:502,
      detail:known?error.message:'Penyimpanan tidak merespons. Periksa koneksi dan ulangi.'})
    throw error
  }
}

async function processBackup(s,nonce,req,limit,trace){
  let form,advance
  if(req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()==='application/json'){
    let input
    try{input=await req.json()}catch{fail(400,'Data Pintasan tidak valid.')}
    if(input?.action || input?.batch || input?.encoding==='raw'){
      trace.stage=['begin','plan','check','oversize','confirm','finish'].includes(input.action)?input.action:'receive'
      const step=await queue(s,nonce,input)
      if(step.state)return step
      advance=step.advance
    }else if(input?.encoding!=='base64')fail(400,'Format Pintasan tidak valid.')
    form=new FormData()
    for(const name of ['name','date','sha256','count','part','data','encoding']){
      if(input[name])form.set(name,String(input[name]))
    }
    if(typeof input.preview==='string' && input.preview.length){
      form.set('thumbnail',new Blob([Buffer.from(input.preview,'base64')],{type:'image/jpeg'}),'preview.jpg')
    }
  }else{
    try{form=await req.formData()}catch{fail(400,'Pilih Request Body berupa Form.')}
  }
  trace.stage='receive'
  const input=await receive(s,form,nonce,limit)
  if(input.pending)return {state:'partial',part:input.part,count:input.count}
  trace.stage='store'
  const result=await store(s,form,input,limit)
  if(input.previous)await Promise.all(input.previous.map(k=>s.remove(k)))
  trace.stage='progress'
  const last={...result,at:new Date().toISOString()}
  await s.save(lastKey,last)
  if(advance)await advance(result.state)
  else await s.remove(eventKey(nonce)).catch(()=>{})
  return {state:result.state,at:last.at}
}
