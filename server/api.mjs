import {randomBytes,timingSafeEqual} from 'node:crypto'
import {bucket,fail,hash,mac} from './s3.mjs'
import {gallery,media} from './library.mjs'
import {start,upload} from './uploads.mjs'

const safeEqual=(a,b)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)))
const secureHeaders={'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
function sessionKey(env) {
  if (!env.APP_USERNAME || !env.APP_PASSWORD || (env.SESSION_SECRET||'').length<32)
    fail(503,'Atur APP_USERNAME, APP_PASSWORD dan SESSION_SECRET (minimal 32 karakter) di Netlify.')
  return mac(env.SESSION_SECRET,JSON.stringify([env.APP_USERNAME,env.APP_PASSWORD]))
}
function auth(req,key){
  const cookie=req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-cloud=(\d+\.[a-f0-9]{32})\.([a-f0-9]{64})(?:;|$)/)
  return cookie && Number(cookie[1].split('.')[0])>Date.now() && safeEqual(cookie[2],mac(key,cookie[1]).toString('hex'))
}
function cookie(value,seconds){
  return Response.json({ok:true},{headers:{'set-cookie':'__Host-cloud='+value+'; Max-Age='+seconds+'; Path=/; HttpOnly; Secure; SameSite=Strict'}})
}
async function json(req){
  try {return await req.json()}catch{fail(400,'JSON tidak valid.')}
}

export function makeHandler(env,storage) {
  async function route(req){
    const {pathname:path,searchParams:params,origin}=new URL(req.url)
    const method=req.method
    if(method!=='GET' && (req.headers.get('x-mycloud')!=='1' ||
        (req.headers.has('origin') && req.headers.get('origin')!==origin))) fail(403,'Permintaan ditolak.')
    const key=sessionKey(env)
    if(path==='/api/login' && method==='POST'){
      const data=await json(req)
      if(typeof data?.username!=='string' || typeof data.password!=='string' ||
        !(safeEqual(data.username,env.APP_USERNAME) & safeEqual(data.password,env.APP_PASSWORD)))
        fail(401,'Nama pengguna atau kata sandi salah.')
      const value=(Date.now()+86400000)+'.'+randomBytes(16).toString('hex')
      return cookie(value+'.'+mac(key,value).toString('hex'),86400)
    }
    const signedIn=!!auth(req,key)
    if(path==='/api/session' && method==='GET')return Response.json({signedIn})
    if(!signedIn)fail(401,'Silakan masuk kembali.')
    if(path==='/api/logout' && method==='POST')return cookie('',0)
    const limit=Number(env.STORAGE_LIMIT_GB||100)*1e9
    if(!Number.isSafeInteger(limit)||limit<=0)fail(503,'Batas penyimpanan tidak valid.')
    storage??=bucket(env)
    if(path==='/api/status' && method==='GET'){
      await storage.list(true)
      return Response.json({connected:true})
    }
    if(path==='/api/gallery' && method==='GET')return Response.json(await gallery(storage,params,limit))
    const file=/^\/api\/media\/([0-9a-f]{64})(?:\/(view|download|thumb))?$/.exec(path)
    if(file && (file[2]?method==='GET':method==='DELETE'))return media(storage,req,file[1],file[2])
    if(path==='/api/uploads' && method==='POST')return Response.json(await start(storage,await json(req),limit))
    const job=/^\/api\/uploads\/([0-9a-f]{64})(\/finish)?$/.exec(path)
    if(job && (job[2]?method==='POST':['GET','PUT'].includes(method)))
      return Response.json(await upload(storage,job[1],req,params))
    fail(404,'Rute tidak ditemukan.')
  }
  return async req=>{
    try {
      const response=await route(req)
      for(const [k,v] of Object.entries(secureHeaders))response.headers.set(k,v)
      return response
    }catch(e){
      const known=Number.isInteger(e.status) && e.status>=400 && e.status<=599
      return Response.json({detail:known?e.message:'Operasi gagal. Periksa koneksi S3 atau coba lagi.'},
        {status:known?e.status:502,headers:secureHeaders})
    }
  }
}
