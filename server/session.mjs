import {timingSafeEqual} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {hash,mac,fail} from './gateway.mjs'

export const safeEqual=(a,b)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)))
const secureHeaders={'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
export function sessionKey(env) {
  if (!env.APP_USERNAME || !env.APP_PASSWORD || (env.SESSION_SECRET||'').length<32)
    fail(503,'Atur APP_USERNAME, APP_PASSWORD dan SESSION_SECRET (minimal 32 karakter) di Netlify.')
  return mac(env.SESSION_SECRET,JSON.stringify([env.APP_USERNAME,env.APP_PASSWORD]))
}
export function auth(req,key){
  const cookie=req.headers.get('cookie')?.match(/(?:^|;\s*)__Host-cloud=(\d+\.[a-f0-9]{32})\.([a-f0-9]{64})(?:;|$)/)
  return cookie && Number(cookie[1].split('.')[0])>Date.now() && safeEqual(cookie[2],mac(key,cookie[1]).toString('hex'))
}

export function privateHandler(route){
  return async (req,context)=>{
    try {
      const response=await route(req,context)
      for(const [k,v] of Object.entries(secureHeaders))response.headers.set(k,v)
      return response
    }catch(e){
      const known=Number.isInteger(e.status) && e.status>=400 && e.status<=599
      const state=new URL(req.url).pathname==='/api/backup'?'error':undefined
      return Response.json({state,detail:known?e.message:'Operasi gagal. Periksa koneksi S3 atau coba lagi.'},
        {status:known?e.status:502,headers:secureHeaders})
    }
  }
}
