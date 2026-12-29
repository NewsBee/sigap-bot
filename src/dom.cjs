'use strict'
// Executed inside the document. Mark only inputs/buttons that can be mapped unambiguously.
function inspect({mode,doc,config={}}) {
  const all=(sel,parent=document)=>Array.from(parent.querySelectorAll(sel))
  const visible=e=>Boolean(e?.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden'
  const text=e=>(e?.innerText||e?.textContent||'').trim().replace(/\s+/g,' ')
  const clean=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'')
  const one=(a,desc)=>{
    if(a.length!==1)throw Error(desc+' ditemukan '+a.length+' kali.')
    return a[0]
  }
  const mark=(el,name)=>{el.dataset.sigapBot=name;return name}
  const selector=(key,scope=document)=>config[key]?one(all(config[key],scope),key):null
  const fields='input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]):not([type=button]):not([type=password]),select,textarea'
  const inputs=(el=document)=>all(fields,el).filter(visible)
  const buttons=(el=document)=>all('button,a,[role=button],input[type=button]',el).filter(visible)
  const label=(re,key,optional=false)=>{
    if(config[key])return selector(key)
    const choices=all('label,span,div,p,b,strong,td,th').filter(e=>visible(e)&&e.children.length<5&&re.test(clean(text(e))))
    for(let el of choices){
      if(el.control&&visible(el.control))return el.control
      for(let i=0;i<4&&el;i++,el=el.parentElement){
        const a=inputs(el)
        if(a.length===1)return a[0]
        if(a.length>1)break
      }
    }
    const alt=inputs().filter(e=>[e.id,e.name,e.placeholder].some(v=>re.test(clean(v))))
    if(optional&&alt.length!==1)return null
    return one(alt,key)
  }
  const tables=all('table').filter(visible)
  const header=t=>Array.from(t.tHead?.rows[0]?.cells||t.rows[0]?.cells||[]).map(c=>clean(text(c)))
  const work=t=>header(t).some(x=>x.includes('uraian'))&&header(t).some(x=>x.includes('volume'))
  if(mode==='diagnosis'){
    const meta=e=>({tag:e.tagName,type:e.type,id:e.id,name:e.name,readonly:!!e.readOnly})
    return {fields:inputs().filter(e=>!e.closest('table')).map(meta),tables:tables.filter(work).map(t=>({id:t.id,headers:header(t),first:inputs(t.tBodies[0]||t).slice(0,9).map(meta)})),buttons:buttons().filter(b=>/tambah|input ded/i.test(text(b))).map(b=>({id:b.id,tag:b.tagName,type:b.type}))}
  }
  if(mode==='total'){
    const total=label(/^dibulatkan(rp)?$/,'total',true)
    return total?.value||null
  }
  if(mode==='list'){
    const found=tables.filter(t=>Array.from(t.tBodies).some(b=>Array.from(b.rows).some(r=>visible(r)&&Array.from(r.cells).some(c=>text(c).replace(/\s/g,'').toUpperCase()===doc.spk))))
    if(!found.length)return []
    const table=one(found,'Tabel hasil SPK')
    const rows=Array.from(table.tBodies).flatMap(b=>Array.from(b.rows)).filter(visible)
    const result=rows.map(r=>Array.from(r.cells).map(c=>text(c)))
    const pos=result.findIndex(cells=>cells.some(c=>c.replace(/\s/g,'').toUpperCase()===doc.spk))
    if(pos>=0){
      all('[data-sigap-bot="target"]').forEach(e=>delete e.dataset.sigapBot)
      mark(rows[pos],'target')
    }
    return result
  }
  all('[data-sigap-bot]').forEach(e=>delete e.dataset.sigapBot)
  // Only accept the exact job number shown in the detail form.
  const details=inputs().filter(e=>!e.closest('table')||!work(e.closest('table')))
  const normalize=s=>String(s).toUpperCase().replace(/\s+/g,'')
  const exact=details.some(e=>normalize(e.value)===doc.spk)||
    all('td,span,div,p,strong').some(e=>visible(e)&&!e.children.length&&normalize(text(e))===doc.spk)
  if(!exact||!(/permohonan/i.test(document.body.innerText)&&/penawaran teknis/i.test(document.body.innerText)))throw Error('Nomor SPK atau judul formulir DED tidak sesuai.')
  const no=label(/^(nomor|no)(surat)?permohonan(instalatir)?$/,'nomor')
  const date=label(/^(tanggal|tgl)(surat)?permohonan$/,'tanggal')
  const file=selector('file')||one(all('input[type=file]'),'Upload PDF')
  if(no===date||file.type!=='file')throw Error('Kolom permohonan ambigu.')
  mark(no,'nomor');mark(date,'tanggal');mark(file,'file')
  const controls=buttons()
  const before=(a,b)=>!!(a.compareDocumentPosition(b)&4)
  const workTables=tables.filter(work)
  const headings=all('div,label,span,p,b,strong,h1,h2,h3,h4,h5,h6,legend,small,th').filter(e=>visible(e)&&e.childElementCount<5&&text(e).length<140&&/^[A-Z]\s*[1-4]?\s*[.):-]?\s*(PEKERJAAN|PENGADAAN|PEMASANGAN|PEMBONGKARAN)/i.test(text(e)))
  if(mode==='sections'){
    const keys=headings.map(e=>text(e).toUpperCase().replace(/\s/g,'').match(/^([A-Z][1-4])/ )?.[1]).filter(Boolean)
    const adds=controls.filter(b=>/^tambah(bagian|kelompok|pekerjaan)(bcd[a-z]*)?$/.test(clean(text(b)||b.value))&&!(b.type==='submit'&&b.form))
    if(adds.length===1)mark(adds[0],'new-section')
    return {keys,canAdd:adds.length===1}
  }
  const groups={}
  const wanted=Object.keys(doc.groups).filter(k=>doc.groups[k].length)
  for(const [i,t] of workTables.entries()){
    const previous=workTables[i-1]
    const segment=e=>before(e,t)&&(!previous||before(previous,e))&&!previous?.contains(e)
    const title=headings.filter(e=>segment(e)||t.tHead?.contains(e)).at(-1)
    const key=Object.keys(config.tables||{}).find(k=>t.matches(config.tables[k]))||
      text(title).toUpperCase().replace(/\s/g,'').match(/^([A-Z][1-4]?)/)?.[1]
    if(!wanted.includes(key)){
      const occupied=Array.from(t.tBodies).some(body=>inputs(body).some(el=>!el.readOnly&&!el.disabled&&el.value.trim()&&!/^0+([.,]0+)?$/.test(el.value.trim())))
      if(occupied&&mode!=='verify')throw Error('Tabel di luar data PDF sudah memiliki isian.')
      continue
    }
    if(groups[key])throw Error('Dua tabel untuk bagian '+key)
    const headers=header(t)
    const indices={}
    for(const [k,re] of Object.entries({uraian:/uraian/,diameter:/diameter|ukuran/,spesifikasi:/spesifikasi|^spek/,satuan:/satuan/,volume:/volume/,harga:/^harga/})){
      if(key==='A'&&['diameter','spesifikasi'].includes(k))continue
      indices[k]=one(headers.flatMap((v,j)=>re.test(v)?[j]:[]),'Kolom '+key+' '+k)
    }
    const trs=Array.from(t.tBodies).flatMap(b=>Array.from(b.rows)).filter(tr=>visible(tr)&&tr.cells.length>=headers.length&&inputs(tr).length>=2)
    const n=doc.groups[key].length
    if(trs.length>n)throw Error('Baris berlebih di '+key+'. Gunakan formulir kosong.')
    if(trs.length<n){
      const a=config.add?.[key]?one(all(config.add[key]),key):one(controls.filter(e=>(segment(e)||t.tHead?.contains(e))&&/^tambah(baris|item|data)?$/.test(clean(text(e)||e.value))), 'Tombol Tambah '+key)
      if(!/tambah/i.test(text(a)||a.value)||/bagian|kelompok|simpan/i.test(text(a))||a.type==='submit'&&a.form)throw Error('Tombol Tambah ambigu di '+key)
      mark(a,'add-'+key)
    }
    const rows=trs.map((tr,j)=>Object.entries(indices).map(([k,index])=>{
      const el=one(inputs(tr.cells[index]),key+' '+k)
      const numeric=k==='harga'||k==='volume'
      if(mode!=='verify' && el.value.trim() && !(numeric&&/^0+([.,]0+)?$/.test(el.value.trim())))throw Error('Isian lama di '+key+' baris '+(j+1)+' '+k)
      return {id:mark(el,key+'-'+j+'-'+k),key:k,type:el.type,value:el.value}
    }))
    groups[key]=rows
  }
  for(const key of wanted)if(!groups[key])throw Error('Tabel '+key+' tidak terdeteksi. Periksa judul atau config.json.')
  if(mode!=='verify'&&(no.value.trim()||file.files.length))throw Error('Nomor permohonan atau berkas sudah terisi.')
  return {groups,nomor:no.value,tanggal:date.value,file:file.files[0]?.name}
}
module.exports=inspect
