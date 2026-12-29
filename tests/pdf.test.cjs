'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const parse=require('../src/pdf.cjs')
const {checkTotals}=require('../src/rules.cjs')

// Small real text PDFs exercise PDF.js extraction as well as the parser.
// Each row contains [x, text] cells in the normalized form coordinates.
function pdfBytes(pages,attachment){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']
  const kids=[]
  for(const rows of pages){
    const pageId=objects.length+1,streamId=pageId+1
    kids.push(pageId+' 0 R')
    const stream=rows.flatMap((row,i)=>row.map(([x,s])=>{
      const escaped=s.replace(/([\\()])/g,'\\$1')
      return `BT /F1 7 Tf 1 0 0 1 ${x} ${780-i*18} Tm (${escaped}) Tj ET`
    })).join('\n')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream,'latin1')} >>\nstream\n${stream}\nendstream`)
  }
  objects[1]=`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`
  if(attachment){
    const data=Buffer.from(attachment.content,'utf8')
    const streamId=objects.length+1,specId=streamId+1
    const raw=data.toString('latin1')
    objects.push(`<< /Type /EmbeddedFile /Length ${data.length} >>\nstream\n${raw}\nendstream`,
      `<< /Type /Filespec /F (${attachment.name}) /UF (${attachment.name}) /EF << /F ${streamId} 0 R /UF ${streamId} 0 R >> >>`)
    objects[0]=`<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(${attachment.name}) ${specId} 0 R] >> >> >>`
  }
  let body='%PDF-1.4\n',offsets=[0]
  for(const [i,obj] of objects.entries()){
    offsets.push(Buffer.byteLength(body,'latin1'))
    body+=`${i+1} 0 obj\n${obj}\nendobj\n`
  }
  const start=Buffer.byteLength(body,'latin1')
  body+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`
  body+=offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')
  body+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  return Buffer.from(body,'latin1')
}
const text=s=>[[29,s]]
const letter=[text('Pontianak, 20 November 2026'),text('Nomor : 124/BII-SP/11/2026'),
  text('Perihal : Penawaran'),text('Nomor: 118/SPK-SWA/DIST/XI-428/2026')]
const header=(location='Jl. Contoh')=>[
  [[29,'PEKERJAAN :'],[115,'Pekerjaan Test Hole']],
  [[29,'LOKASI :'],[115,location]],
  [[28.92,'NO.'],[80,'URAIAN PEKERJAAN.'],[335,'SATUAN.'],[507.08,'JUMLAH BIAYA.']]
]
const start=[text('A. PEKERJAAN PERSIAPAN'),
  [[65,'1.'],[85,'Mobilisasi'],[340,'ls'],[390,'1,00'],[450,'250.000,00'],[540,'250.000,00']],
  [[65,'2'],[85,'Laporan'],[340,'ls'],[390,'1,00'],[450,'150.000,00'],[540,'150.000,00']],
  [[29,'B.'],[50,'PEKERJAAN PENGADAAN DAN PEMASANGAN']],
  [[100,'1.'],[120,'Pengadaan Pipa']]
]
const pipe=(amount='100,00')=>[[140,'-'],[160,'Pipa'],[245,'Ø25 x 3/4"'],[287,'HDPE'],
  [340,'meter'],[390,'1,00'],[450,amount],[540,amount]]
const end=(subtotal='400.100,00')=>[
  [[29,'TOTAL BIAYA -KESELURUHAN A+B'],[540,subtotal]],
  [[29,'DIBULATKAN'],[540,'444.111,00']]
]

test('BOQ dengan nomor B.1 berulang memakai uraian dan subtotal untuk memetakan baris',async()=>{
  const example=(first='-',second='100,00',title='Pekerjaan Galian & Pemasangan Pipa')=>pdfBytes([letter,[
    ...header(),...start.slice(0,-1),
    text('B.1 Pengadaan Pipa & Accessories'),
    [[83,'- Pipa'],[238,'Ø75'],[286,'PVC'],[336,'meter'],[400,'1,00']],
    text('Sub Total B.1 '+first),
    text('B.1 '+title),
    [[83,'- Galian Tanah'],[340,'m³'],[400,'1,00'],[443,'100,00'],[527,'100,00']],
    text('Sub Total B.2 '+second),
    text('B.2 Pekerjaan Pemasangan Accesories Pipa'),
    [[83,'- Clamp Saddle'],[238,'Ø90 x 3/4 HDPE'],[338,'buah'],[400,'1,00'],[443,'200,00'],[527,'200,00']],
    text('Sub Total B.3 200,00'),text('TOTAL BIAYA - (A+B) 400.300,00'),text('DIBULATKAN 444.333,00')
  ]])
  const doc=await parse(example())
  assert.equal(doc.groups.B1[0].harga,null)
  assert.equal(doc.groups.B1[0].satuan,'meter')
  assert.equal(doc.groups.B2[0].uraian,'Galian Tanah')
  assert.equal(doc.groups.B3[0].diameter,'90 x 3/4')
  assert.equal(doc.groups.B3[0].spesifikasi,'HDPE')
  assert.equal(doc.audit.warnings.length,2)
  assert.equal(doc.audit.delta,0)
  await assert.rejects(parse(example('50,00')),/volume, harga/)
  await assert.rejects(parse(example('-','200,00')),/subtotal B2/)
  await assert.rejects(parse(example('-','100,00','Pekerjaan lain')),/judul dan subtotal/)
})

test('BOQ satu halaman: nomor tanpa titik dan kolom diameter/bahan terpisah',async()=>{
  const doc=await parse(pdfBytes([letter,[...header(),...start,pipe(),...end()]]))
  assert.equal(doc.spk,'118/SPK-SWA/DIST/XI-428/2026')
  assert.equal(doc.groups.A.length,2)
  assert.equal(doc.groups.A[1].uraian,'Laporan')
  assert.equal(doc.groups.B1[0].diameter,'25 x 3/4"')
  assert.equal(doc.groups.B1[0].spesifikasi,'HDPE')
  assert.equal(doc.subtotal,400100)
  assert.equal(doc.audit.roundingDelta,0)
  assert.equal(doc.audit.roundingWarning,null)
})

test('BOQ dua halaman: rincian dan rekap digabung tanpa membaca lampiran awal',async()=>{
  const doc=await parse(pdfBytes([[text('Lampiran foto')],letter,
    [...header(),...start,pipe()],[...header(),...end()]]))
  assert.equal(doc.groups.A.length,2)
  assert.equal(doc.groups.B1.length,1)
  assert.equal(doc.audit.calculated,400100)
})

test('BOQ tiga halaman mempertahankan kelompok dan urutan baris lanjutan',async()=>{
  const doc=await parse(pdfBytes([letter,[...header(),...start,pipe()],
    [...header(),pipe('200,00')],[...header(),...end('400.300,00')]]))
  assert.deepEqual(doc.groups.B1.map(r=>r.jumlah),[100,200])
  assert.equal(doc.audit.calculated,400300)
})

test('BOQ berbeda lokasi atau halaman terputus tidak digabung',async()=>{
  await assert.rejects(parse(pdfBytes([letter,[...header('Jl. Lain'),...start,pipe()],
    [...header(),...end()]])),/berbeda antarhalaman/)
  await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe()],
    [text('Lampiran foto')],[...header(),...end()]])),/lanjutan BOQ/)
  await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe(),...end()],
    [...header(),...end()]])),/Awal BOQ/)
})

test('Selisih satu sen diterima tanpa mengubah nominal atau subtotal PDF',async()=>{
  for(const [subtotal,delta] of [['400.099,99',0.01],['400.100,01',-0.01]]){
    const doc=await parse(pdfBytes([letter,[...header(),...start,pipe(),...end(subtotal)]]))
    assert.equal(doc.audit.roundingDelta,delta)
    assert.match(doc.audit.roundingWarning,/Selisih pembulatan PDF/)
    assert.match(doc.audit.roundingWarning,/Angka asli tetap digunakan/)
    assert.equal(doc.groups.B1[0].jumlah,100)
    assert.equal(doc.subtotal,delta>0?400099.99:400100.01)
    assert.equal(doc.audit.calculated,400100)
    assert.equal(doc.audit.delta,delta)
  }
})

test('Selisih lebih dari satu sen dan baris hilang tetap ditolak',async()=>{
  for(const subtotal of ['400.099,98','400.100,02','550.100,00']){
    await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe(),...end(subtotal)]])),
      /Jumlah nominal baris.*toleransi Rp0,01/)
  }
})

test('Selisih perkalian volume tetap dilaporkan terpisah dari pembulatan subtotal',()=>{
  const doc={groups:{B4:[
    {uraian:'Pembongkaran Beton',volume:0.1,harga:326920,jumlah:31279.71},
    {uraian:'Perbaikan Beton',volume:0.1,harga:1554263.97,jumlah:148711.98}
  ]},subtotal:179991.68}
  const audit=checkTotals(doc)
  assert.equal(audit.roundingDelta,0.01)
  assert.equal(audit.differences.length,2)
  assert.equal(audit.calculated,188118.4)
  assert.equal(audit.delta,8126.72)
})

test('Lampiran autoinput.json menimpa volume dan harga asli tanpa mengubah teks PDF',async()=>{
  const autoinput={
    schema_version:1,
    items:[
      {bagian:'A. PEKERJAAN PERSIAPAN',judul:'',uraian:'Mobilisasi',satuan:'ls',volume:'1',harga:'250000'},
      {bagian:'A. PEKERJAAN PERSIAPAN',judul:'',uraian:'Laporan',satuan:'ls',volume:'1',harga:'150000'},
      {bagian:'B. PEKERJAAN PENGADAAN DAN PEMASANGAN',judul:'1. Pengadaan Pipa',uraian:'Pipa Ø25 x 3/4" HDPE',satuan:'meter',volume:'0.28702',harga:'609180'}
    ]
  }
  const pipeRounded=[[140,'-'],[160,'Pipa'],[245,'Ø25 x 3/4"'],[287,'HDPE'],
    [340,'meter'],[390,'0,29'],[450,'609.180,00'],[540,'174.846,84']]
  const bytes=pdfBytes([letter,[...header(),...start,pipeRounded,...end('574.846,84')]],
    {name:'autoinput.json',content:JSON.stringify(autoinput)})
  const doc=await parse(bytes)
  assert.equal(doc.rawSource,'autoinput.json')
  assert.equal(doc.groups.B1[0].volume,0.28702)
  assert.equal(doc.groups.B1[0].harga,609180)
  assert.equal(doc.groups.B1[0].diameter,'25 x 3/4"')
  assert.equal(doc.groups.B1[0].spesifikasi,'HDPE')
  assert.equal(doc.audit.differences.length,0)
})

test('Lampiran autoinput.json yang tidak cocok atau rusak ditolak',async()=>{
  const freePipe=[[140,'-'],[160,'Pipa'],[245,'Ø25 x 3/4"'],[287,'HDPE'],
    [340,'meter'],[390,'1,00'],[450,'-'],[540,'-']]
  const freeJson={
    schema_version:1,
    items:[
      {bagian:'A. PEKERJAAN PERSIAPAN',judul:'',uraian:'Mobilisasi',satuan:'ls',volume:'1',harga:'250000'},
      {bagian:'A. PEKERJAAN PERSIAPAN',judul:'',uraian:'Laporan',satuan:'ls',volume:'1',harga:'150000'},
      {bagian:'B. PEKERJAAN PENGADAAN DAN PEMASANGAN',judul:'1. Pengadaan Pipa',uraian:'Pipa Ø25 x 3/4" HDPE',satuan:'meter',volume:'1',harga:'0'}
    ]
  }
  const freeDoc=await parse(pdfBytes([letter,[...header(),...start,freePipe,...end('400.000,00')]],
    {name:'autoinput.json',content:JSON.stringify(freeJson)}))
  assert.equal(freeDoc.groups.B1[0].harga,null)
  assert.equal(freeDoc.audit.missing,1)

  const mismatch={schema_version:1,items:freeJson.items.slice(0,2)}
  await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe(),...end()]],
    {name:'autoinput.json',content:JSON.stringify(mismatch)})),/Jumlah baris B1 berbeda/)

  const badLabel={schema_version:1,items:[freeJson.items[0],freeJson.items[1],{...freeJson.items[2],uraian:'Item Salah'}]}
  await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe(),...end()]],
    {name:'autoinput.json',content:JSON.stringify(badLabel)})),/tidak cocok/)

  await assert.rejects(parse(pdfBytes([letter,[...header(),...start,pipe(),...end()]],
    {name:'autoinput.json',content:'{rusak'})),/tidak dapat dibaca/)
})
