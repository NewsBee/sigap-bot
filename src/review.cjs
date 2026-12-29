'use strict'
const {sleep,allowed,lookup}=require('./browser.cjs')
const {money}=require('./rules.cjs')

// No access to the site's save method. A real user click merely starts a read-only status check.
async function review(p,doc,result,demo,listURL) {
  const message=[doc.spk,'PDF '+money(doc.total)+'  •  SIGAP '+(Number.isFinite(result.total)?money(result.total):'cek manual'),...result.warns]
  if(doc.audit.roundingWarning)message.push(doc.audit.roundingWarning)
  message.push(...(doc.audit.warnings||[]))
  console.log(message.join('\n'))
  console.log('Periksa lalu klik Simpan di SIGAP. Bot hanya menunggu.')
  let decision=''
  const binding='sigapReview'+Date.now()
  await p.exposeBinding(binding,({frame},action)=>{
    if(frame===p.mainFrame()&&['save','skip'].includes(action))decision=action
  })
  await p.evaluate(({message,binding,demo,pdfTotal})=>{
    const panel=document.createElement('aside')
    panel.id='sigap-helper'
    panel.style.cssText='position:fixed;right:12px;top:12px;z-index:1040;max-width:min(385px,85vw);padding:14px;background:#102944;color:white;box-shadow:0 5px 20px #13254133;border-radius:12px;font:14px/1.5 system-ui'
    const title=document.createElement('strong')
    title.textContent=(demo?'SIMULASI • ':'')+'Cek DED sebelum Simpan'
    const body=document.createElement('div')
    for(const [i,s] of message.entries()){
      const line=document.createElement('div')
      line.textContent=s
      if(i>=2)line.style.color='#ffd88a'
      body.append(line)
    }
    const button=(str,fn)=>{
      const e=document.createElement('button')
      e.type='button';e.textContent=str
      e.style.cssText='background:#e9f4fc;color:#102944;border:none;padding:6px 10px;margin:8px 6px 0 0;border-radius:5px;cursor:pointer'
      e.addEventListener('click',fn)
      return e
    }
    panel.append(title,body,button('Ringkas / buka',()=>body.hidden=!body.hidden),
      button('Lewati PDF',e=>{
        if(e.isTrusted&&confirm('Tinggalkan formulir tanpa menyimpan dan pisahkan PDF untuk diperiksa?'))window[binding]('skip')
      }))
    if(!demo){
      // Observe only the rekap after the initial fill. Never rewrite manual corrections.
      const form=document.getElementById('no_ded_instalatir')?.form
      const total=document.getElementById('total_pembulatan')
      if(form&&total){
        const current=document.createElement('div')
        current.style.cssText='font-weight:600;margin-top:5px;color:#ffdc99'
        panel.insertBefore(current,body)
        const original=body.children[1]
        original.textContent='Awal • '+original.textContent
        const refresh=()=>{
          const value=total.value.trim()
          const amount=Number(value.replaceAll('.','').replace(',','.'))
          const delta=amount-pdfTotal
          current.textContent='Setelah edit • SIGAP Rp'+value+
            (value&&Number.isFinite(delta)?' • selisih Rp'+delta.toLocaleString('id-ID'):' • periksa rekap')
          title.textContent='Draf diedit manual • cek ulang'
          original.textContent='Saat diisi bot • '+message[1]
          for(const el of Array.from(body.children).slice(2))el.hidden=true
        }
        const changed=()=>setTimeout(refresh,60)
        form.addEventListener('input',changed)
        form.addEventListener('change',changed)
        const watcher=new MutationObserver(changed)
        for(const e of form.querySelectorAll('#sample_1 tbody,#dynamic_pekerjaan_container'))watcher.observe(e,{childList:true,subtree:true})
      }
    }
    document.body.append(panel)
    document.addEventListener('click',e=>{
      if(!e.isTrusted)return
      const btn=e.target.closest('button,input[type=submit],input[type=button],a,[role=button]')
      if(btn&&/^simpan( ded)?$/i.test((btn.innerText||btn.value||'').trim()))window[binding]('save')
    },true)
  },{message,binding,demo,pdfTotal:doc.total})
  let verifier
  try{
    while(!p.isClosed()){
      await sleep(500)
      if(decision==='skip')return false
      if(decision!=='save')continue
      decision=''
      console.log('Tombol Simpan ditekan. Menunggu perubahan status SPK...')
      await sleep(1800)
      for(let i=0;i<3;i++){
        if(demo){
          if(await p.locator('#demo-saved').count())return true
        }else{
          try{
            verifier??=await p.context().newPage()
            await p.bringToFront()
            await verifier.goto(listURL,{waitUntil:'domcontentloaded',timeout:16000})
            const status=await lookup(verifier,doc,false)
            if(status!=='BELUMDED'){console.log('Status baru '+status);return true}
          }catch(e){console.log('Status belum dapat dikonfirmasi.')}
        }
        if(decision==='skip')return false
        await sleep(2200)
      }
      if(verifier){await verifier.close();verifier=null}
      if(!await p.locator('#sigap-helper').count())throw Error('Status baru belum terbaca. Cek SIGAP sebelum melanjutkan.')
      console.log('Belum terkonfirmasi. Periksa notifikasi, perbaiki jika gagal. Jangan simpan ulang bila sudah berhasil. Tutup browser untuk berhenti.')
    }
    throw Error('Browser ditutup sebelum konfirmasi.')
  }finally{if(verifier)await verifier.close().catch(()=>{})}
}
module.exports=review
