'use strict'
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {pathToFileURL}=require('node:url')
const {createInterface}=require('node:readline/promises')
const {chromium}=require('playwright')
const parse=require('./src/pdf.cjs')
const {money}=require('./src/rules.cjs')
const {prepare,queue,verify,finish}=require('./src/queue.cjs')
const {SITE,allowed,menu,lookup,openForm,fill,scan}=require('./src/browser.cjs')
const {fillSigap}=require('./src/sigap.cjs')
const review=require('./src/review.cjs')
process.chdir(__dirname)
const mode=process.argv[2]||'--live'
if(!['--demo','--live','--check','--diagnosis','--manual','--list-pdf','--belum-verif','--belum-ded'].includes(mode))throw Error('Mode tidak dikenal.')
const demo=mode==='--demo'
const manual=mode==='--manual'
async function ask(question){
  const io=createInterface({input:process.stdin,output:process.stdout})
  try{return (await io.question(question)).trim().toLowerCase()}finally{io.close()}
}
function report(job){
  console.log('\n'+job.file)
  if(job.error)return console.log('Perlu diperiksa • '+job.error)
  const d=job.doc
  console.log(d.spk+' • '+d.nomor+' • '+d.tanggal+'\n'+d.judul+' • '+d.lokasi)
  console.log(Object.entries(d.groups).map(([key,rows])=>key+' = '+rows.length).join(' | ')+' • '+money(d.total))
  for(const diff of d.audit.differences)console.log('  Selisih '+diff)
  for(const warning of d.audit.warnings)console.log('  '+warning)
  if(d.audit.roundingWarning)console.log('  '+d.audit.roundingWarning)
  if(d.audit.missing)console.log(d.audit.missing+' harga kosong atau strip akan dibiarkan kosong atau nol.')
}
async function diagnose(p){
  if(p.isClosed())return
  try{
    allowed(p,demo)
    const structure=await scan(p,{},'diagnosis')
    fs.writeFileSync('logs/struktur.json',JSON.stringify(structure,null,2))
    console.log('Struktur kolom tanpa nilai disimpan di logs/struktur.json.')
  }catch{}
}
async function main(){
  prepare()
  const listOnly=['--list-pdf','--belum-verif','--belum-ded'].includes(mode)
  const freshLogin=listOnly&&process.argv[3]==='--akun-lain'
  const jobs=mode==='--diagnosis'||listOnly?[]:await queue(parse)
  const title=mode==='--list-pdf'?'Daftar dan unduhan PDF Sudah Verif':
    mode==='--belum-ded'?'Daftar SPK Belum DED':'Daftar SPK Belum Verif'
  console.log('SIGAP • '+(listOnly?title:mode+' • '+jobs.length+' PDF'))
  jobs.forEach(report)
  if(mode==='--check')return
  if(!jobs.length&&mode!=='--diagnosis'&&!listOnly)return console.log('Taruh PDF dalam folder input terlebih dahulu.')
  if(manual&&(jobs.length!==1||jobs[0].error))return console.log('Mode pilih SPK manual memerlukan satu PDF valid saja dalam input.')
  const active=jobs.filter(j=>!j.error)
  if(!demo)for(const job of jobs.filter(j=>j.error))finish(job,'review',job.error)
  if(!active.length&&mode!=='--diagnosis'&&!listOnly)return
  let ctx,browser
  try{
    if(demo||freshLogin){
      browser=await chromium.launch({headless:false})
      ctx=await browser.newContext({viewport:null})
      if(demo)await ctx.route(/^https?:/,route=>route.abort())
      if(freshLogin)console.log('Sesi baru. Login dengan akun yang ingin dipakai.')
    }else{
      const profile=path.join(process.env.LOCALAPPDATA||os.homedir(),'SIGAP-Bot','profile')
      const launch=dir=>chromium.launchPersistentContext(dir,{headless:false,viewport:null})
      try{ctx=await launch(profile)}
      catch(error){
        if(!listOnly||!/Opening in existing browser session|profile is already in use|ProcessSingleton/i.test(error.message))throw error
        console.log('Profil bot sedang dipakai. Login di jendela profil terpisah.')
        ctx=await launch(profile+'-daftar-pdf')
      }
    }
    const p=ctx.pages()[0]||await ctx.newPage()
    p.setDefaultTimeout(7500)
    const goto=async url=>p.goto(url,{waitUntil:'domcontentloaded',timeout:40000})
    if(!demo)await goto(SITE)
    if(listOnly){
      await menu(p,false)
      if(mode==='--belum-ded')await require('./src/list-spk.cjs').exportBelumDed(p)
      else if(mode==='--belum-verif')await require('./src/list-spk.cjs').exportPending(p)
      else await require('./src/list-pdf.cjs').exportList(p,'daftar-pdf',{csv:freshLogin?undefined:process.argv[3]})
      return
    }
    if(mode==='--diagnosis'){
      await ask('Login dan buka halaman Input DED kosong. Tekan Enter di sini untuk mencatat struktur kolom saja. ')
      await diagnose(p)
      return
    }
    if(manual){
      console.log('Pilih sendiri baris Belum DED untuk '+jobs[0].doc.spk+' di tab yang terbuka. Klik Input DED.')
      if(await ask('Setelah halaman Tambah DED siap, ketik ISI untuk melanjutkan atau Enter untuk batal. ')!=='isi')return
      allowed(p,false)
    }
    const listURL=manual?SITE+'/instalatir/daftar_spk':demo?pathToFileURL(path.resolve('tests/demo.html')).href:await menu(p,false)
    const counts={}
    for(const [i,job] of active.entries()){
      const doc=job.doc
      let writing=false,dest,reason
      console.log('\n['+(i+1)+'/'+active.length+'] '+doc.spk+' • '+job.file)
      try{
        if(demo||i>0)await goto(listURL)
        if(demo)await p.evaluate(d=>window.setup(d),doc)
        if(!demo&&await p.locator('input[type=password]:visible').count())await menu(p,false)
        const state=manual?null:await lookup(p,doc,demo)
        if(!manual&&state!=='BELUMDED'){
          dest='skipped';reason=state
        }else{
          if(!manual)await openForm(p,doc,demo)
          const write=async()=>{writing=true}
          const result=demo
            ?await fill(p,doc,verify(job),job.file,true,write)
            :await fillSigap(p,doc,verify(job),job.file,write,allowed)
          const confirmed=await review(p,doc,result,demo,listURL)
          dest=confirmed?'completed':'review'
          reason=confirmed?'Penyimpanan terkonfirmasi':'Dilewati pengguna'
        }
      }catch(e){
        if(p.isClosed()){console.log('Browser ditutup. PDF yang tertunda tetap di input.');break}
        const msg=e.message.split('\n')[0].slice(0,240)
        console.log('Terhenti • '+msg)
        await diagnose(p)
        if(writing||/locator|Timeout|Tabel|Kolom|formulir|tombol|aksi|menu|tanggal|tab|struktur|upload/i.test(msg)){
          console.log('Cek browser. Jangan simpan isian parsial. PDF tetap di input jika berhenti.')
          const choice=await ask('Ketik L untuk tinggalkan halaman dan pindah ke review, atau Enter untuk berhenti. ')
          if(choice!=='l')break
        }
        dest=/Timeout|net::/.test(msg)?'failed':'review';reason=msg
      }
      if(!demo)finish(job,dest,reason)
      else console.log('SIMULASI • '+reason+' • PDF tetap di input.')
      counts[dest]=(counts[dest]||0)+1
    }
    console.log('Hasil antrean',counts)
  }finally{
    if(ctx)await ctx.close().catch(()=>{})
    if(browser)await browser.close().catch(()=>{})
  }
}
main().catch(e=>{console.error(e.message.split('\n')[0]);process.exitCode=1})
