import { createHash } from 'node:crypto'
import { mkdir, rm, copyFile, cp, readFile, writeFile } from 'node:fs/promises'

await mkdir('dist/static/hash', {recursive:true})
await mkdir('dist/gallery', {recursive:true})
for (const name of ['style.css','app.js','manifest.json','prepare.js']) {
  await copyFile('static/'+name,'dist/static/'+name)
}
await cp('static/icons','dist/static/icons',{recursive:true})
for (const name of ['sha2.js','_md.js','_u64.js','utils.js','LICENSE']) {
  await copyFile('node_modules/@noble/hashes/'+name,'dist/static/hash/'+name)
}
await copyFile('static/sw.js','dist/sw.js')
for (const [source, target] of [['login','index'],['index','gallery/index']]) {
  const html = await readFile('static/'+source+'.html','utf8')
  await writeFile('dist/'+target+'.html',html.replace('<html lang="id">','<html lang="id" data-netlify-app="true">'))
}

// Only ship Apple-signed archives. The source plist is not installable on iOS.
const origin=(await readFile('shortcuts/origin.txt','utf8')).trim()
if(!/^https:\/\/[a-z0-9.-]+$/.test(origin))throw Error('Origin Pintasan tidak valid.')
const path='shortcuts/Backup MyCloud.shortcut'
const archive=await readFile(path).catch(e=>{if(e.code!=='ENOENT')throw e})
const signed=archive?.subarray(0,4).toString()==='AEA1'
if(archive && !signed)throw Error('Jalankan Siapkan Pintasan.command di Mac untuk menandatangani Pintasan.')
if(signed){
  const checksums=(await readFile('shortcuts/signed.sha256','utf8')).split(/\r?\n/)
  for(const name of ['Backup MyCloud.plist','Backup MyCloud.shortcut']){
    const digest=createHash('sha256').update(await readFile('shortcuts/'+name)).digest('hex')
    if(!checksums.includes(digest+'  '+name))throw Error('Templat berubah. Jalankan ulang Siapkan Pintasan.command.')
  }
}
const target='dist/Backup MyCloud.shortcut'
if(signed)await copyFile(path,target)
else await rm(target,{force:true})
const gallery='dist/gallery/index.html'
const content=await readFile(gallery,'utf8')
await writeFile(gallery,content.replace('id="backup" hidden',
  'id="backup" data-origin="'+origin+'" data-signed="'+signed+'" hidden'))
