'use strict'
const inspect=require('./dom.cjs')
const config=require('../config.json')
const {match,compact,numberID,money}=require('./rules.cjs')
const {ready,lookupSPK}=require('./spk-list.cjs')
const SITE='https://apps.tirtakhatulistiwa.com/sigap'
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function allowed(p,demo){
  const u=new URL(p.url())
  if(!(demo?u.protocol==='file:' : u.origin===new URL(SITE).origin&&/^\/sigap(?:\/|$)/.test(u.pathname)))throw Error('Halaman berada di luar SIGAP. Proses dihentikan.')
}
const field=(p,id)=>p.locator('[data-sigap-bot="'+id+'"]')
const scan=(p,doc,mode)=>p.evaluate(inspect,{mode,doc,config})
async function menu(p,demo){
  console.log('Login langsung di browser jika diminta. Bot menunggu daftar SPK.')
  if(!demo){
    const listURL=SITE+'/instalatir/daftar_spk'
    for(let i=0;i<900;i++){
      if(p.isClosed())throw Error('Browser ditutup.')
      allowed(p,false)
      if(new URL(p.url()).pathname===new URL(listURL).pathname){
        await ready(p)
        return listURL
      }
      // The sidebar can be collapsed. Follow its known list URL after login.
      if(await p.locator('a[href="'+listURL+'"]').count()&&
        !await p.locator('input[type=password]:visible').count()){
        await p.goto(listURL,{waitUntil:'domcontentloaded',timeout:40000})
      }else await sleep(600)
    }
    throw Error('Waktu tunggu login atau menu daftar SPK habis.')
  }
  const spk=p.getByText(/^Surat Perintah Kerja\s*\(SPK\)$/i).first()
  const list=p.getByText(/^Daftar Pekerjaan$/i).first()
  let clicked=false
  for(let i=0;i<900;i++){
    if(p.isClosed())throw Error('Browser ditutup.')
    if(await p.locator(config.search).count()===1&&await p.locator('table:visible').count())break
    const link=p.locator('a.nav-link[href$="/sigap/instalatir/daftar_spk"]').first()
    if(await link.isVisible()){allowed(p,demo);await link.click();break}
    if(await spk.isVisible()){allowed(p,demo);await spk.click();break}
    if(!clicked&&await list.isVisible()){allowed(p,demo);await list.click();clicked=true}
    await sleep(600)
  }
  await p.locator(config.search).waitFor({timeout:18000})
  allowed(p,demo)
  return p.url()
}
async function lookup(p,doc,demo){
  allowed(p,demo)
  if(!demo)return lookupSPK(p,doc)
  const search=p.locator(config.search)
  await search.waitFor({timeout:10000})
  if(await search.count()!==1)throw Error('Kolom Search SPK tidak unik.')
  for(const query of [doc.spk,doc.spk.split('/').slice(-2).join('/')]){
    await search.fill(query)
    await search.press('End')
    for(let i=0;i<12;i++){
      await sleep(i===0?850:300)
      if(await p.locator('.dataTables_processing:visible,.dt-processing:visible').count())continue
      let rows=await scan(p,doc,'list')
      if(!rows.length)continue
      await sleep(250)
      rows=await scan(p,doc,'list')
      if(rows.length)return match(rows,doc)
    }
  }
  throw Error('SPK tidak ditemukan dengan nomor lengkap atau akhiran nomor.')
}
async function openForm(p,doc,demo){
  allowed(p,demo)
  const row=field(p,'target')
  const read=()=>row.locator(':scope > td').allTextContents()
  if(match([await read()],doc)!=='BELUMDED')throw Error('Status berubah sebelum membuka form.')
  const cell=row.locator(':scope > td').last()
  const menu=cell.locator('[data-bs-toggle=dropdown]:visible,[data-toggle=dropdown]:visible,.dropdown-toggle:visible,button:visible,a:visible')
  if(await menu.count()!==1)throw Error('Tombol tiga titik tidak unik.')
  const btn=menu.first()
  if(!await btn.evaluate(el=>!el.innerText.replace(/[.\s…]/g,'')&&!(el.form&&el.type==='submit')))throw Error('Aksi pada baris tidak dikenali.')
  await btn.click()
  // Regex text locators retain HTML indentation/newlines. Scope to the actual
  // action link and tolerate whitespace around its icon and label.
  const open=demo?row.getByText('Input DED',{exact:true}):
    cell.locator('.dropdown-menu a.dropdown-item').filter({hasText:/^\s*Input\s+DED\s*$/i})
  try{await open.waitFor()}catch(error){
    if(error.name==='TimeoutError')throw Error('Timeout: tautan Input DED tidak terlihat pada dropdown SPK '+doc.spk+'.')
    throw error
  }
  if(match([await read()],doc)!=='BELUMDED')throw Error('Identitas berubah saat membuka menu.')
  if(!demo){
    const id=(await read())[0].trim()
    if(!await open.evaluate((el,id)=>{
      const form=el.closest('form')
      const ids=form?.querySelectorAll('input[type=hidden][name=id_hash]')
      return form?.method.toLowerCase()==='post'&&
        form.action==='https://apps.tirtakhatulistiwa.com/sigap/instalatir/tambah_ded'&&
        ids.length===1&&ids[0].value===id
    },id))throw Error('Tujuan formulir Input DED atau ID SPK tidak sesuai.')
  }
  console.log('  Membuka Input DED: '+doc.spk)
  await open.click()
  if(demo)await p.getByText(/Nomor Permohonan Instalatir/i).first().waitFor({timeout:15000})
  else await p.locator('form #no_ded_instalatir').waitFor({timeout:15000})
  await p.locator('table:visible').first().waitFor()
  allowed(p,demo)
}
const formatDate=(iso,fmt)=>{
  const [y,m,d]=iso.split('-')
  return fmt.replace('YYYY',y).replace('MM',m).replace('DD',d)
}
function equal(k,v,expected){
  if(k==='volume'||k==='harga')return (expected===null&&v.trim()==='')||numberID(v)===(expected??0)
  return compact(v)===compact(expected)
}
async function put(l,v,k){
  const type=await l.evaluate(e=>e.type)
  if(v===null||v==='')return
  if(!await l.isEditable())throw Error('Kolom terkunci '+k)
  if(type==='select-one'){
    const opts=await l.evaluate(e=>Array.from(e.options).map(o=>({v:o.value,t:o.text.trim()})))
    const opt=opts.filter(o=>[o.v,o.t].some(x=>compact(x)===compact(v)))
    if(opt.length!==1)throw Error('Pilihan tidak ditemukan '+v)
    await l.selectOption({value:opt[0].v})
  }else{
    await l.fill(String(v))
    await l.blur()
    if(!equal(k,await l.inputValue(),v))throw Error('Nilai berubah di '+k+' ketika diisi. Periksa format.')
  }
}
async function dateField(l,date){
  const iso=await l.evaluate((e,date)=>{
    if(e.type==='date')return true
    if(e._flatpickr){e._flatpickr.setDate(date,true,'Y-m-d');return false}
    return null
  },date)
  if(iso===null){
    const placeholder=await l.getAttribute('placeholder')||''
    const fmt=/^dd[-/]mm[-/]yyyy$/i.test(placeholder)?placeholder.toUpperCase():config.dateFormat
    await put(l,formatDate(date,fmt),'tanggal')
  }
  if(iso)await put(l,date,'tanggal')
  const value=await l.inputValue()
  if(!['YYYY-MM-DD','DD-MM-YYYY','DD/MM/YYYY',config.dateFormat].some(f=>formatDate(date,f)===value)&&
    !await l.evaluate((e,d)=>e._flatpickr?.formatDate(e._flatpickr.selectedDates[0],'Y-m-d')===d,date))
    throw Error('Tanggal permohonan perlu diperiksa.')
  return value
}
async function fill(p,doc,bytes,name,demo,onWrite){
  allowed(p,demo)
  const letters=[...new Set(Object.keys(doc.groups).filter(k=>k!=='A'&&doc.groups[k].length).map(k=>k[0]))].sort()
  if(letters.some(k=>k>'B')){
    let info=await scan(p,doc,'sections')
    for(const letter of letters){
      if(info.keys.some(k=>k[0]===letter))continue
      const previous=String.fromCharCode(letter.charCodeAt(0)-1)
      if(letter==='B'||!info.canAdd||!info.keys.some(k=>k[0]===previous))throw Error('Tabel bagian '+letter+' tidak tersedia.')
      await onWrite()
      allowed(p,demo)
      await field(p,'new-section').click()
      await sleep(450)
      info=await scan(p,doc,'sections')
      if(!info.keys.some(k=>k[0]===letter))throw Error('Tabel bagian '+letter+' belum terkonfirmasi.')
    }
  }
  let state=await scan(p,doc,'form')
  await onWrite()
  for(const [key,items] of Object.entries(doc.groups)){
    if(!items.length)continue
    while(state.groups[key].length<items.length){
      const n=state.groups[key].length
      allowed(p,demo)
      await field(p,'add-'+key).click()
      for(let i=0;i<20;i++){
        await sleep(110)
        state=await scan(p,doc,'form')
        if(state.groups[key].length!==n)break
      }
      if(state.groups[key].length!==n+1)throw Error('Tombol Tambah di '+key+' tidak menambah tepat satu baris.')
    }
  }
  await put(field(p,'nomor'),doc.nomor,'nomor')
  const tanggal=await dateField(field(p,'tanggal'),doc.tanggal)
  for(const [key,rows] of Object.entries(state.groups)){
    for(const [i,cols] of rows.entries()){
      for(const col of cols)await put(field(p,col.id),doc.groups[key][i][col.key],col.key)
    }
    console.log('  '+key+' terisi '+rows.length+' baris')
  }
  await sleep(300)
  const check=async()=>{
    allowed(p,demo)
    const state=await scan(p,doc,'verify')
    if(state.nomor!==doc.nomor||state.tanggal!==tanggal)throw Error('Nomor atau tanggal berubah.')
    for(const [key,rows] of Object.entries(state.groups)){
      if(rows.length!==doc.groups[key].length)throw Error('Jumlah baris '+key+' berubah.')
      for(const [i,cols] of rows.entries())for(const c of cols){
        let value=c.value
        if(c.type==='select-one')value=await field(p,c.id).evaluate(e=>e.selectedOptions[0]?.text.trim()||'')
        if(!equal(c.key,value,doc.groups[key][i][c.key])&&!equal(c.key,c.value,doc.groups[key][i][c.key]))throw Error('Cek ulang '+key+' baris '+(i+1)+' '+c.key)
      }
    }
    return state
  }
  await check()
  await field(p,'file').setInputFiles({name,mimeType:'application/pdf',buffer:bytes})
  await sleep(550)
  if((await check()).file!==name)throw Error('Lampiran tidak terkonfirmasi.')
  const value=await scan(p,doc,'total')
  const total=numberID(value)
  const warns=[]
  if(!Number.isFinite(total))warns.push('Total SIGAP tidak terbaca. Cek manual.')
  else if(total!==doc.total)warns.push('Selisih akhir SIGAP − PDF '+money(total-doc.total))
  if(doc.audit.delta||doc.audit.differences.length)warns.push('Cek '+doc.audit.differences.length+' baris • selisih subtotal '+money(doc.audit.delta)+' • '+doc.audit.differences.join(', '))
  if(doc.audit.missing)warns.push(doc.audit.missing+' harga kosong atau strip dibiarkan kosong atau nol.')
  return {warns,total}
}
module.exports={SITE,allowed,sleep,menu,lookup,openForm,fill,scan,formatDate,equal}
