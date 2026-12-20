'use strict'
const onNetlify=document.documentElement.dataset.netlifyApp==='true'
const $ = id => document.getElementById(id)
const paths = {
  sync:'M7 18H6a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1 0 9h-1 M12 21V10m-4 4 4-4 4 4',
  copy:'M8 8h12v13H8z M4 16V3h12',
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
  if(res.status===401 && url!=='login' && url!=='session') location.replace('/')
  if(res.status===429)throw Object.assign(new Error('Terlalu banyak percobaan. Coba lagi sebentar.'),
    {retryAfter:Number(res.headers.get('Retry-After'))||60})
  const result=await res.json().catch(()=>{throw new Error('API mengembalikan HTTP '+res.status+'. Periksa konfigurasi deployment.')})
  if(!res.ok) throw Object.assign(new Error(typeof result.detail==='string'?result.detail:'Periksa format dan ukuran file.'),{status:res.status})
  return result
}
if($('login')){
  if(onNetlify)api('session').then(r=>{if(r.signedIn)location.replace('/gallery/')}).catch(()=>{})
  const submit=$('login').querySelector('button'), message=document.querySelector('output')
  function countdown(seconds){
    const until=Date.now()+seconds*1000
    const tick=()=>{
      const left=Math.ceil((until-Date.now())/1000)
      if(left<=0){
        message.textContent='Silakan coba masuk kembali.'
        submit.disabled=false
        return
      }
      const minutes=Math.floor(left/60)
      message.textContent='Coba lagi dalam '+(minutes?minutes+' menit ':'')+left%60+' detik.'
      setTimeout(tick,1000)
    }
    tick()
  }
  $('login').onsubmit=async e=>{
    e.preventDefault()
    if(submit.disabled)return
    submit.disabled=true
    message.textContent=''
    try{await api('login','POST',Object.fromEntries(new FormData(e.target)));location.replace(onNetlify?'/gallery/':'/')}
    catch(err){
      if(err.retryAfter)countdown(err.retryAfter)
      else{submit.disabled=false;message.textContent=err.message}
    }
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
  let events=[]
  function renderLog(){
    const filter=$('loginFilter').value
    const visible=events.filter(e=>filter==='all'||(filter==='success')===(e.result==='success'))
    const labels={success:'Berhasil',failed:'Gagal',locked:'Jeda dimulai',blocked:'Diblokir'}
    $('loginLog').replaceChildren()
    $('logStatus').textContent=visible.length?'':'Belum ada aktivitas yang sesuai.'
    for(const event of visible){
      const row=document.createElement('li'),state=document.createElement('strong')
      const time=document.createElement('time'),device=document.createElement('small')
      state.textContent=labels[event.result]+(event.result==='locked'?' · '+Math.ceil(event.wait/60)+' menit':'')
      state.className=event.result==='success'?'ok':'danger'
      time.textContent=new Date(event.at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'medium'})
      device.textContent=event.device+' · '+(event.ip==='unknown'?'IP tidak tersedia':event.ip)
      row.append(state,time,device)
      $('loginLog').append(row)
    }
  }
  $('loginFilter').onchange=renderLog
  $('refreshLog').onclick=async()=>{
    $('refreshLog').disabled=$('loginFilter').disabled=true
    $('logStatus').textContent='Memuat riwayat login…'
    $('loginLog').replaceChildren()
    try{events=(await api('login-history')).events;renderLog()}
    catch(error){events=[];$('logStatus').textContent=error.message}
    finally{$('refreshLog').disabled=$('loginFilter').disabled=false}
  }
  $('security').ontoggle=()=>{if($('security').open)$('refreshLog').click()}
  function stats(r){
    const percent=r.used/r.limit*100
    $('usage').textContent=$('capacity').textContent=bytes(r.used)+' dari '+bytes(r.limit)
    document.querySelectorAll('#dashboard progress,aside progress').forEach(p=>p.value=percent)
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
  if(onNetlify){
    $('backupNav').hidden=false
    const endpoint=location.origin+'/api/backup'
    $('backupUrl').textContent=endpoint
    const when=value=>new Date(value).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'})
    let active=false,busy=false,loaded=false
    function report(value,error=false){
      $('backupResult').classList.toggle('error',error)
      $('backupResult').textContent=value
    }
    const hostMatches=$('backup').dataset.origin===location.origin
    const downloadable=hostMatches && $('backup').dataset.signed==='true'
    $('installShortcut').hidden=!downloadable
    $('instantBackup').hidden=downloadable
    $('instantBackup').onclick=()=>$('picker').click()
    if(!downloadable)$('installHint').textContent=hostMatches
      ?'File instalasi belum tersedia. Pemilik situs perlu menjalankan Siapkan Pintasan.command di Mac lalu menyertakan hasilnya saat deploy. Jika sudah terpasang, lanjut ke langkah 2.'
      :'Buka '+$('backup').dataset.origin+' di Safari untuk menghubungkan iPhone.'
    let pairing,expiryTimer,paired=false,created
    function clearPair(){
      clearTimeout(expiryTimer)
      pairing=null
      $('openPair').removeAttribute('href')
      $('openPair').hidden=true
      $('pairHint').hidden=true
    }
    function followPair(){
      if(!pairing||Date.now()>=pairing.expires){
        clearPair()
        report('Kode kedaluwarsa. Tekan Hubungkan iPhone lagi.',true)
        return
      }
      // The code is short-lived and sent only to the local Shortcuts URL scheme.
      const link='shortcuts://run-shortcut?name=Backup%20MyCloud&input=text&text='+encodeURIComponent(pairing.code)
      $('openPair').href=link
      $('openPair').hidden=false
      $('pairHint').hidden=false
      $('pairHint').textContent='Jika Pintasan tidak terbuka, tekan tautan di atas. Kembali ke sini setelah menyetujui akses.'
      location.href=link
    }
    $('connectPhone').onclick=()=>{
      if(active && !confirm('Menghubungkan iPhone ini akan mengganti akses unggah sebelumnya setelah berhasil. Lanjutkan?'))return
      perform(async()=>{
        clearPair()
        pairing=await api('backup/pair','POST')
        expiryTimer=setTimeout(()=>{clearPair();report('Kode telah kedaluwarsa. Silakan hubungkan ulang.')},300000)
        report('')
        followPair()
      })
    }
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden && !$('backup').hidden && !busy)$('backupRefresh').click()
    })
    function controls(){
      $('scanReset').disabled=busy||!loaded
      $('connectPhone').disabled=busy||!loaded||!hostMatches
      for(const name of ['copyToken','testBackup','revokeToken'])$(name).disabled=busy||!active
      $('createToken').disabled=busy||!loaded
      $('backupRefresh').disabled=busy
    }
    async function perform(fn){
      if(busy)return
      busy=true
      controls()
      report('Memproses…')
      try{await fn()}
      catch(e){
        if(!loaded){
          $('deviceStatus').textContent='Tidak tersedia'
          $('tokenHint').textContent='Perbarui status untuk mencoba lagi'
          $('phoneLog').hidden=$('scanStatus').hidden=true
          $('backupLast').textContent='Status belum tersedia'
          $('backupTime').textContent=''
        }
        report(e.message,true)
      }
      finally{busy=false;controls()}
    }
    function renderActivity(info){
      const el=$('phoneLog')
      el.hidden=!info.paired
      if(el.hidden)return
      const event=info.activity||{}
      const steps={
        authorized:'Izin unggah iPhone diterima. Jika tes berhenti di 3/4, periksa akses Foto dan ketersediaan foto di iCloud.',
        ready:'Antrean dibuat. Server belum menerima pemeriksaan foto pertama sesi ini. Jika Pintasan sudah selesai, pasang versi terbaru dan pilih Ganti.',
        upload:'Pemeriksaan duplikat selesai. Menunggu data foto dari iPhone.',
        partial:'Bagian '+event.part+' dari '+event.count+' diterima. Foto belum terverifikasi.',
        done:'Foto terakhir tersimpan dan terverifikasi.',
        duplicate:'Foto sudah ada di bucket. Pengiriman ulang dilewati.',
        skipped:'Foto melebihi 18 MiB. Unggah lewat galeri web.',
        caughtup:'Semua foto yang dapat dibaca sudah diperiksa.'
      }
      const labels={request:'Membaca permintaan',begin:'Memeriksa akses',plan:'Membuat antrean',
        check:'Memeriksa duplikat',oversize:'Mencatat foto besar',receive:'Menerima foto',
        store:'Menyimpan foto',progress:'Menyimpan progres',confirm:'Memverifikasi foto',finish:'Memeriksa hasil sesi'}
      el.classList.toggle('error',!!event.status)
      $('phoneStep').textContent=event.status?(labels[event.stage]||'Backup')+' · HTTP '+event.status:'Aktivitas Pintasan'
      $('phoneMessage').textContent=event.detail||steps[event.stage]||
        'Belum ada tahap backup yang tercatat. Pasang versi terbaru dan tekan Tes Pintasan untuk memeriksa file akses, koneksi, dan izin Foto.'
      $('phoneTime').textContent=event.at?when(event.at):''
    }
    async function refresh(){
      loaded=false
      active=false
      $('deviceStatus').textContent='Memeriksa…'
      const info=await api('backup/status')
      loaded=true
      active=info.active
      paired=!!info.paired
      const connected=paired && pairing && info.created!==created
      if(connected)clearPair()
      created=info.created
      $('deviceStatus').textContent=paired?'Terhubung':active?'Akses manual':'Belum aktif'
      $('deviceStatus').classList.toggle('ready',paired)
      $('testShortcut').hidden=$('runShortcut').hidden=!paired||!hostMatches
      renderActivity(info)
      $('connectPhone').textContent=paired?'Hubungkan ulang':'Hubungkan iPhone'
      $('connectPhone').classList.toggle('primary',!paired)
      $('runShortcut').classList.toggle('primary',paired)
      $('installStep').hidden=paired && !downloadable
      $('tokenHint').textContent=active?'Dibuat '+when(info.created):'Buat token sebelum menyalin'
      $('createToken').textContent=active?'Ganti token':'Buat token'
      const scan=info.progress
      $('scanStatus').hidden=!scan
      if(scan){
        const {processed,total,duplicates,skipped,lastSkipped}=scan
        $('scanLabel').textContent=scan.more?processed+' foto diperiksa · masih ada foto berikutnya':processed+' dari '+total+' foto diperiksa'
        $('scanProgress').hidden=!!scan.more
        $('scanProgress').max=total||1
        $('scanProgress').value=processed
        const next=processed<total?'Berikutnya foto ke-'+(processed+1)+'.':'Antrean selesai.'
        const counts=(processed-duplicates-skipped)+' baru · '+duplicates+' sudah ada · '+skipped+' dilewati.'
        $('scanDetail').textContent=next+' '+counts+(lastSkipped?' Terakhir di atas 18 MiB: '+lastSkipped:'')
        $('runShortcut').textContent=processed<total?'Lanjutkan backup':'Periksa foto baru'
      }else $('runShortcut').textContent='Jalankan backup'
      $('backupLast').textContent=info.last?.name||'Belum ada backup'
      $('backupTime').textContent=info.last?when(info.last.at)+' · '+bytes(info.last.size)+' · '+
        (info.last.state==='duplicate'?'Sudah tersimpan':'Terverifikasi'):'Jalankan Pintasan untuk mengirim file pertama.'
      report(connected?'Kode diterima. Jalankan backup sekali untuk memeriksa akses Foto.':'')
    }
    $('backupRefresh').onclick=()=>perform(refresh)
    $('scanReset').onclick=()=>{
      if(!confirm('Mulai pemeriksaan dari foto terlama pada sesi berikutnya? Cadangan yang ada tetap tersimpan.'))return
      perform(async()=>{
        await api('backup/reset','POST')
        await refresh()
        report('Posisi diatur ulang. Jalankan Pintasan untuk memulai dari foto terlama.')
      })
    }
    $('createToken').onclick=()=>{
      if(active && !confirm('Token lama akan berhenti berfungsi. Ganti token sekarang?'))return
      perform(async()=>{
        clearPair()
        await api('backup/token','POST')
        await refresh()
        report('Token siap. Salin dan tempel ke header Authorization di Pintasan.')
      })
    }
    $('revokeToken').onclick=()=>{
      if(!confirm('Hentikan akses Pintasan? Foto yang sudah tersimpan tetap aman.'))return
      perform(async()=>{
        clearPair()
        await api('backup/token','DELETE')
        await refresh()
        report('Akses Pintasan sudah dicabut.')
      })
    }
    $('copyUrl').onclick=async()=>{
      try{await navigator.clipboard.writeText(endpoint);report('URL disalin.')}
      catch{report('Tekan lama URL di atas untuk menyalin.',true)}
    }
    async function authorization(){
      return 'Bearer '+(await api('backup/copy','POST')).token
    }
    $('copyToken').onclick=()=>perform(async()=>{
      // Safari requires clipboard.write during the original tap, before awaiting fetch.
      if(!window.ClipboardItem || !navigator.clipboard?.write)
        throw new Error('Buka halaman HTTPS di Safari terbaru untuk menyalin token.')
      const text=authorization().then(value=>new Blob([value],{type:'text/plain'}))
      await navigator.clipboard.write([new ClipboardItem({'text/plain':text})])
      report('Token beserta awalan Bearer disalin. Tempel di kolom Authorization.')
    })
    $('testBackup').onclick=()=>perform(async()=>{
      const res=await fetch(endpoint+'/test',{method:'POST',credentials:'omit',
        headers:{Authorization:await authorization()}})
      const result=await res.json()
      if(!res.ok||!result.ok)throw new Error(result.detail||'Tes koneksi gagal.')
      report('Token valid. Tes tulis, baca, daftar, dan hapus file uji di bucket berhasil.')
    })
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
    if(item.preview===false){
      tile.append(icon(item.kind==='video'?'video':'photo'))
      tile.classList.add('noPreview')
      tile.setAttribute('aria-label',item.name)
    }else{
      img.src=url(item,'thumb')
      tile.append(img)
    }
    if(item.kind==='video' && item.preview!==false)tile.append(icon('play'))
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
  async function load(reset=true,fresh=false){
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
      if(onNetlify && fresh)query.set('fresh','1')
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
    const fromBackup=!$('backup').hidden
    const dashboard=btn.dataset.kind==='storage'
    const backup=btn.dataset.kind==='backup'
    $('gallery').hidden=$('search').parentElement.hidden=dashboard||backup
    $('dashboard').hidden=!dashboard
    $('backup').hidden=!backup
    $('upload').hidden=backup
    if(backup){
      scrollTo(0,0)
      $('backupRefresh').click()
      return
    }
    if(dashboard)status()
    else{kind=btn.dataset.kind;$('title').textContent=btn.textContent}
    scrollTo(0,0)
    load(true,fromBackup)
  })
  $('refresh').onclick=()=>{status();load(true,true)}
  $('sort').onchange=()=>load()
  $('search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load(),250)}
  async function remove(ids){
    if(!confirm('Hapus permanen '+ids.length+' file dari MyCloud? File di perangkat Anda tetap tersimpan.'))return
    $('viewer').close()
    try{
      for(const id of ids)await api('media/'+id,'DELETE')
      toast('File dihapus dari MyCloud.')
    }catch(e){toast(e.message)}
    load(true,true)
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
    $('info').textContent=bytes(item.size)+(item.width?' · '+item.width+' × '+item.height:'')+' · '+date(item.date)
    $('prev').disabled=!index
    $('next').disabled=index>=total-1
    $('zoom').hidden=video
    $('fallback').hidden=true
    stage.className=''
    if(video){media.controls=true;media.playsInline=true;if(item.preview!==false)media.poster=url(item,'thumb')}
    media.onerror=()=>{
      media.onerror=null
      $('fallback').hidden=false
      if(!video && item.preview!==false)media.src=url(item,'thumb')
    }
    if(item.preview!==false && ['heic','heif'].includes(item.ext) && !CSS.supports('-webkit-touch-callout','none')){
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
  async function chunk(j,offset){
    const tools=onNetlify?await import('/static/prepare.js'):null
    const part=j.file.slice(offset,offset+(tools?.CHUNK||4194304))
    const checksum=tools?await tools.digest(part):null
    return new Promise((resolve,reject)=>{
      const xhr=new XMLHttpRequest()
      xhr.open('PUT','/api/uploads/'+j.id+'?offset='+offset)
      xhr.setRequestHeader('X-MyCloud','1')
      if(checksum){
        xhr.setRequestHeader('Content-Type','application/octet-stream')
        xhr.setRequestHeader('X-Chunk-SHA256',checksum)
      }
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
        if(xhr.status===200){
          try{resolve(JSON.parse(xhr.responseText))}catch{reject(new Error('Respons API tidak valid.'))}
        }
        else {
          let message='Pengiriman gagal (HTTP '+xhr.status+').'
          try{message=JSON.parse(xhr.responseText).detail||message}catch{}
          reject(new Error(message))
        }
      }
      xhr.send(part)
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
        const input=onNetlify?await (await import('/static/prepare.js')).prepare(j.file,j.label):
          {name:j.file.name,size:j.size,modified:j.file.lastModified}
        r=await api('uploads','POST',input)
        j.id=r.id
        r.offset??=0
      }
      const path='uploads/'+j.id
      while(r.offset<j.size)r=await chunk(j,r.offset)
      j.bar.value=j.sent=j.size
      update()
      j.label.textContent='Menyimpan dan memverifikasi…'
      if(!['done','duplicate'].includes(r.state))r=await api(path+'/finish','POST')
      while(r.state==='processing'){
        if(onNetlify){
          j.label.textContent='Memverifikasi '+Math.floor(100*r.verified/j.size)+'%'
          r=await api(path+'/finish','POST')
        }else{await wait(1200);r=await api(path)}
      }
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
        if(!$('backup').hidden)$('backupRefresh').click()
        else if(!viewer.open)load(true,true)
        else viewer.addEventListener('close',()=>load(true,true),{once:true})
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
