'use strict'
const {words,money}=require('./rules.cjs')
const action='https://apps.tirtakhatulistiwa.com/sigap/instalatir/tambah_ded'

// Numeric text on this form: periods are stripped; a comma starts the fraction.
function decimal(n){
  if(n===null)return '0'
  if(!Number.isFinite(n)||n<0||/e/i.test(String(n)))throw Error('Angka di luar format SIGAP.')
  return String(n).replace('.',',')
}
function plan(doc){
  const titles=doc.titles||{}
  const letters=Object.keys(titles)
  if(!letters.length||letters.some((x,i)=>x!==String.fromCharCode(66+i)||!titles[x]))throw Error('Judul atau urutan bagian PDF belum lengkap.')
  if(!doc.groups.A.length)throw Error('Tabel persiapan kosong.')
  const rows={}
  // All four slots exist for every section in SIGAP, including unused ones.
  for(const letter of letters)for(let i=1;i<=4;i++)rows[letter.toLowerCase()+i]=[]
  for(const [g,items] of Object.entries(doc.groups)){
    if(g!=='A'&&(!/^[B-Z][1-4]$/.test(g)||!titles[g[0]]))throw Error('Tabel tanpa judul '+g)
    const key=g==='A'?'a1':g.toLowerCase()
    rows[key]=items.map(r=>{
      const obj={uraian:r.uraian,satuan:r.satuan,volume:decimal(r.volume),harga:decimal(r.harga)}
      if(g!=='A')Object.assign(obj,{diameter:r.diameter,spesifikasi:r.spesifikasi})
      return obj
    })
  }
  return {action,titles,rows,nomor:doc.nomor,iso:doc.tanggal,spk:doc.spk,
    category:doc.judul}
}
// Runs on the visible add form. Use native controls and let SIGAP calculate readonly values.
function handleForm({data,mode}){
  const fail=s=>{throw Error('Formulir DED • '+s)}
  const one=(xs,s)=>{if(xs.length!==1)fail('Periksa '+s);return xs[0]}
  const form=one(Array.from(document.forms).filter(f=>f.action===data.action&&f.method.toLowerCase()==='post'),'tujuan formulir')
  const elements=()=>Array.from(form.elements)
  const byId=id=>one(elements().filter(e=>e.id===id),id)
  const named=name=>elements().filter(e=>e.name===name)
  const button=(cls,sub)=>one(elements().filter(e=>e.type==='button'&&e.classList.contains(cls)&&(!sub||e.dataset.sub===sub)),cls)
  const number=v=>{
    const str=String(v).trim()
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(str))fail('Angka tidak valid '+str)
    return Number(str.replaceAll('.','').replace(',','.'))
  }
  const same=(v,w)=>String(v).toUpperCase().replace(/\s/g,'')===String(w).toUpperCase().replace(/\s/g,'')
  if(!same(byId('no_spk').value,data.spk))fail('Nomor SPK berubah.')
  if(byId('submit').type!=='submit')fail('Tombol Simpan tidak dikenali.')
  const no=byId('no_ded_instalatir'),date=byId('tanggal_ded_instalatir'),file=byId('upload_dokumen')
  if(file.type!=='file')fail('Kolom lampiran tidak cocok.')
  const keys=Object.keys(data.titles)
  const labels=()=>named('pekerjaan_judul[]')
  const codes=()=>named('pekerjaan_kode[]').map(e=>e.value)
  const fields=k=>k==='a1'?['uraian','satuan','volume','harga']:['uraian','diameter','spesifikasi','satuan','volume','harga']
  const column=(k,key)=>named(k+'_'+key+'[]')
  const count=k=>column(k,'uraian').length
  const numeric=k=>k==='volume'||k==='harga'
  const expectedCount=k=>data.rows[k].length||Math.min(count(k),1)
  const tableId=k=>k==='a1'?'sample_1':'tabel_'+k
  const boxes=k=>elements().filter(e=>e.type==='checkbox'&&e.classList.contains('case')&&e.closest('table')?.id===tableId(k))
  const control=(k,adding)=>k==='a1'?button(adding?'addmore':'delete'):button((adding?'btn_addmore_':'btn_delete_')+k[0],k[1])
  const preflight=()=>{
    if(no.value||date.value||file.files.length||byId('pekerjaan').value||labels().some(e=>e.value))fail('Ada isian lama. Buka Input DED baru.')
    if(!codes().length||codes().length!==labels().length||codes().some((letter,i)=>keys[i]!==letter))fail('Bagian formulir dan PDF berbeda. Periksa bagian tambahan.')
    if(elements().some(e=>e.type==='checkbox'&&e.checked))fail('Ada kotak yang sudah dicentang.')
    for(const k of Object.keys(data.rows)){
      if(k!=='a1'&&!codes().includes(k[0].toUpperCase()))continue
      const n=count(k)
      for(const key of [...fields(k),'jumlah']){
        const controls=column(k,key)
        if(controls.length!==n)fail('Kolom tidak lengkap '+k+' '+key)
        if(key==='jumlah')continue
        for(const e of controls){
          const v=e.value.trim()
          // A may be prepopulated by the server. Never treat in-browser edits as defaults.
          if(e.defaultValue===undefined||e.value!==e.defaultValue)fail('Ada perubahan manual di '+k+' '+key+'. Isian dipertahankan.')
          if(k!=='a1'&&v!==''&&(!numeric(key)||number(v)!==0))fail('Sudah ada rincian di '+k+'. Isian dipertahankan.')
        }
      }
      if(column(k,'keterangan').some(e=>e.value))fail('Keterangan '+k+' sudah terisi.')
      if(n>expectedCount(k)){
        if(boxes(k).length!==n)fail('Kotak baris tidak sesuai di '+k)
        control(k,false)
      }
      if(n<data.rows[k].length)control(k,true)
    }
    for(const name of ['total_pembulatan','total_seluruh','ppn','no_ded'])byId(name)
    if(!date._flatpickr?.setDate)fail('Pemilih tanggal belum siap.')
  }
  const put=(el,v)=>{
    if(el.readOnly||el.disabled||el.type!=='text')fail('Kolom tidak bisa diisi '+el.name)
    el.value=v
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
  }
  const verify=()=>{
    if(no.value!==data.nomor||date._flatpickr.formatDate(date._flatpickr.selectedDates[0],'Y-m-d')!==data.iso)fail('Nomor atau tanggal permohonan berubah.')
    if(byId('pekerjaan').value!==data.category)fail('Pekerjaan berbeda dari nama pekerjaan SPK.')
    if(codes().join('')!==keys.join('')||keys.some((letter,i)=>labels()[i].value!==data.titles[letter]))fail('Judul bagian berubah.')
    for(const [k,rows] of Object.entries(data.rows)){
      if(count(k)!==expectedCount(k))fail('Jumlah baris berubah '+k)
      for(const [i,row] of rows.entries()){
        for(const [key,v] of Object.entries(row)){
          const actual=column(k,key)[i].value
          if(numeric(key)?number(actual)!==number(v):actual!==v)fail('Nilai berubah di '+k+' '+key+' baris '+(i+1))
        }
        const line=number(column(k,'jumlah')[i].value)
        if(Math.abs(line-number(row.volume)*number(row.harga))>0.00501)fail('Perhitungan SIGAP berbeda di '+k+' baris '+(i+1))
      }
    }
    return {total:number(byId('total_pembulatan').value),subtotal:number(byId('total_seluruh').value),
      ppn:number(byId('ppn').value),category:byId('pekerjaan').value,filename:file.files[0]?.name}
  }
  if(mode==='verify')return verify()
  preflight()
  if(mode==='check')return {title:byId('nama_pekerjaan').value,location:byId('lokasi_pekerjaan').value}
  if(mode!=='fill')fail('Operasi tidak dikenali.')
  for(const letter of keys.slice(codes().length)){
    const add=byId('btn_tambah_pekerjaan')
    if(add.type!=='button')fail('Tombol bagian tidak sesuai.')
    add.click()
    if(codes().at(-1)!==letter)fail('Periksa bagian '+letter)
  }
  // Newly generated C/D controls must pass the same checks as initial B
  // before any document fields, rows, or attachment are written.
  preflight()
  // The PDF defines the order and number of rows. Never merge repeated items.
  for(const [k,rows] of Object.entries(data.rows)){
    const want=expectedCount(k)
    if(count(k)>want){
      const checkboxes=boxes(k)
      if(checkboxes.length!==count(k))fail('Kotak baris berubah di '+k)
      for(const b of checkboxes.slice(want))b.checked=true
      control(k,false).click()
      if(count(k)!==want)fail('Jumlah baris setelah penyesuaian tidak sesuai di '+k)
    }
    while(count(k)<rows.length){
      const n=count(k)
      const add=control(k,true)
      add.click()
      if(count(k)!==n+1)fail('Tambah baris gagal di '+k)
    }
    for(const key of [...fields(k),'jumlah'])if(column(k,key).length!==expectedCount(k))fail('Kolom tidak lengkap '+k+' '+key)
  }
  put(no,data.nomor)
  date._flatpickr.setDate(data.iso,true,'Y-m-d')
  keys.forEach((letter,i)=>put(labels()[i],data.titles[letter]))
  put(byId('pekerjaan'),data.category)
  for(const [k,rows] of Object.entries(data.rows)){
    for(const [i,row] of rows.entries()){
      for(const [key,value] of Object.entries(row))put(column(k,key)[i],value)
    }
  }
  return verify()
}
async function fillSigap(p,doc,bytes,name,onWrite,guard){
  const data=plan(doc)
  const run=async mode=>{
    guard(p,false)
    return p.evaluate(handleForm,{mode,data})
  }
  await p.waitForFunction(()=>document.querySelector('#tanggal_ded_instalatir')?._flatpickr&&document.querySelector('#tabel_b4'),null,{timeout:12000})
  const {title,location}=await run('check')
  if(!title||!location||words(title)!==words(doc.judul)||words(location)!==words(doc.lokasi))throw Error('Formulir DED • nama atau lokasi berbeda dari PDF.')
  data.category=title
  await onWrite()
  const before=await run('fill')
  if(Math.abs(before.subtotal-doc.audit.calculated)>0.005)throw Error('Subtotal SIGAP berbeda dari perkalian baris. Periksa sebelum melampirkan PDF.')
  guard(p,false)
  await p.locator('form #upload_dokumen').setInputFiles({name,mimeType:'application/pdf',buffer:bytes})
  const verified=await run('verify')
  if(verified.filename!==name||before.total!==verified.total||before.subtotal!==verified.subtotal)throw Error('Periksa lampiran dan rekap setelah upload.')
  const warns=[]
  if(verified.total!==doc.total)warns.push('Selisih akhir SIGAP − PDF '+money(verified.total-doc.total)+'. Cek pembulatan dan PPN '+verified.ppn+'% sebelum Simpan.')
  if(doc.audit.differences.length)warns.push('Selisih subtotal '+money(doc.audit.delta)+' • '+doc.audit.differences.join(', '))
  if(doc.audit.missing)warns.push(doc.audit.missing+' harga kosong atau strip diisi 0 sesuai bawaan SIGAP.')
  warns.push('Pekerjaan mengikuti SPK: “'+verified.category+'”.')
  return {warns,total:verified.total,counts:Object.fromEntries(Object.entries(data.rows).map(([key,r])=>[key,r.length]))}
}
module.exports={plan,handleForm,fillSigap,decimal}
