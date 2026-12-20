import {isIP} from 'node:net'
import {fail} from './s3.mjs'
import {safeEqual} from './session.mjs'

const path='metadata/security/login.json'
const delays=[1,20,60,360,1440]
const day=86400000

export async function loginHistory(storage){
  return {events:(await storage.json(path))?.events??[]}
}

// Serialize attempts across cold starts and concurrent Netlify invocations.
export async function checkLogin(storage,env,data,context,req){
  const ip=isIP(context?.ip)?context.ip:'unknown'
  const ua=(req.headers.get('user-agent')||'').slice(0,512)
  const os=ua.match(/iPhone|iPad|Android|Windows|Macintosh|Linux/)?.[0]||'Perangkat tidak dikenal'
  const browser=/Edg/.test(ua)?'Edge':/Firefox|FxiOS/.test(ua)?'Firefox':
    /Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':''
  const device=[os,browser].filter(Boolean).join(' · ')
  for(let retry=0;retry<5;retry++){
    const head=await storage.head(path)
    const tag=head?.headers.get('etag')
    const record=await storage.json(path)
    if(!!head!==!!record)continue
    if(head&&!tag)fail(503,'Riwayat login tidak dapat diperbarui.')
    const {attempts={},events=[]}=record??{}
    const now=Date.now()
    for(const [address,entry] of Object.entries(attempts)){
      if(now-entry.last>=day && now>=entry.until)delete attempts[address]
    }
    const row=attempts[ip]??{failed:0,until:0}
    const blocked=row.until>now
    const valid=!blocked && typeof data?.username==='string' && typeof data.password==='string' &&
      (safeEqual(data.username,env.APP_USERNAME) & safeEqual(data.password,env.APP_PASSWORD))
    if(valid)delete attempts[ip]
    else if(!blocked){
      row.failed++
      row.last=now
      if(row.failed%3===0)row.until=now+60000*delays[Math.min(row.failed/3-1,delays.length-1)]
      if(!attempts[ip] && Object.keys(attempts).length>=2048){
        const oldest=Object.keys(attempts).find(address=>attempts[address].until<=now)
        if(!oldest)fail(503,'Terlalu banyak percobaan masuk. Coba lagi nanti.')
        delete attempts[oldest]
      }
      attempts[ip]=row
    }
    const wait=valid?0:Math.max(0,Math.ceil((row.until-now)/1000))
    const result=valid?'success':blocked?'blocked':wait?'locked':'failed'
    // Coalesce repeated requests during the same lock without extending it.
    if(!blocked || !row.logged){
      if(blocked)row.logged=true
      else delete row.logged
      events.unshift({at:now,ip,device,result,wait})
      events.length=Math.min(events.length,100)
      try{
        await storage.save(path,{attempts,events},tag?{'if-match':tag}:{'if-none-match':'*'})
      }catch(error){
        if(error.status===409)continue
        throw error
      }
    }
    if(wait)return Response.json({detail:'Terlalu banyak percobaan masuk.',retryAfter:wait},
      {status:429,headers:{'Retry-After':String(wait)}})
    if(!valid)fail(401,'Nama pengguna atau kata sandi salah.')
    return null
  }
  fail(503,'Login sedang sibuk. Coba lagi sebentar.')
}
