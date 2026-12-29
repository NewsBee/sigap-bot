'use strict'
const compact = s => String(s || '').toUpperCase().replace(/[‐‑–—]/g,'-').replace(/\s+/g,'')
const words = s => compact(s).replace(/JALAN/g,'JL').replace(/KOMPLE[KS]S?/g,'KOMP')
  .replace(/KOMPLEX/g,'KOMP').replace(/KOMPL(?=\.)/g,'KOMP')
  .replace(/[Ø⌀]/g,'').replace(/[.,()]/g,'')
function extractSPK(text) {
  const found = [...compact(text).matchAll(/\d{1,7}\/SPK[-A-Z0-9]*\/(?:[A-Z0-9-]+\/){0,3}[IVX]+-\d+\/20\d{2}(?!\d)/g)]
  const ids = [...new Set(found.map(m=>m[0]))]
  if (ids.length!==1) throw Error('Nomor SPK hilang atau lebih dari satu di surat.')
  return ids[0]
}
function match(rows,doc){
  const candidates=rows.filter(row=>row.some(cell=>compact(cell)===doc.spk))
  if(candidates.length!==1) throw Error(candidates.length?'Nomor SPK ganda di SIGAP.':'Nomor SPK tidak ditemukan.')
  const cells=candidates[0]
  for(const [key,title] of [['judul','Nama pekerjaan'],['lokasi','Lokasi']]){
    if(!doc[key] || !cells.some(cell=>words(cell)===words(doc[key]))) throw Error(title+' berbeda dari PDF.')
  }
  const states=cells.map(compact).filter(c=>['BELUMDED','BELUMVERIF','SUDAHVERIF','SUDAHDED','SELESAI','BELUMVERIFIKASI','SUDAHVERIFIKASI'].includes(c))
  if(states.length!==1) throw Error('Status SPK tidak dikenali.')
  return states[0]
}
function checkTotals(doc){
  let printed=0, calculated=0, missing=0
  const differences=[]
  for(const [key,rows] of Object.entries(doc.groups)){
    for(const row of rows){
      if(row.harga===null) missing++
      const line=Math.round(row.volume*(row.harga??0)*100)
      const amount=Math.round((row.jumlah??0)*100)
      if(line!==amount) differences.push(key+' '+row.uraian+' ('+money((line-amount)/100)+')')
      calculated+=line
      printed+=amount
    }
  }
  const subtotal=Math.round(doc.subtotal*100)
  const rounding=printed-subtotal
  // Compare integer cents. Allow at most one cent of printed rounding;
  // never change the source amounts or hide larger/missing-row differences.
  if(!printed||!Number.isFinite(rounding)||Math.abs(rounding)>1)throw Error('Jumlah nominal baris '+money(printed/100)+' tidak cocok dengan subtotal PDF '+money(doc.subtotal)+' (selisih '+money(rounding/100)+'; toleransi Rp0,01).')
  const roundingWarning=rounding?'Selisih pembulatan PDF '+money(rounding/100)+': jumlah nominal baris '+money(printed/100)+', subtotal tercetak '+money(doc.subtotal)+'. Angka asli tetap digunakan.':null
  return {differences,missing,calculated:calculated/100,delta:(calculated-subtotal)/100,roundingDelta:rounding/100,roundingWarning}
}
const money=n=>'Rp'+n.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})
function numberID(s) {
  let v=String(s).trim().replace(/^Rp\.?\s*/i,'').replace(/\s/g,'')
  if(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v)) v=v.replaceAll('.','')
  else if(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v=v.replaceAll(',','')
  return /^\d+([.,]\d+)?$/.test(v)?Number(v.replace(',','.')):NaN
}
module.exports={compact,words,extractSPK,match,checkTotals,money,numberID}
