const {extractSPK,checkTotals,words}=require('./rules.cjs')
const pdf=require('pdfjs-dist/legacy/build/pdf.mjs')
// Keep a printed dash distinct from an absent field or a malformed amount.
const num=s=>/^[–—−-]$/.test(s)?null:/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(s)?Number(s.replaceAll('.','').replace(',','.')):NaN
function amounts(s,group){
  // A label or a specification can contain numbers. Read only the three
  // rightmost values, in print order, even if PDF.js combined two tokens.
  const values=s.trim().split(/\s+/).slice(-3)
  const [volume,harga,jumlah]=values.map(num)
  if(!Number.isFinite(volume)||[harga,jumlah].some(v=>v!==null&&!Number.isFinite(v))||
    (harga===null)!==(jumlah===null))throw Error('Periksa volume, harga, dan jumlah di '+group+' • '+s)
  return {volume,harga,jumlah}
}
function lastAmount(s){
  return num(s.trim().split(/\s+/).at(-1))
}
function itemColumns(r,group,s){
 const original=group==='A'?/^\d+\.?$/.test(r(60,80)):r(135,155)==='-'
 if(original)return {uraian:r(80,240).replace(/^- /,''),diameter:r(240,280).replace(/^Ø/,''),spesifikasi:r(280,335),satuan:r(335,380)}
 // Some BOQs indent section C differently and place diameter/material in
 // the description cell. Read its text in printed order, ending at the unit.
 const tokens=s.replace(group==='A'?/^\d+\.?\s+/:/^[-–—]\s*/,'').trim().split(/\s+/)
 const satuan=tokens.at(-4),description=tokens.slice(0,-4).join(' ')
 const size=description.match(/^(.*?)\s+[Ø⌀]\s*(.+)$/)
 let uraian=description,diameter='',spesifikasi=''
 if(size){
  uraian=size[1];diameter=size[2]
  const material=diameter.match(/^(.+?)\s+((?:PVC|HDPE|PE|CI\/MJ|GI|PPR|STEEL))$/i)
  if(material){diameter=material[1];spesifikasi=material[2]}
 }
 return {uraian,diameter,spesifikasi,satuan}
}

// Some templates repeat the previous number in the heading. Only correct it
// when both the work description and the closing subtotal identify the group.
function closeBlock(block,footer,groups){
 const [,letter,index,value]=footer
 const key=letter.toUpperCase()+index
 const labels={1:/^Pengadaan Pipa/i,2:/^Pekerjaan Galian/i,
   3:/^Pekerjaan Pemasangan Ac+es+ories Pipa/i,4:/^Pekerjaan Pembongkaran/i}
 const amount=num(value)
 if(block.letter!==key[0]||!block.rows.length||groups[key]?.length||Number.isNaN(amount)||
    (block.index!==index&&!labels[index].test(block.title)))
   throw Error('Periksa judul dan subtotal '+key+' pada BOQ.')
 const parsed=block.rows.map(r=>{
   let line=r()
   // Only accept two omitted monetary cells for unpriced procurement with a printed dash subtotal.
   if(index==='1'&&amount===null&&/^Pengadaan Pipa/i.test(block.title)&&
      /^\d+,\d+$/.test(r(380,425))&&!r(425)&&r(330,380))line+=' - -'
   return readItem(r,key,line)
 })
 const sum=parsed.reduce((total,row)=>total+Math.round((row.jumlah??0)*100),0)
 if(Math.abs(sum-Math.round((amount??0)*100))>1)throw Error('Jumlah nominal baris berbeda dari subtotal '+key+'.')
 groups[key]=parsed
 return block.index===index?null:'Nomor judul '+letter+block.index+' dibaca sebagai '+key+' sesuai uraian dan subtotal.'
}
function readItem(r,group,line){
 const row={...itemColumns(r,group,line),...amounts(line,group)}
 if(!row.uraian||!row.satuan)throw Error('Uraian atau satuan tidak terbaca di '+group+' • '+line)
 return row
}
async function lines(page){
 const rows=[]
 for(const item of (await page.getTextContent()).items){
  const s=item.str.trim(),[x,y]=item.transform.slice(4)
  if(!s)continue
  let row=rows.find(r=>Math.abs(r.y-y)<2)
  if(!row)rows.push(row={y,c:[]})
  row.c.push({s,x})
 }
 // Map the left-hand descriptive columns onto the original form scale.
 // Prices and quantities are decoded independently of this transformation.
 const cells=rows.flatMap(r=>r.c)
 const left=cells.find(i=>/^NO\.?$/i.test(i.s))?.x
 const right=cells.find(i=>/^JUMLAH BIAYA\.?$/i.test(i.s))?.x
 if(Number.isFinite(left)&&right>left){
   for(const item of cells)item.x=28.92+(item.x-left)*(507.08-28.92)/(right-left)
 }
 return rows.sort((a,b)=>b.y-a.y).map(({c})=>{
  c.sort((a,b)=>a.x-b.x)
  return (lo=0,hi=Infinity)=>c.filter(i=>i.x>=lo&&i.x<hi).map(i=>i.s).join(' ')
 })
}
function jsonGroupKey(item){
 const letter=String(item?.bagian||'').match(/^([A-Z])\.?(?:\s|$)/)?.[1]
 if(!letter)throw Error('Bagian pada autoinput.json tidak dikenali: '+(item?.uraian||''))
 if(letter==='A')return 'A'
 const sub=String(item?.judul||'').match(/^([1-4])\.?(?:\s|$)/)?.[1]
 if(!sub)throw Error('Subbagian pada autoinput.json tidak dikenali: '+(item?.uraian||''))
 return letter+sub
}
function parseExactNumber(v){
 if(typeof v==='number')return Number.isFinite(v)&&v>=0?v:NaN
 if(typeof v!=='string'||!v.trim())return NaN
 const n=Number(v)
 return Number.isFinite(n)&&n>=0?n:NaN
}
function applyAutoinput(groups,payload){
 if(payload?.schema_version!==1||!Array.isArray(payload.items))
  throw Error('Format autoinput.json tidak dikenali.')
 const byGroup={}
 for(const item of payload.items){
  const key=jsonGroupKey(item)
  ;(byGroup[key]??=[]).push(item)
 }
 const allKeys=new Set([...Object.keys(groups),...Object.keys(byGroup)])
 for(const key of allKeys){
  const pdfRows=groups[key]||[],jsonRows=byGroup[key]||[]
  if(pdfRows.length!==jsonRows.length)
   throw Error(`Jumlah baris ${key} berbeda: PDF ${pdfRows.length} vs autoinput.json ${jsonRows.length}.`)
  for(let i=0;i<pdfRows.length;i++){
   const row=pdfRows[i],src=jsonRows[i]
   const expectedLabel=words([row.uraian,row.diameter,row.spesifikasi].filter(Boolean).join(' '))
   if(words(src.satuan)!==words(row.satuan)||words(src.uraian)!==expectedLabel)
    throw Error(`Baris ${key} #${i+1} tidak cocok: "${row.uraian}" vs "${src.uraian}".`)
   const volume=parseExactNumber(src.volume),harga=parseExactNumber(src.harga)
   if(!Number.isFinite(volume)||!Number.isFinite(harga))
    throw Error(`Angka autoinput.json tidak valid di ${key} #${i+1}.`)
   row.volume=volume
   // Keep printed strip (-) items as null when JSON stores free price 0.
   row.harga=(row.harga===null&&harga===0)?null:harga
  }
 }
}
module.exports=async bytes=>{
 const doc=await pdf.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:pdf.VerbosityLevel.ERRORS}).promise
 try{
 let letter,table,tableIdentity
 const tablePages=[]
 for(let n=doc.numPages;n>0&&(!letter||!table);n--){
  const rows=await lines(await doc.getPage(n)),str=rows.map(r=>r()).join('\n')
  // Collect consecutive BOQ pages backwards, then parse in printed order.
  // Repeated headings must identify the same job and location on every page.
  const job=str.match(/^PEKERJAAN\s*:\s*(.+)$/im)?.[1]
  const location=str.match(/^LOKASI\s*:\s*(.+)$/im)?.[1]
  const isBOQ=job&&location&&/URAIAN PEKERJAAN/i.test(str)&&/JUMLAH BIAYA/i.test(str)
  if(!table&&(tablePages.length||(isBOQ&&/^DIBULATKAN/im.test(str)))){
   if(!isBOQ)throw Error('Halaman lanjutan BOQ tidak lengkap atau tidak dikenali.')
   const identity=JSON.stringify([words(job),words(location)])
   if(tableIdentity&&identity!==tableIdentity)throw Error('Nama pekerjaan atau lokasi berbeda antarhalaman BOQ.')
   if(tablePages.length&&/^DIBULATKAN/im.test(str))throw Error('Awal BOQ tidak ditemukan sebelum tabel lain.')
   tableIdentity=identity
   tablePages.unshift(rows)
   if(/^A\.?\s+PEKERJAAN PERSIAPAN/im.test(str))table=tablePages.flat()
  }
  if(!letter&&/^Nomor\s*:/im.test(str)&&/Perihal/i.test(str))letter=str
 }
 if(!letter||!table)throw Error('Surat atau tabel tidak ditemukan. Periksa format PDF teks.')
 const spk=extractSPK(letter)
 const nomor=letter.match(/^Nomor\s*:\s*(\S+)/im)?.[1]
 const date=letter.match(/Pontianak,\s*(\d+)\s+(\w+)\s+(\d{4})/i)
 const month='januari februari maret april mei juni juli agustus september oktober november desember'.split(' ').indexOf(date?.[2].toLowerCase())+1
 if(!nomor||!month)throw Error('Nomor atau tanggal tidak terbaca')
 const tanggal=date[3]+'-'+String(month).padStart(2,'0')+'-'+date[1].padStart(2,'0')
 const titles={}
 const groups={A:[],B1:[],B2:[],B3:[],B4:[]}
 const warnings=[]
 let g,total,subtotal,judul,lokasi,block
 for(const r of table){
  const s=r()
  if(/^PEKERJAAN\s*:/.test(s))judul=s.replace(/^PEKERJAAN\s*:\s*/,'')
  if(/^LOKASI\s*:/.test(s))lokasi=s.replace(/^LOKASI\s*:\s*/,'')
  const heading=s.match(/^([B-Z])\.\s*([1-4])\.?\s+(.+)$/)
  const footer=s.match(/^Sub\s*Total\s+([B-Z])\.\s*([1-4])\s+(\S+)$/i)
  if(block&&footer){
    const warning=closeBlock(block,footer,groups)
    if(warning)warnings.push(warning)
    block=null
    continue
  }
  if(heading){
    if(block||g?.[0]!==heading[1]||!titles[heading[1]])throw Error('Judul atau subtotal subbagian BOQ tidak lengkap.')
    g=heading[1]
    block={letter:g,index:heading[2],title:heading[3],rows:[]}
    continue
  }
  if(block){
    if(/^[-–—]\s*\S/.test(s))block.rows.push(r)
    else if(/^(?:[A-Z]\.?\s+|[1-4]\.?\s+|Sub\s*Total|TOTAL BIAYA|DIBULATKAN)/i.test(s))
      throw Error('Subtotal subbagian BOQ tidak ditemukan.')
    continue
  }
  const section=s.match(/^([A-Z])\.?\s+(.+)$/)
  if(section){
    g=section[1].toUpperCase()
    if(g!=='A'){
      titles[g]=section[2]
      for(let i=1;i<=4;i++)groups[g+i]??=[]
    }
    continue
  }
  const sub=s.match(/^([1-4])\.?\s+(.+)$/)
  if(g!=='A'&&sub){
    if(!g||g==='A') throw Error('Judul kelompok pipa tidak ditemukan.')
    g=g[0]+sub[1]
    groups[g]??=[]
    continue
  }
  const item=/^[-–—]\s*\S/.test(s)
  if(item&&!/^[B-Z][1-4]$/.test(g))throw Error('Subbagian tabel tidak dikenali.')
  if(/^DIBULATKAN/.test(s))total=lastAmount(s)
  if(/KESELURUHAN/.test(s)||/^TOTAL BIAYA\s*[-–—]\s*\(\s*A(?:\s*\+\s*[B-Z])+\s*\)/i.test(s))subtotal=lastAmount(s)
  if(!g||!(g==='A'?/^\d+\.?\s+/.test(s):item))continue
  groups[g].push(readItem(r,g,s))
 }
 if(block)throw Error('Subtotal subbagian BOQ tidak ditemukan.')
 const all=Object.values(groups).flat()
 if(!all.length||!total||!subtotal)throw Error('Baris, subtotal, atau total BOQ tidak terbaca. Cek template.')
 if(!judul||!lokasi||!Number.isFinite(Date.parse(tanggal))||new Date(tanggal).toISOString().slice(0,10)!==tanggal) throw Error('Identitas atau tanggal tidak valid.')
 if(all.some(x=>x.volume<0||x.harga<0||(x.harga===null)!==(x.jumlah===null))) throw Error('Volume atau nominal perlu diperiksa.')
 const attachments=await doc.getAttachments()
 const rawJson=attachments?.['autoinput.json']?.content
 let rawSource='pdf-text'
 if(rawJson){
  let payload
  try{payload=JSON.parse(Buffer.from(rawJson).toString('utf8'))}
  catch{throw Error('Lampiran autoinput.json di dalam PDF tidak dapat dibaca.')}
  applyAutoinput(groups,payload)
  rawSource='autoinput.json'
 }
 const result={spk,nomor,tanggal,judul,lokasi,groups,titles,total,subtotal,rawSource}
 return {...result,audit:{...checkTotals(result),warnings}}
 }finally{await doc.destroy()}
}
