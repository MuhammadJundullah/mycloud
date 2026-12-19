import {fail} from './s3.mjs'

export const formats = {
  jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',
  heic:'image/heic',heif:'image/heif',avif:'image/avif',tif:'image/tiff',tiff:'image/tiff',
  mov:'video/quicktime',mp4:'video/mp4',m4v:'video/mp4',mkv:'video/x-matroska',webm:'video/webm'
}
export const uidPattern=/^[a-f0-9]{64}$/
export const meta=id=>'metadata/'+id+'.json'
export const thumb=id=>'thumbnails/'+id+'.jpg'
export const original=r=>r.kind+'s/'+r.date.slice(0,7).replace('-','/')+'/'+r.id+'.'+r.ext

export function validate(row) {
  const {id,name,date,size,width,height}=row
  const ext=typeof name==='string' && name.includes('.') && name.split('.').pop().toLowerCase()
  if (!Object.hasOwn(formats,ext) || !uidPattern.test(id) || typeof id!=='string'
    || /[/\\\x00-\x1f]/.test(name) || name.length>255
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(date) || !Number.isFinite(Date.parse(date))
    || !Number.isSafeInteger(size) || size<1
    || ![width,height].every(x=>Number.isInteger(x) && x>=0 && x<=100000))
    fail(422,'Nama, format atau informasi media tidak valid.')
  return {id,name,date,size,width,height,ext,kind:formats[ext].split('/')[0]==='video'?'video':'photo'}
}

export async function lookup(s,id) {
  const row=await s.json(meta(id))
  if(!row || row.id!==id) fail(404,'Media tidak ditemukan.')
  return validate(row)
}

// The snapshot is disposable. Individual JSON records remain authoritative.
const snapshot='metadata/gallery-cache.json'
let local
export function invalidate(){local=undefined}
export async function catalog(s,fresh=false) {
  if(!fresh && local?.store===s && Date.now()<local.until) return local
  const files=await s.list()
  let saved=[]
  if(files.has(snapshot)) saved=await s.json(snapshot) || []
  const cache=new Map(saved.map(r=>[r.id,r]))
  const ids=[...files.keys()].filter(k=>/^metadata\/[0-9a-f]{64}\.json$/.test(k)).map(k=>k.slice(9,-5))
  const missing=ids.filter(id=>!cache.has(id))
  const deadline=Date.now()+20000
  for(let i=0;i<missing.length;i+=10) {
    await Promise.all(missing.slice(i,i+10).map(async id=>cache.set(id,await lookup(s,id))))
    if(Date.now()>deadline && i+10<missing.length) {
      await s.save(snapshot,[...cache.values()])
      fail(503,'Indeks sedang dibuat. Tekan Coba lagi untuk melanjutkan.')
    }
  }
  const rows=ids.map(id=>validate(cache.get(id))).filter(r=>files.get(original(r))===r.size)
  if(missing.length || saved.length!==rows.length) {
    await s.save(snapshot,rows)
    files.set(snapshot,Buffer.byteLength(JSON.stringify(rows)))
  }
  const used=[...files.values()].reduce((a,b)=>a+b,0)
  local={store:s,until:Date.now()+30000,rows,used}
  return local
}

export async function gallery(s,params,limit) {
  const {rows,used}=await catalog(s,params.get('fresh')==='1')
  const kind=params.get('kind')||'all'
  const search=(params.get('q')||'').toLowerCase()
  const sign=params.get('oldest')==='true'?1:-1
  const offset=Math.max(0,Number(params.get('offset'))||0)
  const summary={photo:{size:0,count:0},video:{size:0,count:0}}
  const matches=rows.filter(r=>{
    summary[r.kind].size+=r.size
    summary[r.kind].count++
    return (kind==='all'||kind===r.kind) && r.name.toLowerCase().includes(search)
  })
  matches.sort((a,b)=>sign*(a.date.localeCompare(b.date)||a.id.localeCompare(b.id)))
  return {...summary,used,limit,total:matches.length,items:matches.slice(offset,offset+48)}
}

export async function media(s,req,id,mode) {
  if(mode==='thumb') {
    const r=await s.get(thumb(id))
    return new Response(r.body,{headers:{'content-type':'image/jpeg'}})
  }
  const row=await lookup(s,id)
  if(req.method==='DELETE'){
    for(const key of [original(row),thumb(id),meta(id),snapshot]) await s.remove(key)
    invalidate()
    return Response.json({ok:true})
  }
  const range=req.headers.get('range')
  const size=row.size
  const headers={'accept-ranges':'bytes','content-type':formats[row.ext]}
  const options={headers:{},redirect:mode==='view'||size>16*1024**2}
  if(range) {
    const parts=/^bytes=(\d*)-(\d*)$/.exec(range)
    const start=parts?.[1]?Number(parts[1]):Math.max(0,size-Number(parts?.[2]))
    const end=parts?.[1] && parts[2]?Math.min(size-1,Number(parts[2])):size-1
    if(!parts || start>end || !Number.isSafeInteger(start)) return new Response(null,{status:416,headers:{'content-range':'bytes */'+size}})
    options.headers.range='bytes='+start+'-'+end
  }
  const r=await s.get(original(row),options)
  if(r.status===302)return r
  if(Number(r.headers.get('content-length')||size)>16*1024**2) {
    await r.body?.cancel()
    fail(502,'CDN tidak menyediakan tautan unduhan untuk file besar.')
  }
  if(mode==='download') headers['content-disposition']="attachment; filename*=UTF-8''"+encodeURIComponent(row.name).replaceAll("'","%27")
  for(const key of ['content-range','content-length']) if(r.headers.has(key)) headers[key]=r.headers.get(key)
  return new Response(r.body,{status:r.status,headers})
}
