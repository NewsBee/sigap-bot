'use strict'
const fs=require('node:fs'),path=require('node:path')
const {chromium}=require('playwright')
const output=path.resolve(__dirname,'../contoh')
const name='BOQ-Contoh-PE-Nisasi'
const job='Pekerjaan Test Hole & PE-Nisasi'
const location='Jl. Contoh Gg. Contoh 4 Depan SA. 0000001 & Jl. Contoh Gg. Contoh 8 SA. 0000002'
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>n.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
const materials=[
  ['Clamp Saddle','50 (63) x 3/4"','buah',1],
  ['Elbow Male','25 x 3/4"','buah',1],
  ['Pipa','25 (3/4")','meter',5],
  ['Elbow Push On 90°','25 X 25','buah',1],
  ['Angel Lockable Valve','3/4" x 25','buah',1]
]
const row=(no,label,diameter,spec,unit,volume,price)=>`<tr><td>${no}</td><td>${escape(label)}</td><td class="diameter">${escape(diameter)}</td><td>${escape(spec)}</td><td>${unit}</td><td class="number">${money(volume)}</td><td class="number">${money(price)}</td><td class="number">${money(volume*price)}</td></tr>`
const sum=(label,value)=>`<tr class="sum"><td colspan="7">${label}</td><td class="number">${money(value)}</td></tr>`
const section=(code,title)=>`<tr class="section"><td>${code}</td><td colspan="7">${title}</td></tr>`
const sub=title=>`<tr><td></td><td colspan="7" class="sub">${title}</td></tr>`
const table=body=>`<table><colgroup><col style="width:5%"><col style="width:36%"><col style="width:17%"><col style="width:6%"><col style="width:7%"><col style="width:7%"><col style="width:11%"><col style="width:11%"></colgroup><thead><tr><th>NO.</th><th>URAIAN PEKERJAAN.</th><th>DIAMETER</th><th>SPESIFIKASI</th><th>SATUAN.</th><th>VOLUME.</th><th>HARGA SATUAN.</th><th>JUMLAH BIAYA.</th></tr></thead><tbody>${body}</tbody></table>`
const top=()=>`<div class="example">CONTOH UJI BOT - BUKAN DOKUMEN PENGAJUAN</div><div class="identity"><div>PEKERJAAN : ${escape(job)}</div><div>LOKASI : ${escape(location)}</div></div>`
const subtotal=500000+471581.79+100000,ppn=Math.round(subtotal*0.11*100)/100,total=subtotal+ppn
const html=`<!doctype html><html lang="id"><meta charset="utf-8"><title>${escape(job)} - Contoh BOQ</title>
<style>@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;font:10px Arial,sans-serif;color:#222}.page{break-after:page}.page:last-child{break-after:auto}.example{color:#875200;font-weight:bold;border:1px solid #b99864;background:#fff8e8;padding:7px;margin-bottom:12px}.identity{font-weight:bold;line-height:1.7;margin-bottom:12px}h1{font-size:21px}p{line-height:1.7}table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #555;padding:5px 4px;vertical-align:middle}th{font-size:8px;background:#eee}td:first-child{text-align:center}.number{text-align:right;white-space:nowrap}.diameter{text-align:center;white-space:nowrap}.section{font-weight:bold;background:#f5f5f5}.sum{font-weight:bold}.sum td:first-child{text-align:right}.sub{padding-left:18px}.note{font-size:10px;color:#555;margin-top:10px}.letter{max-width:760px;margin:20px auto}</style>
<section class="page letter"><div class="example">CONTOH UJI BOT - BUKAN DOKUMEN PENGAJUAN</div>
<h1>Surat Penawaran Contoh</h1><p>Pontianak, 26 Desember 2026</p><p>Nomor : 000/CONTOH/12/2026</p>
<p>Perihal : Penawaran ${escape(job)}</p><p>Nomor SPK contoh: 000/SPK-SWA/CONTOH/XII-000/2026</p>
<p>Lampiran BOQ ini dibuat untuk pengujian pembacaan PDF dan pengisian formulir bot.</p>
<p>Bagian C mengikuti gambar pengguna. Rincian A dan B merupakan data contoh; total B mengikuti angka Rp471.581,79 yang terlihat pada gambar.</p>
<p>Lokasi contoh: ${escape(location)}</p><p>Dokumen ini bukan surat penawaran resmi.</p></section>
<section class="page">${top()}${table(
  section('A','PEKERJAAN PERSIAPAN')+
  row('1.','Mobilisasi Alat Dan Bahan','','','ls',1,250000)+
  row('2.','Pompa + Genset','','','ls',1,100000)+
  row('3.','Laporan Dan Dokumentasi','','','ls',1,150000)+sum('TOTAL BIAYA - A',500000)+
  section('B','PEKERJAAN TEST HOLE (CONTOH)')+sub('1. Pekerjaan Test Hole')+
  row('','- Pekerjaan Test Hole (rincian contoh)','','','Unit',1,471581.79)+sum('TOTAL BIAYA - B',471581.79)
)}<p class="note">Bagian A dan rincian B adalah data contoh. Bagian C berlanjut pada halaman berikutnya.</p></section>
<section class="page">${top()}${table(
  section('C','PEKERJAAN PEKERJAAN PE-NISASI')+sub('<em>Lokasi '+escape(location)+'</em>')+
  sub('1. Pengadaan Pipa &amp; Accessories')+
  materials.map(([label,size,unit,volume])=>row('','- '+label,'Ø'+size,'PE',unit,volume,0)).join('')+
  sum('sub total C.1',0)+sub('2. Pekerjaan Pemasangan Accessories Pipa')+
  row('','- PE-Nisasi (SA. 0000002)','','','Unit',1,100000)+sum('sub total C.2',100000)+sum('TOTAL BIAYA - C',100000)+
  sum('TOTAL BIAYA -KESELURUHAN A+B+C',subtotal)+sum('PPN 11%',ppn)+sum('TOTAL',total)+sum('DIBULATKAN',Math.floor(total))
)}</section></html>`
async function main(){
 fs.mkdirSync(output,{recursive:true})
 fs.writeFileSync(path.join(output,name+'.html'),html)
 const browser=await chromium.launch({headless:true})
 try{
  const page=await browser.newPage()
  await page.route('**/*',route=>route.abort())
  await page.setContent(html)
  await page.pdf({path:path.join(output,name+'.pdf'),preferCSSPageSize:true,printBackground:true})
 }finally{await browser.close()}
 console.log(path.join(output,name+'.pdf'))
}
main().catch(e=>{console.error(e);process.exitCode=1})
