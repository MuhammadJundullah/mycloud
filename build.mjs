import { mkdir, copyFile, cp, readFile, writeFile } from 'node:fs/promises'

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
