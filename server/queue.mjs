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
  const {processed,duplicates,skipped,total,lastSkipped,activity,more}=row
  return {processed,duplicates,skipped,total,lastSkipped,activity,more}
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
  const save=(next,stage)=>s.save(key,{...next,activity:{stage,at:new Date().toISOString()}},
    tag?{'if-match':tag}:{'if-none-match':'*'})

  if(input.action==='begin'){
    // One extra photo tells us if the list continues beyond this page.
    return {state:'authorized',limit:(current?.processed||0)+pageSize+1}
  }
  if(input.action==='plan'){
    const total=photoCount(input.total)
    const bounded=input.limit!==undefined
    const cap=bounded?photoCount(input.limit):null
    if(bounded && cap!==(current?.processed||0)+pageSize+1)
      fail(409,'Batas foto berubah. Jalankan ulang Pintasan.')
    if(bounded && total<(current?.processed||0))
      fail(409,'Foto yang bisa dibaca berkurang. Cek izin Foto sebelum memilih Periksa ulang.')
    const more=bounded && total===cap
    const row=!current || (!bounded && total<current.total)?empty():current
    const first=row.processed+1,last=Math.min(total,row.processed+pageSize)
    const batch=randomBytes(16).toString('hex')
    const state=first>last?'caughtup':'ready'
    const baseline={duplicates:row.duplicates,skipped:row.skipped}
    await save({...row,total,first,last,batch,baseline,confirmedId:undefined,more:more||undefined},state)
    const positions=Array.from({length:last-first+1},(_,i)=>i+1)
    return {state,first,last,batch,positions}
  }

  const batch=typeof input.batch==='string'?input.batch.trim():''
  if(!current)fail(409,'Antrean belum tersedia. Jalankan ulang Pintasan.')
  if(!batch)fail(409,'Pintasan tidak mengirim kode sesi. Pasang versi terbaru dan pilih Ganti.')
  if(current.batch!==batch)
    fail(409,'Kode sesi berbeda. Hentikan Pintasan lain dan jalankan satu kali saja.')
  if(input.action==='finish'){
    if(!current.baseline || current.first>current.last)
      fail(409,'Sesi tidak aktif. Jalankan kembali Pintasan.')
    const count=current.processed-current.first+1
    if(current.processed!==current.last)
      fail(409,count===0?'iPhone belum menyelesaikan satu foto pun. Periksa pilihan foto di Pintasan.':
        'Baru '+count+' foto diperiksa dalam sesi ini. Jalankan kembali Pintasan.')
    const duplicates=current.duplicates-current.baseline.duplicates
    const skipped=current.skipped-current.baseline.skipped
    const uploaded=count-duplicates-skipped
    return {state:'complete',summary:uploaded+' foto baru tersimpan · '+duplicates+' sudah ada · '+skipped+' dilewati.'}
  }
  const expected=current.processed-current.first+2
  const index=typeof input.index==='string'?Number(input.index.trim()):input.index
  if(!Number.isSafeInteger(index) || index<1 || index>pageSize)
    fail(409,'Nomor foto tidak valid. Server menunggu nomor '+expected+'. Perbarui Pintasan dan pilih Ganti.')
  const id=String(input.sha256||'').toLowerCase()
  if(input.action==='confirm'){
    if(index!==expected-1 || !uidPattern.test(id) || current.confirmedId!==id)
      fail(409,'Foto nomor '+index+' belum terverifikasi. Jalankan ulang untuk melanjutkan dari posisi terakhir.')
    return {state:'confirmed'}
  }
  if(current.processed>=current.last)fail(409,'Sesi ini sudah selesai. Mulai sesi berikutnya.')
  if(index!==expected)
    fail(409,'Server menunggu foto nomor '+expected+' dalam sesi ini, tetapi menerima nomor '+index+'. Jalankan ulang Pintasan.')
  async function advance(state){
    const next={...current,processed:current.processed+1,confirmedId:state==='skipped'?undefined:id}
    if(state==='duplicate')next.duplicates++
    if(state==='skipped'){
      next.skipped++
      next.lastSkipped=String(input.name||'Foto tanpa nama').slice(0,255)
    }
    await save(next,state)
    return {state}
  }
  if(input.action==='oversize'){
    if(!Number.isSafeInteger(Number(input.count))||Number(input.count)<=12)fail(422,'Ukuran tidak sesuai.')
    return advance('skipped')
  }
  if(!uidPattern.test(id))fail(422,'SHA-256 tidak valid.')
  if(input.action==='check'){
    const stored=await s.json(meta(id))
    if(!stored){
      await save(current,'upload')
      return {state:'upload'}
    }
    const row=validate(stored)
    const object=await s.head(original(row))
    if(row.id!==id || !object || Number(object.headers.get('content-length'))!==row.size)
      fail(409,'Cadangan lama tidak lengkap. Periksa bucket.')
    return advance('duplicate')
  }
  if(input.encoding!=='raw')fail(422,'Format antrean tidak valid.')
  return {advance}
}

// Shortcuts may format the result of Count using the iPhone's locale.
function photoCount(value){
  const text=String(value).trim()
  const total=/^[1-9]\d{0,2}([., \u00a0\u202f])\d{3}(?:\1\d{3})*$/.test(text)
    ?Number(text.replace(/\D/g,'')):/^\d+$/.test(text)?Number(text):NaN
  if(!Number.isSafeInteger(total)||total<0)fail(422,'Jumlah foto tidak valid.')
  return total
}
