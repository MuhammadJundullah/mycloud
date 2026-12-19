import {createHmac, createHash} from 'node:crypto'

export const hash = value => createHash('sha256').update(value).digest('hex')
export const mac = (key, value) => createHmac('sha256',key).update(value).digest()
const escape = s => encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())
export function fail(status, message) {
  throw Object.assign(new Error(message),{status})
}

// Sign only requests to the configured gateway. CDN requests never carry S3 headers.
export function signedRequest(env, method, key, query, body, now=new Date()) {
  const endpoint = env.S3_ENDPOINT.replace(/\/$/,'')
  const host = new URL(endpoint).host
  const path = '/'+env.S3_BUCKET+(key?'/'+key.split('/').map(escape).join('/'):'')
  const args = Object.keys(query).sort().map(k=>escape(k)+'='+escape(query[k])).join('&')
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g,'')
  const day = date.slice(0,8)
  const region = env.S3_REGION || 'us-east-1'
  const digest = hash(body??'')
  const names = 'host;x-amz-content-sha256;x-amz-date'
  const headers = 'host:'+host+'\nx-amz-content-sha256:'+digest+'\nx-amz-date:'+date+'\n'
  const canonical = [method,path,args,headers,names,digest].join('\n')
  const scope = day+'/'+region+'/s3/aws4_request'
  const signingKey = scope.split('/').reduce(mac,'AWS4'+env.S3_SECRET_KEY)
  const signature = mac(signingKey,['AWS4-HMAC-SHA256',date,scope,hash(canonical)].join('\n')).toString('hex')
  return {
    url:endpoint+path+(args?'?'+args:''),
    headers:{
      'x-amz-date':date, 'x-amz-content-sha256':digest,
      authorization:'AWS4-HMAC-SHA256 Credential='+env.S3_ACCESS_KEY+'/'+scope+', SignedHeaders='+names+', Signature='+signature
    }
  }
}

export function gateway(env, transport=fetch) {
  if (!/^https:\/\/[a-z0-9_-]+\.s3\.hf\.co\/?$/i.test(env.S3_ENDPOINT)
    || !/^[\w.-]+$/.test(env.S3_BUCKET||'') || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY)
    fail(503,'Lengkapi variabel S3 pada Netlify Functions.')
  const prefix = (env.S3_PREFIX || 'media/').replace(/\/$/,'')+'/'
  if (!/^(?:[\w-]+\/)+$/.test(prefix)) fail(503,'S3_PREFIX tidak valid.')
  async function call(method,key,{query={},body,headers={},redirect=false,optional=false,signal=AbortSignal.timeout(30000)}={}) {
    const signed = signedRequest(env,method,key?prefix+key:'',query,body)
    let r = await transport(signed.url,{method,body,headers:{...signed.headers,...headers},redirect:'manual',signal})
    if (method==='GET' && [301,302,307,308].includes(r.status)) {
      const url = new URL(r.headers.get('location'),signed.url)
      if(url.protocol!=='https:' || url.host===new URL(signed.url).host) fail(502,'Pengalihan S3 tidak valid.')
      await r.body?.cancel()
      if(redirect) return new Response(null,{status:302,headers:{location:url.href}})
      r = await transport(url,{headers:headers.range?{range:headers.range}:{},signal})
    }
    if (optional && r.status===404) return null
    if (!r.ok) {
      await r.body?.cancel()
      if(r.status===412) fail(409,'Objek telah berubah. Coba lagi.')
      if(r.status===404) fail(404,'Objek tidak ditemukan di bucket.')
      if(r.status===403) fail(502,'Akses S3 ditolak. Periksa kredensial dan izin bucket.')
      fail(502,'Gateway penyimpanan mengembalikan HTTP '+r.status+'.')
    }
    return r
  }

  return {
    prefix,call,
    get:(key,options)=>call('GET',key,options),
    json:async key=>(await call('GET',key,{optional:true}))?.json()
  }
}
