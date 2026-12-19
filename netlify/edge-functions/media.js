import {gateway,fail} from '../../server/gateway.mjs'
import {auth,sessionKey,privateHandler} from '../../server/session.mjs'
import {media} from '../../server/library.mjs'

export const config={path:['/api/media/:id/view','/api/media/:id/download']}

export default privateHandler(async req=>{
  const path=/^\/api\/media\/([0-9a-f]{64})\/(view|download)$/.exec(new URL(req.url).pathname)
  if(!path)fail(404,'Media tidak ditemukan.')
  if(req.method!=='GET' && req.method!=='HEAD')fail(405,'Metode tidak didukung.')
  const env={}
  for(const key of ['APP_USERNAME','APP_PASSWORD','SESSION_SECRET','S3_ENDPOINT','S3_REGION',
    'S3_BUCKET','S3_ACCESS_KEY','S3_SECRET_KEY','S3_PREFIX'])env[key]=Netlify.env.get(key)
  if(!auth(req,sessionKey(env)))fail(401,'Silakan masuk kembali.')
  return media(gateway(env),req,path[1],path[2])
})
