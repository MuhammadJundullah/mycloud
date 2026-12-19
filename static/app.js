'use strict'
const $ = id => document.getElementById(id)
const paths = {
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  photo:'M3 4h18v16H3z M3 16l6-6 5 5 3-3 4 4 M16 8h.2',
  video:'M2 6h14v12H2z M16 10l6-4v12l-6-4',
  disk:'M3 15l3-11h12l3 11v5H3z M3 14h18 M16 17h1',
  exit:'M11 4H4v16h7 M9 12h12m-5-5 5 5-5 5',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  check:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  refresh:'M20 10a8 8 0 1 0 0 5M20 4v6h-6',
  plus:'M12 4v16M4 12h16',close:'M5 5l14 14M5 19 19 5',
  upload:'M4 16v5h16v-5M12 16V3m-5 5 5-5 5 5',
  download:'M4 16v5h16v-5M12 3v13m-5-5 5 5 5-5',
  zoom:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6M7 10h6m-3-3v6',
  left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',play:'M6 4v16l13-8z'
}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[name])
  svg.append(path)
  return svg
}
document.querySelectorAll('[data-icon]').forEach(el=>el.prepend(icon(el.dataset.icon)))
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{})
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload()})
async function api(url,method='GET',data){
  const res=await fetch('/api/'+url,{method,headers:{'X-MyCloud':'1','Content-Type':'application/json'},body:JSON.stringify(data)})
  if(res.status===401 && url!=='login') location.replace('/')
  const result=await res.json()
  if(!res.ok) throw Object.assign(new Error(typeof result.detail==='string'?result.detail:'Periksa format dan ukuran file.'),{status:res.status})
  return result
}
if($('login')){
  $('login').onsubmit=async e=>{
    e.preventDefault()
    try{await api('login','POST',Object.fromEntries(new FormData(e.target)));location.replace('/')}
    catch(err){document.querySelector('output').textContent=err.message}
  }
}else galleryApp()

function galleryApp(){
  let kind='all',items=[],total=0,loading=false,revision=0,selecting=false,current=0,timer,searchTimer
  const selected=new Set()
  const bytes=n=>{
    const i=Math.min(4,Math.floor(Math.log10(Math.max(1,n))/3))
    return +(n/1000**i).toFixed(2)+' '+['B','KB','MB','GB','TB'][i]
  }
  const date=value=>new Date(value).toLocaleDateString('id-ID',{day:'numeric',month:'long',year:'numeric'})
  const url=(item,mode)=>'/api/media/'+item.id+'/'+mode
  function toast(message){
    $('toast').textContent=message
    $('toast').hidden=false
    clearTimeout(timer)
    timer=setTimeout(()=>$('toast').hidden=true,4000)
  }
  async function logout(){
    try{await api('logout','POST');location.replace('/')}catch(e){toast(e.message)}
  }
  $('logout').onclick=$('mobileExit').onclick=logout
  document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close())
  function stats(r){
    const percent=r.used/r.limit*100
    $('usage').textContent=$('capacity').textContent=bytes(r.used)+' dari '+bytes(r.limit)
    document.querySelectorAll('main section progress,aside progress').forEach(p=>p.value=percent)
    $('remaining').textContent=percent.toFixed(2)+'% terpakai · '+bytes(Math.max(0,r.limit-r.used))+' tersisa'
    for(const k of ['photo','video']){
      $(k+'s').textContent=r[k].count+(k==='photo'?' foto':' video')
      $(k+'Bytes').textContent=bytes(r[k].size)
    }
  }
  async function status(){
    $('status').textContent='Memeriksa S3…'
    try{await api('status');$('status').textContent='S3 terhubung'}
    catch(e){$('status').textContent='S3 tidak terhubung · '+e.message}
  }
  function render(item,index){
    const day=item.date.slice(0,10)
    let grid=$(day)
    if(!grid){
      grid=document.createElement('div')
      grid.id=day
      grid.className='grid'
      const heading=document.createElement('h2')
      heading.textContent=date(item.date)
      $('groups').append(heading,grid)
    }
    const tile=document.createElement('button'),img=new Image()
    tile.title=img.alt=item.name
    tile.dataset.uid=item.id
    img.loading='lazy'
    img.src=url(item,'thumb')
    tile.append(img)
    if(item.kind==='video')tile.append(icon('play'))
    tile.onclick=()=>{
      if(!selecting)return show(index)
      if(selected.has(item.id))selected.delete(item.id)
      else selected.add(item.id)
      tile.classList.toggle('chosen',selected.has(item.id))
      selection()
    }
    grid.append(tile)
  }
  function selection(){
    document.querySelector('.selection').hidden=!selecting
    $('select').lastChild.textContent=selecting?'Batal':'Pilih'
    $('count').textContent=selected.size+' dipilih'
    $('delete').disabled=!selected.size
    $('groups').classList.toggle('selecting',selecting)
    if(!selecting)document.querySelectorAll('.chosen').forEach(el=>el.classList.remove('chosen'))
  }
  $('select').onclick=()=>{selecting=!selecting;selected.clear();selection()}
  function empty(title,message,label,action){
    $('empty').hidden=false
    $('empty').querySelector('h2').textContent=title
    $('empty').querySelector('p').textContent=message
    $('action').textContent=label
    $('action').onclick=action
  }
  async function load(reset=true){
    if(reset){
      revision++
      items=[]
      total=0
      selecting=false
      selected.clear()
      selection()
      $('groups').replaceChildren()
      $('groups').className='skeleton'
      $('empty').hidden=true
    }else if($('gallery').hidden || loading || items.length>=total)return
    const rev=revision
    loading=true
    try{
      const query=new URLSearchParams({kind,q:$('search').value,oldest:$('sort').selectedIndex===1,offset:items.length})
      const result=await api('gallery?'+query)
      if(rev!==revision)return
      stats(result)
      total=result.total
      for(const item of result.items){render(item,items.length);items.push(item)}
      if(!total){
        if($('search').value)empty('Tidak ada hasil','Coba nama file lain.','Hapus pencarian',()=>{$('search').value='';load()})
        else empty('Galeri masih kosong','Simpan foto dan video pertama Anda di MyCloud.','Pilih file',()=>$('picker').click())
      }
    }catch(e){
      if(rev!==revision)return
      total=items.length
      empty('Galeri belum tersedia',e.message,'Coba lagi',()=>load())
    }finally{
      if(rev===revision){
        loading=false
        $('groups').className=''
        if(!$('gallery').hidden && items.length<total && $('more').getBoundingClientRect().top<innerHeight+200)load(false)
      }
    }
  }
  new IntersectionObserver(entries=>{if(entries[0].isIntersecting)load(false)},{rootMargin:'200px'}).observe($('more'))
  document.querySelectorAll('nav button').forEach(btn=>btn.onclick=()=>{
    document.querySelector('nav .active').classList.remove('active')
    btn.classList.add('active')
    const dashboard=btn.dataset.kind==='storage'
    $('gallery').hidden=$('search').parentElement.hidden=dashboard
    $('dashboard').hidden=!dashboard
    if(dashboard)status()
    else{kind=btn.dataset.kind;$('title').textContent=btn.textContent}
    scrollTo(0,0)
    load()
  })
  $('refresh').onclick=()=>{status();load()}
  $('sort').onchange=()=>load()
  $('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load(),250)}
  async function remove(ids){
    if(!confirm('Hapus permanen '+ids.length+' file dari MyCloud? File di perangkat Anda tetap tersimpan.'))return
    $('viewer').close()
    try{
      for(const id of ids)await api('media/'+id,'DELETE')
      toast('File dihapus dari MyCloud.')
    }catch(e){toast(e.message)}
    load()
  }
  $('delete').onclick=()=>remove([...selected])
  $('erase').onclick=()=>remove([items[current].id])
  const viewer=$('viewer'),stage=$('stage')
  viewer.onclose=()=>stage.replaceChildren()
  function show(index){
    if(!items[index])return
    current=index
    const item=items[index],video=item.kind==='video'
    const media=document.createElement(video?'video':'img')
    $('download').href=$('fallback').href=url(item,'download')
    $('filename').textContent=item.name
    $('info').textContent=bytes(item.size)+' · '+item.width+' × '+item.height+' · '+date(item.date)
    $('prev').disabled=!index
    $('next').disabled=index>=total-1
    $('zoom').hidden=video
    $('fallback').hidden=true
    stage.className=''
    if(video){media.controls=true;media.playsInline=true;media.poster=url(item,'thumb')}
    media.onerror=()=>{
      media.onerror=null
      $('fallback').hidden=false
      if(!video)media.src=url(item,'thumb')
    }
    if(['heic','heif'].includes(item.ext) && !CSS.supports('-webkit-touch-callout','none')){
      media.src=url(item,'thumb')
      $('fallback').hidden=false
    }else media.src=url(item,'view')
    stage.replaceChildren(media)
    if(!viewer.open)viewer.showModal()
    if(index+4>=items.length)load(false)
  }
  $('zoom').onclick=()=>stage.classList.toggle('zoom')
  $('prev').onclick=()=>show(current-1)
  $('next').onclick=async()=>{if(current+1>=items.length)await load(false);if(viewer.open)show(current+1)}
  viewer.onkeydown=e=>{
    if(e.target.tagName==='VIDEO')return
    if(e.key==='ArrowRight')$('next').click()
    if(e.key==='ArrowLeft')$('prev').click()
  }
  let start
  stage.ontouchstart=e=>start=e.touches.length===1?e.touches[0]:null
  stage.ontouchend=e=>{
    if(!start || stage.className)return
    const dx=e.changedTouches[0].clientX-start.clientX
    if(Math.abs(dx)>65 && Math.abs(e.changedTouches[0].clientY-start.clientY)<55)$(dx<0?'next':'prev').click()
  }
  const jobs=[]
  let running=0
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  function update(){
    let size=0,sent=0,done=0
    for(const j of jobs){
      size+=j.size
      sent+=j.sent
      if(j.done)done++
    }
    const pct=Math.floor(sent*100/(size||1))
    $('summary').textContent=done+' dari '+jobs.length+' selesai · '+pct+'% terkirim ke server'
    $('queue').querySelector('progress').value=pct
    $('queueBtn').hidden=!jobs.length
  }
  function chunk(j,offset){
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest()
      xhr.open('PUT','/api/uploads/'+j.id+'?offset='+offset)
      xhr.setRequestHeader('X-MyCloud','1')
      xhr.timeout=180000
      xhr.upload.onprogress=e=>{
        j.sent=offset+e.loaded
        j.bar.value=j.sent
        j.label.textContent='Mengirim '+Math.floor(j.sent*100/j.size)+'%'
        update()
      }
      xhr.onerror=xhr.ontimeout=()=>reject(new Error('Koneksi terputus.'))
      xhr.onload=()=>{
        if(xhr.status===401)location.replace('/')
        if(xhr.status===200)resolve(JSON.parse(xhr.responseText))
        else reject(new Error('Pengiriman gagal.'))
      }
      xhr.send(j.file.slice(offset,offset+4194304))
    })
  }
  async function send(j){
    j.retry.hidden=true
    j.label.textContent='Menyiapkan…'
    try{
      let r
      if(j.id){
        try{r=await api('uploads/'+j.id)}
        catch(e){if(e.status!==404)throw e;j.id=null}
      }
      if(!j.id){
        j.id=(await api('uploads','POST',{name:j.file.name,size:j.size,modified:j.file.lastModified})).id
        r={offset:0}
      }
      const path='uploads/'+j.id
      while(r.offset<j.size)r=await chunk(j,r.offset)
      j.bar.value=j.sent=j.size
      update()
      j.label.textContent='Menyimpan dan memverifikasi…'
      r=await api(path+'/finish','POST')
      while(r.state==='processing'){await wait(1200);r=await api(path)}
      if(r.state==='failed')throw new Error(r.message)
      j.label.textContent=r.state==='duplicate'?'Sudah dicadangkan':'Terverifikasi'
      j.done=true
      j.file=null
    }catch(e){
      j.label.textContent=e.message
      j.retry.hidden=false
    }finally{
      running--
      update()
      pump()
      if(!running){
        if(!viewer.open)load()
        else viewer.addEventListener('close',()=>load(),{once:true})
        const failed=jobs.filter(item=>!item.done).length
        toast(failed?failed+' file gagal. Buka antrean untuk mencoba lagi.':'Semua file sudah dicadangkan.')
      }
    }
  }
  function pump(){
    for(const j of jobs){
      if(running>=2)break
      if(j.pending){j.pending=false;running++;send(j)}
    }
  }
  function enqueue(files){
    if(!files.length)return
    for(const file of files){
      const el=document.createElement('div'),name=document.createElement('b')
      name.textContent=file.name
      const j={el,file,size:file.size,sent:0,pending:true,bar:document.createElement('progress'),
        label:document.createElement('small'),retry:document.createElement('button')}
      j.bar.max=file.size||1
      j.bar.value=0
      j.label.textContent='Menunggu'
      j.retry.textContent='Coba lagi'
      j.retry.hidden=true
      j.retry.onclick=()=>{j.retry.hidden=true;j.pending=true;pump()}
      el.append(name,j.bar,j.label,j.retry)
      $('jobs').append(el)
      jobs.push(j)
    }
    $('queue').showModal()
    update()
    pump()
  }
  $('clear').onclick=()=>{
    for(let i=jobs.length-1;i>=0;i--)if(jobs[i].done)jobs.splice(i,1)[0].el.remove()
    if(!jobs.length)$('queue').close()
    update()
  }
  $('queueBtn').onclick=()=>$('queue').showModal()
  $('upload').onclick=()=>$('picker').click()
  $('picker').onchange=e=>{enqueue(e.target.files);e.target.value=''}
  document.ondragover=e=>{e.preventDefault();$('drop').hidden=false}
  document.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true}
  document.ondrop=e=>{e.preventDefault();$('drop').hidden=true;if(!viewer.open)enqueue(e.dataTransfer.files)}
  load()
}
