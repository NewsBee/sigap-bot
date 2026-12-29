'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {extractSPK,match,checkTotals,numberID}=require('../src/rules.cjs')
const {fill,allowed}=require('../src/browser.cjs')
const fs=require('node:fs'),path=require('node:path')
const sample={spk:'095/SPK-SWA/DIST/XI-405/2026',judul:'Rehabilitasi Jembatan Pipa HDPE Ø 90 MM',lokasi:'Jl. Contoh Depan Komplek Contoh'}
const row=s=>[sample.spk,sample.judul,sample.lokasi,s]
test('SPK dengan spasi dan nomor permohonan terpisah',()=>{
  assert.equal(extractSPK('Nomor 116/BII-SP/11/2026. Nomor: 095/SPK-SWA/ DIST/XI-405/2026,'),sample.spk)
  assert.throws(()=>extractSPK('116/BII-SP/11/2026'))
  assert.throws(()=>extractSPK(sample.spk+' dan 094/SPK-SWA/DIST/XI-404/2026'))
})
test('Pekerjaan harus tunggal, cocok dan belum DED',()=>{
  assert.equal(match([row('Belum DED')],sample),'BELUMDED')
  assert.equal(match([row('Belum Verif')],sample),'BELUMVERIF')
  assert.throws(()=>match([row('Belum DED'),row('Belum DED')],sample))
  assert.throws(()=>match([row('Dalam Proses')],sample))
  for(const k of ['spk','judul','lokasi'])assert.throws(()=>match([row('Belum DED')],{...sample,[k]:'lain'}))
})
test('Format angka dan selisih tercetak',()=>{
  assert.equal(numberID('Rp 2.720.938,00'),2720938)
  assert.equal(numberID('2,720,938.00'),2720938)
  assert.equal(numberID('3.53'),3.53)
  assert.equal(checkTotals({groups:{B2:[{harga:123024,volume:3.53,jumlah:433991.76}]},subtotal:433991.76}).delta,282.96)
})
test('Alamat luar SIGAP ditolak',()=>{
  for(const url of ['http://apps.tirtakhatulistiwa.com/sigap','https://example.com/sigap','https://apps.tirtakhatulistiwa.com/sigap2'])assert.throws(()=>allowed({url:()=>url},false))
})
// Small DOM double: same browser-side form scanner and filling routine as live use.
function mockPage(d){
  let counter=0
  class Element {
    constructor(tag,text='',kids=[]){
      this.tagName=tag.toUpperCase();this.innerText=text;this.dataset={};this.value=''
      this.type=tag==='input'?'text':tag==='button'?'button':''
      this.children=kids;this.childElementCount=kids.length;this.order=++counter
      for(const k of kids)k.parentElement=this
    }
    getClientRects(){return [1]}
    contains(el){return el===this||this.children.some(c=>c.contains(el))}
    compareDocumentPosition(el){return this.order<el.order?4:2}
    closest(tag){return this.tagName===tag.toUpperCase()?this:this.parentElement?.closest(tag)}
    descendants(){return this.children.flatMap(c=>[c,...c.descendants()])}
    querySelectorAll(s){
      return this.descendants().filter(e=>{
        if(s==='[data-sigap-bot]')return e.dataset.sigapBot
        if(s==='input[type=file]')return e.type==='file'
        if(s.startsWith('input:not'))return ['number','date','text'].includes(e.type)
        if(s.startsWith('button,'))return e.type==='button'
        return s.split(',').includes(e.tagName.toLowerCase())
      })
    }
  }
  const node=(...args)=>new Element(...args)
  const number=node('input');number.value=d.spk
  const date=node('input');date.type='date'
  const no=node('input'),file=node('input');file.type='file';file.files=[]
  const label=(str,e)=>Object.assign(node('label',str,[e]),{control:e})
  const kids=[number,label('Nomor Permohonan',no),label('Tanggal Permohonan',date),file,label('Dibulatkan (Rp.)',node('input'))]
  for(const key of Object.keys(d.groups)){
    const cols=['Uraian Pekerjaan',...(key==='A'?[]:['Diameter','Spesifikasi']),'Satuan','Volume','Harga (Rp.)','Jumlah Biaya']
    const heading=node('h3',key+'. Pekerjaan Pipa')
    const add=node('button','+ Tambah')
    const head=node('thead'),body=node('tbody')
    head.rows=[{cells:cols.map(c=>node('th',c))}]
    const table=node('table','',[head,body])
    body.rows=body.children
    table.tHead=head;table.tBodies=[body]
    add.click=()=>{
      const cells=cols.map(c=>node('td','',[node('input')]))
      const tr=node('tr','',cells);tr.cells=cells;tr.parentElement=body;body.rows.push(tr)
    }
    add.click();kids.push(heading,add,table)
  }
  const root=node('body','Nomor Permohonan • Rincian Penawaran Teknis',kids)
  root.body=root
  return {
    file,number,no,root,url:()=> 'https://apps.tirtakhatulistiwa.com/sigap/tes',
    evaluate(fn,args){
      global.document=root;global.getComputedStyle=()=>({visibility:'visible'})
      try{return fn(args)}finally{delete global.document;delete global.getComputedStyle}
    },
    locator(css){
      const id=css.match(/"([^"]+)"/)[1]
      const elements=root.descendants().filter(e=>e.dataset.sigapBot===id)
      assert.equal(elements.length,1,id)
      const el=elements[0]
      return {click:el.click,evaluate:(fn,x)=>fn(el,x),isEditable:()=>true,fill:v=>el.value=v,blur:()=>{},inputValue:()=>el.value,setInputFiles:f=>el.files=[f]}
    }
  }
}
test('Pengisian dengan DOM tiruan, tambah baris, lampiran terakhir tanpa Simpan',async()=>{
  let doc
  if(process.env.TEST_PDF){
    doc=await require('../src/pdf.cjs')(fs.readFileSync(process.env.TEST_PDF))
    if(doc.spk==='096/SPK-SWA/DIST/XI-406/2026'){
      const giboult={uraian:'Giboult Joint',diameter:'50',spesifikasi:'CI/MJ',satuan:'buah',volume:1,harga:null,jumlah:null}
      assert.deepEqual(doc.groups.B1,[giboult])
      assert.deepEqual(doc.groups.B3,[{...giboult,harga:95595.5,jumlah:95595.5}])
      assert.equal(doc.groups.B2[0].jumlah,2200)
      assert.equal(doc.subtotal,497795.5)
      assert.equal(doc.total,552553)
      assert.equal(doc.audit.delta,0)
      assert.equal(Object.values(doc.groups).flat().length,5)
    }else{
    assert.equal(doc.spk,sample.spk)
    assert.equal(doc.audit.delta,471.48)
    assert.equal(Object.values(doc.groups).flat().length,18)
    }
  }else{
    const item={uraian:'Pipa',diameter:'90',spesifikasi:'HDPE',satuan:'meter',volume:12,harga:200}
    doc={...sample,nomor:'No-1',tanggal:'2026-11-17',groups:{A:[item,item],B1:[item,item],B2:[item],B3:[item],B4:[]},audit:{delta:0,differences:[]}}
  }
  const p=mockPage(doc)
  await fill(p,doc,Buffer.from('test'),'demo.pdf',false,()=>{})
  assert.equal(p.file.files[0].name,'demo.pdf')
  assert.equal(p.no.value,doc.nomor)
  const wrong=mockPage(doc);wrong.number.value='094/SPK-SWA/DIST/XI-404/2026'
  await assert.rejects(fill(wrong,doc,null,'demo.pdf',false,()=>{}),/Nomor SPK/)
  assert.equal(wrong.file.files.length,0)
  const used=mockPage(doc);used.no.value='isi lama'
  await assert.rejects(fill(used,doc,null,'demo.pdf',false,()=>{}),/sudah terisi/)
  assert.equal(used.file.files.length,0)
})
test('PDF duplikat ditahan, file asli yang berubah tidak dipindahkan',async()=>{
  const {queue,verify,finish,prepare}=require('../src/queue.cjs')
  const prev=process.cwd(),tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'ded-test-'))
  try{
    process.chdir(tmp);prepare()
    fs.writeFileSync('input/a.pdf','A')
    fs.writeFileSync('input/b.pdf','B')
    const q=await queue(async()=>sample)
    assert.ok(q.every(j=>j.error.includes('ganda')))
    fs.writeFileSync('input/a.pdf','changed')
    assert.throws(()=>verify(q[0]),/berubah/)
    finish(q[1],'skipped','BELUMVERIF')
    assert.equal(fs.readFileSync('skipped/b.pdf','utf8'),'B')
    assert.deepEqual(fs.readdirSync('completed'),[])
  }finally{process.chdir(prev);fs.rmSync(tmp,{recursive:true})}
})
test('Konfirmasi hanya setelah klik pengguna disertai status baru',async()=>{
  const review=require('../src/review.cjs')
  const doc={...sample,total:100,audit:{differences:[],roundingWarning:'Selisih pembulatan PDF Rp0,01'}}
  const page={
    mainFrame:()=>page,exposeBinding:(_,fn)=>{page.cb=fn},
    evaluate:async(fn,{message})=>{assert.match(String(fn),/isTrusted/);assert.ok(message.includes(doc.audit.roundingWarning));page.cb({frame:page},'save')},
    isClosed:()=>false,locator:sel=>({count:()=>Number(sel==='#demo-saved')})
  }
  assert.equal(await review(page,doc,{warns:[],total:100},true,''),true)
  page.evaluate=async()=>{page.cb({frame:page},'skip')}
  assert.equal(await review(page,doc,{warns:[],total:100},true,''),false)
})
