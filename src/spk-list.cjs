'use strict'
const {compact,match}=require('./rules.cjs')
const SPK_SEARCH='input.search-input-text[data-column="2"]'

async function ready(p){
  await p.locator('#myTable').waitFor({timeout:20000})
  await p.locator(SPK_SEARCH).waitFor({timeout:20000})
  await p.waitForFunction(()=>window.jQuery?.fn?.dataTable?.isDataTable('#myTable'),null,{timeout:20000})
}

// Use the site's DataTables instance: the supplied page searches on the server,
// has no global Search box, and may still be drawing an earlier Ajax response.
async function draw(p,query,page=null){
  const result=await p.evaluate(({query,page,selector})=>new Promise((resolve,reject)=>{
    const table=window.jQuery('#myTable'),api=table.DataTable()
    const ns='.dt.sigapBotLookup'
    let requested,timer
    const stop=(error,value)=>{
      clearTimeout(timer)
      table.off(ns)
      if(error)reject(new Error(error));else resolve(value)
    }
    table.on('preXhr'+ns,(_event,_settings,data)=>{
      if(data.columns?.[2]?.search?.value===query)requested=Number(data.draw)
    })
    table.on('xhr'+ns,(_event,_settings,json,xhr)=>{
      if(!json){
        // DataTables also reports a successful HTML login response as an Ajax error.
        const status=xhr?.status||0
        const login=[401,403,419].includes(status)||/type\s*=\s*["']?password\b/i.test(xhr?.responseText||'')
        const retry=xhr?.getResponseHeader?.('Retry-After')
        const retryAfter=retry?(/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now()):0
        const reason=status?'HTTP '+status+(status===200?' • respons bukan data tabel':''):'tidak ada respons HTTP'
        stop(null,{failure:'Pencarian SPK gagal memuat data ('+reason+').'+
          (login?' Periksa akses akun dan login ulang di SIGAP.':''),
          retryable:!login&&(!status||status===200||status===408||status===429||status>=500),
          retryAfter:Number.isFinite(retryAfter)?retryAfter:0})
        return true
      }
      if(Number(json.draw)===requested&&json.error)stop('Server menolak pencarian SPK.')
    })
    table.on('error'+ns+' dt-error'+ns,()=>stop('Tabel daftar SPK gagal dimuat.'))
    table.on('draw'+ns,()=>{
      if(requested===undefined||Number(api.ajax.json()?.draw)!==requested)return
      if(api.column(2).search()!==query)return stop('Filter SPK berubah saat pencarian.')
      const info=api.page.info()
      if(info.page!==(page??0))return stop('Halaman hasil SPK berubah saat pencarian.')
      stop(null,{page:info.page,pages:info.pages,total:info.recordsDisplay,count:info.end-info.start})
    })
    timer=setTimeout(()=>stop(null,{failure:'Timeout pencarian SPK setelah 20 detik.',retryable:true}),20000)
    try{
      if(page===null){
        // Clear date/job/location filters, including saved DataTables state.
        for(const el of document.querySelectorAll('.search-input-text,.search-input-select,#tgl_awal,#tgl_akhir')){
          if(el._flatpickr)el._flatpickr.clear(false)
          el.value=el.matches(selector)?query:''
        }
        api.search('').columns().search('')
        api.column(2).search(query,false,false)
        api.page(0).draw()
      }else api.page(page).draw('page')
    }catch{stop('Struktur pencarian daftar SPK tidak dikenali.')}
  }),{query,page,selector:SPK_SEARCH})
  if(result.failure)throw Object.assign(Error(result.failure),{retryable:result.retryable,retryAfter:result.retryAfter})
  return result
}

async function rows(p,spk){
  return p.evaluate(spk=>{
    const norm=s=>String(s||'').toUpperCase().replace(/[‐‑–—]/g,'-').replace(/\s+/g,'')
    const table=document.getElementById('myTable')
    const headers=Array.from(table.tHead?.rows[0]?.cells||[]).map(c=>norm(c.textContent))
    if(headers[2]!=='NOMORSPK'||headers[3]!=='NAMAPEKERJAAN'||headers[4]!=='LOKASIPEKERJAAN'||headers[7]!=='STATUS')
      throw Error('Struktur kolom daftar SPK berubah.')
    document.querySelectorAll('[data-sigap-bot="target"]').forEach(e=>delete e.dataset.sigapBot)
    const data=Array.from(table.tBodies).flatMap(b=>Array.from(b.rows))
      .filter(r=>!r.classList.contains('child')&&r.cells.length===headers.length)
    // textContent also reads columns hidden by DataTables Responsive.
    const result=data.map(r=>Array.from(r.cells,c=>c.textContent.trim().replace(/\s+/g,' ')))
    const found=result.flatMap((r,i)=>spk&&norm(r[2])===norm(spk)?[i]:[])
    if(found.length===1)data[found[0]].dataset.sigapBot='target'
    return result
  },spk)
}

async function lookupSPK(p,doc){
  await ready(p)
  for(const query of [...new Set([doc.spk,doc.spk.split('/').slice(-2).join('/')])]){
    console.log('  Cari No. SPK: '+query)
    const info=await draw(p,query)
    if(!Number.isInteger(info.pages)||info.pages<0||info.pages>1000)throw Error('Jumlah halaman hasil SPK tidak valid.')
    const candidates=[]
    let targetPage=0
    for(let page=0;page<Math.max(info.pages,1);page++){
      if(page){
        const next=await draw(p,query,page)
        if(next.total!==info.total||next.pages!==info.pages)throw Error('Daftar SPK berubah saat pencarian. Coba ulang.')
      }
      const found=(await rows(p,doc.spk)).filter(r=>compact(r[2])===compact(doc.spk))
      if(found.length){targetPage=page;candidates.push(...found)}
      if(candidates.length>1)throw Error('Nomor SPK ganda di SIGAP.')
    }
    if(!candidates.length)continue
    const state=match(candidates,doc)
    if(targetPage!==Math.max(info.pages-1,0))await draw(p,query,targetPage)
    const current=(await rows(p,doc.spk)).filter(r=>compact(r[2])===compact(doc.spk))
    if(match(current,doc)!==state||current[0][0]!==candidates[0][0])throw Error('Identitas atau status SPK berubah saat pencarian.')
    return state
  }
  throw Error('SPK tidak ditemukan dengan nomor lengkap atau akhiran nomor.')
}
module.exports={SPK_SEARCH,ready,lookupSPK,draw,rows}
