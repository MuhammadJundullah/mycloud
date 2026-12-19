import {DOMParser} from '@xmldom/xmldom'
import {gateway,fail} from './gateway.mjs'
export {hash,mac,fail,signedRequest} from './gateway.mjs'

const xml = str => new DOMParser().parseFromString(str,'application/xml')
const field = (el,name) => el.getElementsByTagName(name)[0]?.textContent

export function bucket(env,transport=fetch) {
  const {prefix,call,get,json}=gateway(env,transport)
  const put = (key,body,type,extra={})=>call('PUT',key,{body,headers:{'content-type':type,...extra}})
  return {
    prefix,get,json,
    put, save:(key,value,headers)=>put(key,JSON.stringify(value),'application/json',headers),
    head:key=>call('HEAD',key,{optional:true}),
    remove:key=>call('DELETE',key,{optional:true}),
    async list(check=false) {
      let token
      const files = new Map()
      do {
        const query = {'list-type':2,prefix,'max-keys':check?1:1000}
        if(token) query['continuation-token']=token
        const doc=xml(await (await call('GET','',{query})).text())
        if (!doc.documentElement || doc.documentElement.localName!=='ListBucketResult') fail(502,'Daftar objek tidak valid.')
        for(const el of Array.from(doc.getElementsByTagName('Contents'))) {
          const name=field(el,'Key')
          if(name.startsWith(prefix)) files.set(name.slice(prefix.length),Number(field(el,'Size')))
        }
        token=field(doc,'NextContinuationToken')
      } while(token && !check)
      return files
    },
    async start(key,type) {
      const r=await call('POST',key,{query:{uploads:''},headers:{'content-type':type}})
      return field(xml(await r.text()),'UploadId') || fail(502,'Multipart tidak tersedia.')
    },
    async part(key,uploadId,partNumber,body) {
      const r=await call('PUT',key,{query:{uploadId,partNumber},body})
      return r.headers.get('etag') || fail(502,'ETag bagian tidak tersedia.')
    },
    async complete(key,uploadId,parts) {
      const tags=parts.map(({etag},i)=>'<Part><PartNumber>'+(i+1)+'</PartNumber><ETag>'+etag.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</ETag></Part>')
      const body='<CompleteMultipartUpload>'+tags.join('')+'</CompleteMultipartUpload>'
      const r=await call('POST',key,{query:{uploadId},body,headers:{'content-type':'application/xml'}})
      if(xml(await r.text()).documentElement.localName!=='CompleteMultipartUploadResult') fail(502,'Multipart gagal diselesaikan.')
    }
  }
}
