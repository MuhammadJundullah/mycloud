import {randomBytes} from 'node:crypto'
import {bucket,fail,mac} from './s3.mjs'
import {gallery,media} from './library.mjs'
import {claimBackup,manageBackup,deviceBackup,checkToken} from './backup.mjs'
import {start,upload} from './uploads.mjs'

import {checkLogin,loginHistory} from './login.mjs'
import {sessionKey,auth,privateHandler} from './session.mjs'

function cookie(value,seconds){
  return Response.json({ok:true},{headers:{'set-cookie':'__Host-cloud='+value+'; Max-Age='+seconds+'; Path=/; HttpOnly; Secure; SameSite=Strict'}})
}
async function json(req){
  try {return await req.json()}catch{fail(400,'JSON tidak valid.')}
}

export function makeHandler(env,storage) {
  async function route(req,context){
    const {pathname:path,searchParams:params,origin}=new URL(req.url)
    const method=req.method
    const limit=Number(env.STORAGE_LIMIT_GB||100)*1e9
    if(!Number.isSafeInteger(limit)||limit<=0)fail(503,'Batas penyimpanan tidak valid.')
    if(method==='POST' && path==='/api/backup/claim'){
      storage??=bucket(env)
      return claimBackup(storage,sessionKey(env),req)
    }
    if(method==='POST' && (path==='/api/backup'||path==='/api/backup/test')){
      const nonce=checkToken(req,sessionKey(env))
      storage??=bucket(env)
      return Response.json(await deviceBackup(storage,nonce,req,limit,path.endsWith('/test')))
    }
    if(method!=='GET' && (req.headers.get('x-mycloud')!=='1' ||
        (req.headers.has('origin') && req.headers.get('origin')!==origin))) fail(403,'Permintaan ditolak.')
    const key=sessionKey(env)
    if(path==='/api/login' && method==='POST'){
      const data=await json(req)
      storage??=bucket(env)
      const denied=await checkLogin(storage,env,data,context,req)
      if(denied)return denied
      const value=(Date.now()+86400000)+'.'+randomBytes(16).toString('hex')
      return cookie(value+'.'+mac(key,value).toString('hex'),86400)
    }
    const signedIn=!!auth(req,key)
    if(path==='/api/session' && method==='GET')return Response.json({signedIn})
    if(!signedIn)fail(401,'Silakan masuk kembali.')
    if(path==='/api/logout' && method==='POST')return cookie('',0)
    storage??=bucket(env)
    if(path==='/api/login-history' && method==='GET')return Response.json(await loginHistory(storage))
    if(path.startsWith('/api/backup/'))return Response.json(await manageBackup(storage,key,path,method))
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
  return privateHandler(route)
}
