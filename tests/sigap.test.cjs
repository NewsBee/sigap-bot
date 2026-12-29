'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {fillSigap,decimal}=require('../src/sigap.cjs')
const {checkTotals}=require('../src/rules.cjs')
const {allowed}=require('../src/browser.cjs')
const fixture=require('./controls.json')
const parse=require('../src/pdf.cjs')
const fs=require('node:fs')

// Only input structure and standard defaults are retained from the supplied HTML.
// No scripts from the attachment run. Events and jQuery calculations are simulated.
function fake(doc){
  const form={method:fixture.method,action:fixture.action,elements:[]}
  const elems=()=>form.elements
  const id=s=>elems().find(el=>el.id===s)
  const col=s=>elems().filter(el=>el.name===s+'[]')
  const n=v=>parseFloat(v.replaceAll('.','').replace(',','.'))||0
  const fmt=v=>v.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
  let submitted=0
  function calculate(){
    let sub=0
    for(const k of ['a1','b1','b2','b3','b4']){
      col(k+'_volume').forEach((e,i)=>{
        const line=fmt(n(e.value)*n(col(k+'_harga')[i].value))
        col(k+'_jumlah')[i].value=line
        sub+=n(line)
      })
    }
    id('total_seluruh').value=fmt(sub)
    const total=n(id('total_seluruh').value)
    id('total_pembulatan').value=fmt(Math.round(total)+Math.round(total*n(id('ppn').value)/100))
  }
  function control(c){
    return {value:'',defaultValue:c.value||'',...c,files:[],dataset:{sub:c['data-sub']},classList:{contains:x=>c.class?.split(' ').includes(x)},
      closest:()=>({id:c.table}),dispatchEvent(){if(/_(volume|harga)/.test(this.name))calculate()},
      click(){
        if(this.type==='submit'){submitted++;return}
        if(this.classList.contains('delete')){
          const index=elems().filter(e=>e.table==='sample_1'&&e.classList.contains('case')&&e.checked).map(e=>e.value)
          form.elements=elems().filter(e=>e.table!=='sample_1'||(!e.checked&&!index.includes(e.id?.split('_').at(-1))))
          return calculate()
        }
        if(this.classList.contains('addmore')){
          const i=col('a1_uraian').length+1
          form.elements.push(control({table:'sample_1',type:'checkbox',class:'checkboxes case',value:String(i)}))
          for(const x of fixture.controls.filter(x=>x.table==='sample_1'&&x.id?.endsWith('_1'))){
            form.elements.push(control({...x,id:x.id.slice(0,-1)+i,value:''}))
          }
          return
        }
        if(this.classList.contains('btn_addmore_b')){
          for(const x of fixture.controls.filter(x=>x.table==='tabel_b'+this.dataset.sub&&x.name?.endsWith('[]')))form.elements.push(control(x))
          return
        }
        throw Error('Unexpected button '+c.class)
      }
    }
  }
  form.elements=fixture.controls.map(control)
  id('no_spk').value=doc.spk
  id('nama_pekerjaan').value=doc.judul
  id('lokasi_pekerjaan').value=doc.lokasi
  id('tanggal_ded_instalatir')._flatpickr={setDate(val,change,format){assert.equal(format,'Y-m-d');this.selectedDates=[val]},formatDate:d=>d}
  const p={url:()=>fixture.action,waitForFunction:async()=>{},
    evaluate(fn,arg){global.document={forms:[form]};try{return fn(arg)}finally{delete global.document}},
    locator(s){assert.equal(s,'form #upload_dokumen');return {setInputFiles:f=>{id('upload_dokumen').files=[f]}}}}
  return {p,id,col,form,submitted:()=>submitted}
}
const sample=()=>{
  const a=(uraian,harga)=>({uraian,harga,volume:1,satuan:'ls',jumlah:harga})
  const doc={spk:'CONTOH',nomor:'123',judul:'Perbaikan Pipa Bocor',lokasi:'Jl. Contoh',tanggal:'2026-11-18',
    titles:{B:'Pengadaan dan Pemasangan'},subtotal:497795.5,total:552553,
    groups:{A:[a('Mobilisasi Alat Dan Bahan',250000),a('Laporan Dan Dokumentasi',150000)],
      B1:[{...a('Giboult Joint',null),diameter:'50',spesifikasi:'CI/MJ',satuan:'buah'}],
      B2:[{...a('Pemotongan Pipa',1100),diameter:'50',spesifikasi:'PVC',satuan:'titik',volume:2,jumlah:2200}],
      B3:[{...a('Giboult Joint',95595.5),diameter:'50',spesifikasi:'CI/MJ',satuan:'buah'}],B4:[]}}
  doc.audit=checkTotals(doc)
  return doc
}
const fill=(m,doc)=>fillSigap(m.p,doc,Buffer.from('test'),'contoh.pdf',async()=>{},allowed)
test('Desimal SIGAP, default A, angka PPN, tanpa submit',async()=>{
  const doc=process.env.TEST_PDF?await parse(fs.readFileSync(process.env.TEST_PDF)):sample()
  const m=fake(doc)
  const report=await fill(m,doc)
  assert.equal(decimal(3.53),'3,53')
  assert.equal(m.col('a1_uraian').length,2)
  assert.equal(m.col('b1_uraian').length,doc.groups.B1.length)
  assert.equal(m.col('pekerjaan_judul')[0].value,doc.titles.B)
  assert.equal(m.id('upload_dokumen').files.length,1)
  assert.equal(m.id('pekerjaan').value,doc.judul)
  assert.equal(m.submitted(),0)
  if(doc.total===552553){
    assert.equal(report.total,552554)
    assert.equal(m.col('b3_harga')[0].value,'95595,5')
  }else{
    assert.equal(m.col('b2_volume')[0].value,'3,53')
    assert.equal(report.total,2721461)
  }
})
test('Lindungi isian lama dan cegah salah SPK tanpa melampirkan file',async()=>{
  for(const key of ['no_spk','lokasi_pekerjaan','a1_harga_2','no_ded_instalatir','pekerjaan']){
    const doc=sample(),m=fake(doc)
    m.id(key).value='berubah'
    await assert.rejects(fill(m,doc),/Formulir/)
    assert.equal(m.col('a1_uraian').length,3)
    assert.equal(m.id('upload_dokumen').files.length,0)
    assert.equal(m.submitted(),0)
  }
})
test('Nama, jumlah, dan harga A mengikuti PDF masing-masing tanpa daftar barang tetap',async()=>{
  for(const [defaults,size] of [[1,4],[3,1],[3,3],[4,2],[0,2]]){
    const doc=sample(),m=fake(doc)
    const add=m.form.elements.find(el=>el.classList.contains('addmore'))
    const remove=m.form.elements.find(el=>el.classList.contains('delete'))
    for(let i=3;i<defaults;i++)add.click()
    for(const el of m.form.elements.filter(el=>el.table==='sample_1'&&el.classList.contains('case')))el.checked=Number(el.value)>defaults
    remove.click()
    assert.equal(m.col('a1_uraian').length,defaults)
    for(const el of m.col('a1_uraian'))el.defaultValue=el.value='Contoh bawaan'
    doc.groups.A=Array.from({length:size},(_,i)=>({uraian:i===0?'Pompa + Genset':'Persiapan '+i,satuan:'ls',volume:1,harga:1000*(i+1),jumlah:1000*(i+1)}))
    doc.subtotal=97795.5+doc.groups.A.reduce((sum,x)=>sum+x.jumlah,0)
    doc.audit=checkTotals(doc)
    await fill(m,doc)
    assert.deepEqual(m.col('a1_uraian').map(e=>e.value),doc.groups.A.map(e=>e.uraian))
    assert.deepEqual(m.col('a1_harga').map(e=>Number(e.value)),doc.groups.A.map(e=>e.harga))
    assert.equal(m.id('nama_pekerjaan').value,doc.judul)
    assert.equal(m.id('lokasi_pekerjaan').value,doc.lokasi)
    assert.equal(m.submitted(),0)
  }
})
test('Uraian berulang tetap terpisah meski diameter berbeda atau digunakan di dua subbagian',async()=>{
  const doc=sample(),m=fake(doc)
  doc.groups.B1.push({...doc.groups.B1[0],diameter:'75',volume:3},{...doc.groups.B1[0]})
  doc.groups.B4=[{...doc.groups.B2[0],uraian:'Perbaikan aspal',satuan:'m²',volume:1,harga:50000,jumlah:50000}]
  doc.subtotal+=50000
  doc.audit=checkTotals(doc)
  await fill(m,doc)
  assert.deepEqual(m.col('b1_diameter').map(e=>e.value),['50','75','50'])
  assert.equal(m.col('b3_harga')[0].value,'95595,5')
  assert.equal(m.col('b4_uraian')[0].value,'Perbaikan aspal')
  assert.equal(m.submitted(),0)
})

test('PDF lokal dapat diisikan lengkap pada tiruan formulir SIGAP',async t=>{
  const path=require('node:path')
  const input=process.env.TEST_PDF_DIR||path.join(__dirname,'../input')
  const files=fs.existsSync(input)?fs.readdirSync(input).filter(f=>/\.pdf$/i.test(f)):[]
  if(!files.length)return t.skip('Folder input tidak memiliki PDF contoh.')
  for(const name of files){
    const doc=await parse(fs.readFileSync(path.join(input,name)))
    const m=fake(doc)
    const spkTitle=doc.judul.toUpperCase()
    m.id('nama_pekerjaan').value=spkTitle
    const result=await fill(m,doc)
    assert.equal(m.id('pekerjaan').value,spkTitle,name)
    assert.equal(m.id('no_ded_instalatir').value,doc.nomor,name)
    assert.equal(m.id('tanggal_ded_instalatir')._flatpickr.selectedDates[0],doc.tanggal,name)
    for(const [group,items] of Object.entries(doc.groups)){
      const key=group==='A'?'a1':group.toLowerCase()
      for(const [i,item] of items.entries()){
        for(const field of ['uraian','satuan','volume','harga',...(group==='A'?[]:['diameter','spesifikasi'])]){
          const expected=['volume','harga'].includes(field)?decimal(item[field]):item[field]
          assert.equal(m.col(key+'_'+field)[i].value,expected,name+' '+group+' '+field)
        }
      }
    }
    assert.equal(result.total,Math.round(doc.audit.calculated)+Math.round(doc.audit.calculated*11/100))
    assert.equal(m.submitted(),0)
  }
})
