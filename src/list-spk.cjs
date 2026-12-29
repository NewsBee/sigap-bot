'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {allowed,sleep}=require('./browser.cjs')
const {compact}=require('./rules.cjs')
const {ready,draw,rows}=require('./spk-list.cjs')

async function loadPage(p,page){
  // Retry the read only. Never repeat a visit to an already processed SPK.
  if(page>0)await sleep(650)
  for(let attempt=0;;attempt++){
    allowed(p,false)
    try{return await draw(p,'',page===0?null:page)}
    catch(e){
      const message='Halaman '+(page+1)+' • '+e.message.split('\n')[0]
      if(p.isClosed()||!e.retryable||attempt>=3)throw Error(message)
      const wait=Math.max(1000*2**attempt,e.retryAfter||0)
      if(wait>60000)throw Error(message+' Coba lagi setelah '+Math.ceil(wait/1000)+' detik.')
      console.log(message+' Coba ulang '+(attempt+1)+'/3 dalam '+Math.ceil(wait/1000)+' detik.')
      await sleep(wait)
    }
  }
}

async function scanList(p,visit){
  allowed(p,false)
  await ready(p)
  const first=await loadPage(p,0)
  if(!Number.isSafeInteger(first.pages)||first.pages<0||!Number.isSafeInteger(first.total)||first.total<0)
    throw Error('Jumlah halaman daftar SPK tidak valid.')
  const seen=new Set()
  for(let page=0;page<first.pages;page++){
    allowed(p,false)
    const info=page?await loadPage(p,page):first
    const data=await rows(p)
    if(info.total!==first.total||info.pages!==first.pages||data.length!==info.count)
      throw Error('Daftar SPK berubah atau baris tidak lengkap. Jalankan ulang.')
    console.log('Halaman '+(page+1)+'/'+first.pages+' • '+data.length+' SPK')
    for(const [index,cells] of data.entries()){
      const [id]=cells
      if(!id||seen.has(id))throw Error('ID SPK kosong atau berulang. Periksa urutan daftar dan jalankan ulang.')
      seen.add(id)
      await visit(cells,index)
    }
  }
  if(seen.size!==first.total)throw Error('Jumlah SPK yang terbaca berbeda dari daftar. Jalankan ulang.')
  return seen.size
}

function csvCell(value){
  const text=String(value??'').replace(/[\r\n]+/g,' ')
  const protect=text!=='-'&&/^\s*[=+@-]/.test(text)
  return '"'+(protect?"'":'')+text.replaceAll('"','""')+'"'
}

function exportPending(p,root='spk-belum-verif'){
  return exportStatus(p,root,'Belum Verif',['BELUMVERIF','BELUMVERIFIKASI'])
}

function exportBelumDed(p,root='spk-belum-ded'){
  return exportStatus(p,root,'Belum DED',['BELUMDED'])
}

async function exportStatus(p,root,label,statuses){
  const matches=[]
  const total=await scanList(p,cells=>{
    if(!statuses.includes(compact(cells[7])))return
    if(!cells[2])throw Error('Nomor SPK kosong pada baris '+label+'. Periksa daftar SIGAP.')
    matches.push(cells.slice(0,8))
  })
  // Publish only complete scans. Each run has its own folder, including an empty result.
  fs.mkdirSync(root,{recursive:true})
  const folder=fs.mkdtempSync(path.resolve(root,new Date().toISOString().replace(/[:.]/g,'-')+'-'))
  const header='\uFEFFID;Tanggal SPK;Nomor SPK;Pekerjaan;Lokasi;Pengawas Lapangan;Tanggal Verif;Status\r\n'
  fs.writeFileSync(path.join(folder,'daftar.csv'),header+matches.map(row=>row.map(csvCell).join(';')+'\r\n').join(''))
  fs.writeFileSync(path.join(folder,'nomor-spk.txt'),matches.map(row=>row[2]+'\r\n').join(''))
  console.log(total+' SPK diperiksa • '+matches.length+' '+label)
  console.log('Folder hasil • '+folder)
  return {total,listed:matches.length,folder}
}

module.exports={scanList,csvCell,exportPending,exportBelumDed}
