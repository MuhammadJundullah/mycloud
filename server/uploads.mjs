import {hash,fail} from './s3.mjs'
import {formats,original,thumb,meta,validate,invalidate,catalog} from './library.mjs'

// Pair two binary requests to meet S3's minimum multipart size (5 MiB).
export const CHUNK=3*1024**2
const partSize=CHUNK*2
const jobKey=id=>'pending/'+id+'.json'
const halfKey=id=>'pending/'+id+'.part'
const progress=j=>({id:j.row.id,offset:j.offset,state:'uploading',verified:j.verified})
export function matches(data,ext){
  const ascii=data.toString('latin1',0,32)
  const magic=data.toString('hex',0,12)
  switch(ext){
    case 'jpg': case 'jpeg': return magic.startsWith('ffd8ff')
    case 'png': return magic.startsWith('89504e470d0a1a0a')
    case 'webp': return ascii.startsWith('RIFF') && ascii.slice(8,12)==='WEBP'
    case 'gif': return /^GIF8[79]a/.test(ascii)
    case 'tif': case 'tiff': return /^(49492a00|4d4d002a)/.test(magic)
    case 'webm': case 'mkv': return magic.startsWith('1a45dfa3')
    case 'heic': case 'heif': case 'avif': return /^ftyp(hei.|hev.|mif1|msf1|avi.)/.test(ascii.slice(4))
    default: return /^(ftyp|moov|mdat|wide|free)/.test(ascii.slice(4))
  }
}

export async function start(s,input,limit){
  const row=validate(input)
  const {id,size}=row
  const done=await s.json(meta(id))
  if(done){
    const head=await s.head(original(validate(done)))
    if(head && done.size===size && Number(head.headers.get('content-length'))===size && (done.preview===false || await s.head(thumb(id))))
      return {id,state:'duplicate',offset:size}
    if(head)fail(409,'Data cadangan lama tidak lengkap. Periksa bucket sebelum melanjutkan.')
  }
  const pending=await s.json(jobKey(id))
  if(pending && pending.created>Date.now()-6*86400000 && pending.row.size===size) return progress(pending)
  const jpeg=Buffer.from(String(input.jpeg||''),'base64')
  if(jpeg.length>300000 || !matches(jpeg,'jpg') || jpeg.readUInt16BE(jpeg.length-2)!==0xffd9)
    fail(422,'Thumbnail JPEG tidak valid.')
  if(size>partSize*10000) fail(413,'Ukuran melebihi batas multipart.')
  const {used}=await catalog(s)
  if(size+jpeg.length+used>limit)fail(413,'Kapasitas penyimpanan tidak cukup.')
  const job={row,created:Date.now(),offset:0,verified:0,parts:[]}
  await s.put(thumb(id),jpeg,'image/jpeg')
  if(size>CHUNK) job.uploadId=await s.start(original(row),formats[row.ext])
  await s.save(jobKey(id),job,pending?{}:{'if-none-match':'*'})
  return progress(job)
}

export async function upload(s,id,req,params) {
  const job=await s.json(jobKey(id))
  if(!job){
    const row=await s.json(meta(id))
    if(row)return {id,state:'done',offset:row.size}
    fail(404,'Unggahan tidak ditemukan. Pilih ulang file.')
  }
  const {row,offset,parts,uploadId}=job
  const key=original(row)
  if(req.method==='GET') return progress(job)
  if(req.method==='PUT'){
    if(Number(params.get('offset'))!==offset || offset>=row.size) fail(409,'Posisi berubah. Coba lagi.')
    const bytes=Buffer.from(await req.arrayBuffer())
    if(bytes.length!==Math.min(CHUNK,row.size-offset) || hash(bytes)!==req.headers.get('x-chunk-sha256'))
      fail(422,'Potongan tidak sesuai.')
    if(!offset && !matches(bytes,row.ext))fail(422,'Isi file tidak cocok dengan formatnya.')
    const next=offset+bytes.length
    if(!uploadId){
      if(hash(bytes)!==id) fail(422,'SHA-256 tidak cocok.')
      await s.put(key,bytes,formats[row.ext])
      parts.push({digest:id})
    }else if(offset%partSize===0 && next<row.size){
      await s.put(halfKey(id),bytes,'application/octet-stream')
      job.partial=hash(bytes)
    }else{
      let body=bytes
      if(offset%partSize){
        const first=Buffer.from(await (await s.get(halfKey(id))).arrayBuffer())
        if(hash(first)!==job.partial) fail(502,'Bagian sementara rusak.')
        body=Buffer.concat([first,bytes])
      }
      const etag=await s.part(key,uploadId,parts.length+1,body)
      parts.push({etag,digest:hash(body)})
    }
    job.offset=next
    await s.save(jobKey(id),job)
    return progress(job)
  }
  if(offset!==row.size)fail(409,'File belum lengkap.')
  if(!job.completed){
    if(uploadId && !await s.head(key))await s.complete(key,uploadId,parts)
    const head=await s.head(key)
    if(!head || Number(head.headers.get('content-length'))!==row.size) fail(502,'Ukuran objek tidak cocok.')
    job.completed=true
    await s.save(jobKey(id),job)
  }
  // Bounded verification per invocation. A repeated request continues from the last verified range.
  const end=Math.min(row.size,job.verified+partSize*3)
  const partial=job.verified>0 || end<row.size
  const r=await s.get(key,{headers:partial?{range:'bytes='+job.verified+'-'+(end-1)}:{}})
  if(partial && (r.status!==206 || r.headers.get('content-range')!=='bytes '+job.verified+'-'+(end-1)+'/'+row.size)) {
    await r.body?.cancel()
    fail(502,'Rentang verifikasi S3 tidak sesuai.')
  }
  const data=Buffer.from(await r.arrayBuffer())
  if(data.length!==end-job.verified) fail(502,'Pembacaan ulang tidak lengkap.')
  for(let i=0;i<data.length;i+=partSize){
    if(hash(data.subarray(i,i+partSize))!==parts[(job.verified+i)/partSize].digest)
      fail(502,'Verifikasi SHA-256 bagian gagal.')
  }
  job.verified=end
  if(end<row.size){
    await s.save(jobKey(id),job)
    return {...progress(job),state:'processing'}
  }
  if(!await s.head(thumb(id)))fail(502,'Thumbnail tidak tersedia.')
  await s.save(meta(id),row)
  if((await s.json(meta(id)))?.id!==id) fail(502,'Metadata belum terverifikasi.')
  if(uploadId) await s.remove(halfKey(id))
  await s.remove(jobKey(id))
  invalidate()
  return {id,state:'done',offset}
}
