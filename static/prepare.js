import {sha256} from './hash/sha2.js'
import {bytesToHex} from './hash/utils.js'

export const CHUNK=3*1024**2
export const digest=async blob=>bytesToHex(sha256(new Uint8Array(await blob.arrayBuffer())))

// Look for DateTimeOriginal in the TIFF IFD embedded in JPEG or HEIF.
function takenAt(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  for(let i=0;i<bytes.length-8;i++){
    if(bytes[i]!==73 && bytes[i]!==77)continue
    const magic=view.getUint32(i)
    if(magic!==0x49492a00 && magic!==0x4d4d002a)continue
    const little=bytes[i]===73
    const u16=offset=>view.getUint16(i+offset,little)
    const u32=offset=>view.getUint32(i+offset,little)
    try{
      let dir=u32(4)
      for(let depth=0;depth<2;depth++){
        const count=Math.min(u16(dir),1024)
        let next
        for(let j=0;j<count;j++){
          const entry=dir+2+j*12, tag=u16(entry)
          if(tag===34665)next=u32(entry+8)
          if(tag===36867){
            const p=i+u32(entry+8)
            const text=new TextDecoder().decode(bytes.subarray(p,p+19))
            if(/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(text))return text.slice(0,10).replaceAll(':','-')+'T'+text.slice(11)
          }
        }
        if(!next)break
        dir=next
      }
    }catch{ /* ignore incomplete EXIF */ }
  }
}

async function preview(file){
  const url=URL.createObjectURL(file)
  const video=file.type.startsWith('video/') || /\.(mp4|mov|mkv|m4v|webm)$/i.test(file.name)
  const el=document.createElement(video?'video':'img')
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d')
  let timer,width=0,height=0
  try{
    await new Promise((resolve,reject)=>{
      timer=setTimeout(reject,12000)
      el.onerror=reject
      if(video){
        el.muted=true
        el.playsInline=true
        el.preload='auto'
        el.onloadedmetadata=()=>{el.currentTime=Math.min(0.1,el.duration/2)||0}
        el.onloadeddata=resolve
        el.onseeked=resolve
      }else el.onload=resolve
      el.src=url
    })
    width=el.videoWidth||el.naturalWidth
    height=el.videoHeight||el.naturalHeight
    if(!width||!height)throw Error()
    const scale=Math.min(1,640/Math.max(width,height))
    canvas.width=Math.max(1,Math.round(width*scale))
    canvas.height=Math.max(1,Math.round(height*scale))
    ctx.drawImage(el,0,0,canvas.width,canvas.height)
  }catch{
    canvas.width=canvas.height=320
    ctx.fillStyle='#202837'
    ctx.fillRect(0,0,320,320)
    ctx.textAlign='center'
    ctx.fillStyle='#9cc4ff'
    ctx.font='bold 36px sans-serif'
    ctx.fillText(file.name.split('.').pop().slice(0,6).toUpperCase(),160,174)
  }finally{
    clearTimeout(timer)
    el.removeAttribute('src')
    if(video)el.load()
    URL.revokeObjectURL(url)
  }
  return {width:width||0,height:height||0,jpeg:canvas.toDataURL('image/jpeg',.78).split(',')[1]}
}

export async function prepare(file,label){
  const h=sha256.create()
  let date
  for(let pos=0;pos<file.size;pos+=CHUNK){
    const bytes=new Uint8Array(await file.slice(pos,pos+CHUNK).arrayBuffer())
    if(!pos) date=takenAt(bytes)
    h.update(bytes)
    label.textContent='Menghitung SHA-256 '+Math.floor(100*(pos+bytes.length)/file.size)+'%'
  }
  label.textContent='Menyiapkan pratinjau…'
  return {name:file.name,size:file.size,id:bytesToHex(h.digest()),
    date:date||new Date(file.lastModified||Date.now()).toISOString().slice(0,19),
    ...await preview(file)}
}
