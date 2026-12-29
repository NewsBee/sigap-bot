'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {chromium}=require('playwright')
const parse=require('../src/pdf.cjs')
const {fillSigap}=require('../src/sigap.cjs')
const {checkTotals}=require('../src/rules.cjs')
const fixture=require('./controls.json')
const bytes=fs.readFileSync(path.join(__dirname,'../contoh/BOQ-Contoh-PE-Nisasi.pdf'))
const sectionHTML=fs.readFileSync(path.join(__dirname,'fixtures/pe-nisasi-section.html'),'utf8')

test('BOQ contoh PE-Nisasi: baca PDF lalu isi HTML bagian C dari pengguna',async t=>{
  const parsed=await parse(bytes)
  assert.equal(parsed.judul,'Pekerjaan Test Hole & PE-Nisasi')
  assert.equal(parsed.titles.C,'PEKERJAAN PEKERJAAN PE-NISASI')
  assert.deepEqual(parsed.groups.C1.map(r=>r.uraian),[
    'Clamp Saddle','Elbow Male','Pipa','Elbow Push On 90°','Angel Lockable Valve'])
  assert.deepEqual(parsed.groups.C1.map(r=>r.diameter),[
    '50 (63) x 3/4"','25 x 3/4"','25 (3/4")','25 X 25','3/4" x 25'])
  assert.deepEqual(parsed.groups.C1.map(r=>r.volume),[1,1,5,1,1])
  assert.ok(parsed.groups.C1.every(r=>r.spesifikasi==='PE'&&r.harga===0&&r.jumlah===0))
  assert.equal(parsed.groups.C2[0].jumlah,100000)
  assert.deepEqual(parsed.groups.C3,[])
  assert.deepEqual(parsed.groups.C4,[])
  assert.equal(parsed.audit.delta,0)
  const browser=await chromium.launch({headless:true})
  try{
    for(const scenario of ['tambah C','C kosong sudah ada','C rusak','tanpa C di BOQ']){
      await t.test(scenario,async()=>{
        const doc=structuredClone(parsed)
        if(scenario==='tanpa C di BOQ'){
          delete doc.titles.C
          for(const k of ['C1','C2','C3','C4'])delete doc.groups[k]
          doc.subtotal-=100000
          doc.audit=checkTotals(doc)
        }
        const page=await browser.newPage()
        await page.route('**/*',route=>route.abort())
        try{
          // The attached HTML supplies real C controls. Only the surrounding
          // form defaults, add-row behavior, totals and date picker are simulated.
          await page.evaluate(({fixture,doc,sectionHTML,scenario})=>{
            const form=document.createElement('form')
            form.method=fixture.method;form.action=fixture.action
            document.body.append(form)
            const tables=new Map()
            for(const c of fixture.controls){
              const el=document.createElement(c.type==='button'?'button':'input')
              for(const [key,value] of Object.entries(c)){
                if(key==='table')continue
                if(key==='readOnly')el.readOnly=value
                else el.setAttribute(key,value)
              }
              if(c.table){
                if(!tables.has(c.table)){
                  const table=document.createElement('table');table.id=c.table
                  table.append(document.createElement('tbody'));form.append(table);tables.set(c.table,table)
                }
                const td=document.createElement('td'),tr=document.createElement('tr')
                td.append(el);tr.append(td);tables.get(c.table).tBodies[0].append(tr)
              }else form.append(el)
            }
            const id=s=>document.getElementById(s)
            const named=s=>Array.from(form.elements).filter(e=>e.name===s)
            id('no_spk').value=doc.spk
            id('nama_pekerjaan').value=doc.judul
            id('lokasi_pekerjaan').value=doc.lokasi
            id('tanggal_ded_instalatir')._flatpickr={selectedDates:[],setDate(s){this.selectedDates=[s]},formatDate:s=>s}
            window.addedSections=0;window.submitted=0
            form.addEventListener('submit',e=>{e.preventDefault();window.submitted++})
            function addSection(){
              const wrapper=document.createElement('div');wrapper.innerHTML=sectionHTML
              if(scenario==='C rusak')wrapper.querySelector('[name="c1_harga[]"]').remove()
              form.append(...wrapper.children)
            }
            if(scenario==='C kosong sudah ada')addSection()
            const n=s=>Number(s.replaceAll('.','').replace(',','.'))||0
            const fmt=n=>n.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
            function calculate(){
              let subtotal=0
              const keys=new Set(Array.from(form.elements).filter(e=>e.name?.endsWith('_volume[]')).map(e=>e.name.split('_')[0]))
              for(const k of keys){
                named(k+'_volume[]').forEach((v,i)=>{
                  const price=named(k+'_harga[]')[i],amount=named(k+'_jumlah[]')[i]
                  if(!price||!amount)return
                  amount.value=fmt(n(v.value)*n(price.value));subtotal+=n(amount.value)
                })
              }
              id('total_seluruh').value=fmt(subtotal)
              id('total_pembulatan').value=fmt(Math.round(subtotal)+Math.round(subtotal*n(id('ppn').value)/100))
            }
            form.addEventListener('input',calculate)
            form.addEventListener('change',calculate)
            form.addEventListener('click',e=>{
              const btn=e.target.closest('button')
              if(!btn)return
              if(btn.id==='btn_tambah_pekerjaan'){window.addedSections++;addSection();return}
              const code=btn.className.match(/btn_addmore_([a-z])\b/)
              if(!code)return
              const tbody=id('tabel_'+code[1]+btn.dataset.sub).tBodies[0]
              const row=tbody.rows[0].cloneNode(true)
              for(const el of row.querySelectorAll('input')){
                if(el.type==='checkbox')el.checked=false
                else el.value=/_(volume|harga|jumlah)\[\]/.test(el.name)?'0':''
              }
              tbody.insertBefore(row,tbody.lastElementChild)
            })
          },{fixture,doc,sectionHTML,scenario})
          const run=()=>fillSigap(page,doc,bytes,'contoh.pdf',async()=>{},()=>{})
          if(scenario==='C rusak'){
            await assert.rejects(run(),/Kolom tidak lengkap c1 harga/)
            assert.equal(await page.locator('#no_ded_instalatir').inputValue(),'')
            assert.equal(await page.locator('#upload_dokumen').evaluate(e=>e.files.length),0)
          }else{
            const result=await run()
            assert.equal(await page.evaluate(()=>window.addedSections),scenario==='tambah C'?1:0)
            assert.equal(await page.locator('#pekerjaan').inputValue(),doc.judul)
            assert.equal(await page.locator('[name="b1_uraian[]"]').inputValue(),doc.groups.B1[0].uraian)
            if(doc.titles.C){
              assert.deepEqual(await page.locator('[name="pekerjaan_kode[]"]').evaluateAll(es=>es.map(e=>e.value)),['B','C'])
              assert.equal(await page.locator('#block_c [name="pekerjaan_judul[]"]').inputValue(),doc.titles.C)
              assert.deepEqual(await page.locator('[name="c1_uraian[]"]').evaluateAll(es=>es.map(e=>e.value)),doc.groups.C1.map(r=>r.uraian))
              assert.equal(await page.locator('[name="c2_uraian[]"]').inputValue(),'PE-Nisasi (SA. 0000002)')
              assert.equal(await page.locator('[name="c2_harga[]"]').inputValue(),'100000')
              assert.equal(result.counts.c1,5)
              assert.equal(result.counts.c2,1)
            }else assert.equal(await page.locator('#block_c').count(),0)
            assert.equal(await page.locator('#upload_dokumen').evaluate(e=>e.files.length),1)
          }
          assert.equal(await page.evaluate(()=>window.submitted),0)
        }finally{await page.close()}
      })
    }
  }finally{await browser.close()}
})
