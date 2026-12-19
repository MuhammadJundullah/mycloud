import {randomBytes} from 'node:crypto'
import {fail} from './s3.mjs'
import {meta,original,uidPattern,validate} from './library.mjs'

const pageSize=20
const path=nonce=>'metadata/shortcuts/progress-'+nonce+'.json'
const empty=()=>({processed:0,duplicates:0,skipped:0,total:0})

export async function progress(s,nonce){
  if(!nonce)return null
  const row=await s.json(path(nonce))
  if(!row)return null
  const {processed,duplicates,skipped,total,lastSkipped}=row
  return {processed,duplicates,skipped,total,lastSkipped}
}

export async function reset(s,nonce){
  if(nonce)await s.remove(path(nonce))
}

// Shortcuts numbers lists from 1. Each run claims a new page. Only an acknowledged
// item advances the position, so a disconnected phone can resume mid-page.
export async function queue(s,nonce,input){
  const key=path(nonce)
  const head=await s.head(key)
  const tag=head?.headers.get('etag')
  if(head && !tag)fail(502,'Progres tidak bisa diperbarui tanpa ETag.')
  const current=await s.json(key)
  const save=next=>s.save(key,next,tag?{'if-match':tag}:{'if-none-match':'*'})

  if(input.action==='plan'){
    const total=Number(input.total)
    if(!Number.isSafeInteger(total)||total<0)fail(422,'Jumlah foto tidak valid.')
    // Deletions or a reduced Photos permission can shift every following index.
    const row=!current || total<current.total?empty():current
    const first=row.processed+1,last=Math.min(total,row.processed+pageSize)
    const batch=randomBytes(16).toString('hex')
    await save({...row,total,first,last,batch})
    return {state:first>last?'caughtup':'ready',first,last,batch}
  }

  const index=Number(input.index)
  if(!current || current.batch!==input.batch || !Number.isInteger(index) || index<1 ||
     current.first+index-1!==current.processed+1 || current.processed>=current.last)
    fail(409,'Sesi berubah. Jalankan kembali Pintasan untuk melanjutkan.')
  async function advance(state){
    const next={...current,processed:current.processed+1}
    if(state==='duplicate')next.duplicates++
    if(state==='skipped'){
      next.skipped++
      next.lastSkipped=String(input.name||'Foto tanpa nama').slice(0,255)
    }
    await save(next)
    return {state}
  }
  if(input.action==='oversize'){
    if(!Number.isSafeInteger(Number(input.count))||Number(input.count)<=12)fail(422,'Ukuran tidak sesuai.')
    return advance('skipped')
  }
  const id=String(input.sha256||'').toLowerCase()
  if(!uidPattern.test(id))fail(422,'SHA-256 tidak valid.')
  if(input.action==='check'){
    const stored=await s.json(meta(id))
    if(!stored)return {state:'upload'}
    const row=validate(stored)
    const object=await s.head(original(row))
    if(row.id!==id || !object || Number(object.headers.get('content-length'))!==row.size)
      fail(409,'Cadangan lama tidak lengkap. Periksa bucket.')
    return advance('duplicate')
  }
  if(input.encoding!=='raw')fail(422,'Format antrean tidak valid.')
  return {advance}
}
