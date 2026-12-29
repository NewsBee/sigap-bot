'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {SITE,allowed}=require('./browser.cjs')
const {compact}=require('./rules.cjs')
const pdf=require('pdfjs-dist/legacy/build/pdf.mjs')
const {scanList,csvCell}=require('./list-spk.cjs')
const prefix=SITE+'/instalatir/preview_dokumen/'
const verified=status=>['SUDAHVERIF','SUDAHVERIFIKASI'].includes(compact(status))

function pdfUrl(src,base){
  const url=new URL(src,base)
  if(!url.href.startsWith(prefix)||!url.pathname.toLowerCase().endsWith('.pdf'))
    throw Error('Alamat preview PDF di luar folder dokumen SIGAP.')
  return url.href
}

async function downloadPdf(request,folder,item,index){
  const url=pdfUrl(item.url)
  // context.request shares the user's SIGAP session. Reject redirects to login.
  const response=await request.get(url,{maxRedirects:0,timeout:60000,
    headers:{Referer:SITE+'/instalatir/daftar_spk'}})
  try{
    if(response.status()!==200)throw Error('Unduhan gagal (HTTP '+response.status()+'). Periksa sesi SIGAP.')
    const bytes=await response.body()
    if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||!bytes.subarray(-2048).includes('%%EOF'))
      throw Error('Respons bukan PDF lengkap. Periksa sesi atau dokumen SIGAP.')
    const task=pdf.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:pdf.VerbosityLevel.ERRORS})
    try{
      const doc=await task.promise
      await doc.getPage(1)
    }catch{
      throw Error('PDF tidak dapat dibuka. Periksa dokumen di SIGAP.')
    }finally{await task.destroy()}
    const label=(item.spk+' - '+item.lokasi).replace(/[<>:"/\\|?*\x00-\x1f]+/g,'-')
      .replace(/\s+/g,' ').slice(0,120).trim().replace(/[. ]+$/,'')
    const file=String(index).padStart(3,'0')+' - '+label+'.pdf'
    fs.writeFileSync(path.join(folder,'pdf',file),bytes,{flag:'wx'})
    return 'pdf/'+file
  }finally{await response.dispose()}
}

// A reused modal can still contain the previous SPK while AJAX is pending.
// Read the identity and URL together, only from the visible Detail DED.
async function readDetail(p,spk,timeout){
  const handle=await p.waitForFunction(expected=>{
    const dialogs=[...document.querySelectorAll('.modal-dialog')].filter(d=>
      d.getClientRects().length&&getComputedStyle(d).visibility!=='hidden'&&
      /Detail\s+DED/i.test(d.querySelector('.modal-header')?.textContent||''))
    if(dialogs.length!==1)return false
    const body=dialogs[0].querySelector('.modal-body')
    if(!body)return false
    const fields={}
    for(const row of body.querySelectorAll('tr')){
      const cells=Array.from(row.cells,c=>c.textContent.trim())
      if(cells.length===3&&cells[1]===':')fields[cells[0].toUpperCase().replace(/[.\s]/g,'')]=cells[2]
    }
    if(fields.NOSPK?.toUpperCase().replace(/[‐‑–—]/g,'-').replace(/\s+/g,'')!==expected)return false
    const frames=body.querySelectorAll('iframe#pdf-preview')
    const src=frames.length===1&&frames[0].getAttribute('src')?.trim()
    if(!src||src==='about:blank')return false
    return {ded:fields.NODED||'',src,base:document.baseURI}
  },compact(spk),{timeout})
  const {ded,src,base}=await handle.jsonValue()
  await handle.dispose()
  return {ded,url:pdfUrl(src,base)}
}

async function openDetail(p,row,entry,timeout){
  const cell=row.locator(':scope > td').last()
  const toggle=cell.locator('button[data-bs-toggle="dropdown"]:visible,button.dropdown-toggle:visible,a[data-bs-toggle="dropdown"]:visible')
  const link=cell.locator('.dropdown-menu .ajax-detail-ded[data-id] a.dropdown-item').filter({hasText:/^\s*Detail\s+DED\s*$/i})
  if(await toggle.count()!==1||await link.count()!==1)throw Error('Menu Detail DED tidak ditemukan atau ganda.')
  if(await toggle.evaluate(el=>el.type==='submit'))throw Error('Tombol menu tidak sesuai.')
  await toggle.scrollIntoViewIfNeeded({timeout})
  await toggle.click({timeout})
  try{
    await link.waitFor({timeout})
    const current=await link.evaluate(el=>{
      const cells=el.closest('tr').cells
      return {id:cells[0].textContent.trim(),spk:cells[2].textContent,status:cells[7].textContent,
        detailId:el.closest('.ajax-detail-ded').dataset.id}
    })
    if(!entry.id||!entry.spk||current.id!==entry.id||current.detailId!==entry.id||
      compact(current.spk)!==compact(entry.spk)||!verified(current.status))
      throw Error('ID, nomor SPK, atau status Detail DED tidak cocok.')
    await link.click({timeout})
    return await readDetail(p,entry.spk,timeout)
  }finally{
    if(!p.isClosed()){
      const dialog=p.locator('.modal-dialog:visible').filter({has:p.locator('.modal-header').filter({hasText:/Detail\s+DED/i})})
      if(await dialog.count()===1){
        await dialog.locator('.modal-footer [data-bs-dismiss="modal"]').click({timeout})
        await dialog.waitFor({state:'hidden',timeout})
        await p.locator('.modal-backdrop:visible').first().waitFor({state:'hidden',timeout})
      }
      if(await link.isVisible())await toggle.click({timeout})
    }
  }
}

async function collect(p,save,{timeout=10000}={}){
  // Fetch each unique PDF once via the session, not again through the iframe.
  const pattern=prefix+'**'
  const block=route=>route.abort()
  await p.route(pattern,block)
  let listed=0,errors=0
  try{
    const total=await scanList(p,async(cells,index)=>{
      const [id,tanggal,spk,pekerjaan,lokasi,,verifikasi,status]=cells
      if(!verified(status))return
      allowed(p,false)
      const entry={id,tanggal,spk,pekerjaan,lokasi,verifikasi,status}
      const row=p.locator('#myTable > tbody > tr:not(.child)').nth(index)
      try{
        Object.assign(entry,await openDetail(p,row,entry,timeout))
      }catch(e){
        if(p.isClosed())throw Error('Browser ditutup. Daftar belum lengkap.')
        entry.error=e.name==='TimeoutError'?'Detail DED, nomor SPK yang sesuai, atau PDF belum tersedia.':e.message.split('\n')[0]
      }
      save(entry)
      if(entry.error)errors++
      else listed++
      console.log('  '+spk+' • '+(entry.error||'Tautan tercatat'))
      if(await p.locator('.modal-dialog:visible').count())throw Error('Jendela detail masih terbuka. Daftar belum lengkap.')
    })
    return {total,listed,errors}
  }finally{if(!p.isClosed())await p.unroute(pattern,block)}
}

// The bot's own CSV contains one quoted record per line, including empty cells.
function savedList(file){
  const [header,...lines]=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)
  if(header!==columns&&header!==columns+';File PDF')throw Error('Gunakan daftar.csv hasil bot.')
  return lines.filter(Boolean).map((line,i)=>{
    const cells=Array.from(line.matchAll(/"((?:""|[^"])*)"(?:;|$)/g),m=>m[1].replaceAll('""','"'))
    if(cells.length!==header.split(';').length||cells.map(csvCell).join(';')!==line)
      throw Error('Format daftar.csv tidak valid di baris '+(i+2))
    const [id,tanggal,spk,ded,pekerjaan,lokasi,verifikasi,status,url,error]=cells
    if(!verified(status)||!spk)throw Error('Periksa SPK dan status di baris '+(i+2))
    return {id,tanggal,spk,ded,pekerjaan,lokasi,verifikasi,status,url:url&&pdfUrl(url),error:url?'':error||'Tidak ada tautan'}
  })
}

const columns='ID;Tanggal SPK;Nomor SPK;Nomor DED;Pekerjaan;Lokasi;Tanggal Verif;Status;URL PDF;Kendala'
async function exportList(p,root='daftar-pdf',options={}){
  const existing=options.csv&&savedList(options.csv)
  fs.mkdirSync(root,{recursive:true})
  const folder=fs.mkdtempSync(path.resolve(root,new Date().toISOString().replace(/[:.]/g,'-')+'-'))
  const csv=path.join(folder,'daftar.csv'),txt=path.join(folder,'tautan.txt')
  console.log('Folder hasil • '+folder)
  fs.mkdirSync(path.join(folder,'pdf'))
  const header='\uFEFF'+columns+';File PDF\r\n'
  fs.writeFileSync(csv,header)
  fs.writeFileSync(txt,'')
  const urls=new Map()
  const items=[]
  const line=({id,tanggal,spk,ded,pekerjaan,lokasi,verifikasi,status,url,error})=>{
    const result=urls.get(url)
    return [id,tanggal,spk,ded,pekerjaan,lokasi,verifikasi,status,url,error||result?.error,result?.file].map(csvCell).join(';')+'\r\n'
  }
  const save=item=>{
    items.push(item)
    if(item.url&&!urls.has(item.url)){
      fs.appendFileSync(txt,item.url+'\r\n')
      urls.set(item.url,{item})
    }
    fs.appendFileSync(csv,line(item))
  }
  let summary
  if(existing){
    existing.forEach(save)
    const listed=items.filter(item=>item.url).length
    summary={total:items.length,listed,errors:items.length-listed}
  }else summary=await collect(p,save,options)
  let downloaded=0,index=0
  for(const result of urls.values()){
    index++
    try{
      result.file=await downloadPdf(options.request||p.context().request,folder,result.item,index)
      downloaded++
    }catch(e){
      result.error=e.message.split('\n')[0]
    }
    console.log('['+index+'/'+urls.size+'] '+result.item.spk+' • '+(result.error||'PDF tersimpan'))
  }
  fs.writeFileSync(csv+'.tmp',header+items.map(line).join(''))
  fs.renameSync(csv+'.tmp',csv)
  const failed=urls.size-downloaded
  const report=summary.total+' SPK diperiksa • '+summary.listed+' SPK dengan tautan • '+summary.errors+' kendala detail • '+urls.size+' tautan unik • '+downloaded+' PDF tersimpan • '+failed+' unduhan gagal'
  fs.writeFileSync(path.join(folder,'selesai.txt'),report+'\r\n')
  console.log(report)
  return {...summary,folder,downloaded,failed}
}
module.exports={exportList}
