'use strict'
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const {chromium}=require('playwright')
const {SITE,menu,lookup,openForm}=require('../src/browser.cjs')
const {exportList}=require('../src/list-pdf.cjs')
const {exportPending,exportBelumDed}=require('../src/list-spk.cjs')
const fs=require('node:fs')
const os=require('node:os')
const listURL=SITE+'/instalatir/daftar_spk'
const doc={spk:'096/SPK-SWA/DIST/XI-406/2026',judul:'Perbaikan Pipa Bocor PVC Ø 50 MM',lokasi:'Jl. Contoh No. 1'}
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const record=(id,data=doc,status='Belum DED')=>[
  String(id),'18-11-2026',data.spk,data.judul,data.lokasi,'Pengawas','-',`<span class="badge">${status}</span>`,
  `<div class="dropdown"><button type="button" data-bs-toggle="dropdown"><i>…</i></button><ul class="dropdown-menu"><li>
    <form action="${SITE}/instalatir/tambah_ded" method="POST"><input type="hidden" name="id_hash" value="${escape(id)}">
    <a class="dropdown-item" onclick="this.closest('form').submit(); return false;">Input DED</a></form>
  </li></ul></div>`
]
let browser
before(async()=>{browser=await chromium.launch({headless:true})})
after(async()=>{await browser?.close()})
async function fixture(t,{data=[record(101)],respond,delay=0,options={}}={}){
  const page=await browser.newPage()
  t.after(()=>page.close())
  const requests=[],submitted=[]
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.pathname==='/jquery.js')return route.fulfill({path:require.resolve('jquery/dist/jquery.js'),contentType:'text/javascript'})
    if(url.pathname==='/datatables.js')return route.fulfill({path:require.resolve('datatables.net/js/jquery.dataTables.js'),contentType:'text/javascript'})
    if(url.pathname==='/sigap/instalatir/daftar_spk')return route.fulfill({path:path.join(__dirname,'fixtures/spk-list.html'),contentType:'text/html'})
    if(url.pathname==='/sigap/instalatir/tambah_ded'){
      submitted.push(route.request().postData())
      return route.fulfill({contentType:'text/html',body:'<form><input id="no_ded_instalatir"></form><table><tr><td>DED</td></tr></table>'})
    }
    if(url.pathname==='/sigap/instalatir/daftar_spk_list'){
      const params=new URLSearchParams(route.request().postData())
      requests.push(Object.fromEntries(params))
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
      const query=params.get('columns[2][search][value]')
      if(respond){
        const response=respond({params,query,requests,data})
        if(response)return route.fulfill(response)
      }
      const filtered=data.filter(r=>r[2].includes(query))
      const start=Number(params.get('start')),length=Number(params.get('length'))
      return route.fulfill({json:{draw:Number(params.get('draw')),recordsTotal:data.length,recordsFiltered:filtered.length,data:filtered.slice(start,start+length)}})
    }
    // No test request is allowed to reach the real SIGAP service.
    return route.abort()
  })
  await page.goto(listURL)
  await page.evaluate(options=>window.startTable(options),options)
  return {page,requests,submitted}
}

test('Empat filter: cari kolom nomor, hapus filter lama, baca kolom tersembunyi dan buka POST Input DED',async t=>{
  const {page,requests,submitted}=await fixture(t,{delay:150})
  await page.evaluate(()=>{
    for(const el of document.querySelectorAll('.search-input-text'))el.value='filter lama'
    window.jQuery('#myTable').DataTable().search('lama').columns().search('lama')
  })
  assert.equal(await menu(page,false),listURL)
  assert.equal(await lookup(page,doc,false),'BELUMDED')
  const request=requests.at(-1)
  assert.equal(request['columns[2][search][value]'],doc.spk)
  for(const col of [1,3,4])assert.equal(request[`columns[${col}][search][value]`],'')
  assert.equal(request['search[value]'],'')
  assert.equal(await page.locator('#tgl_spk').inputValue(),'')
  assert.equal(await page.locator('#myTable tbody tr td').nth(7).isVisible(),false)
  await openForm(page,doc,false)
  assert.deepEqual(submitted,['id_hash=101'])
})

test('Dropdown Input DED dengan ikon, indentasi dan baris baru dari HTML SIGAP',async t=>{
  const item=record(1000000001)
  item[8]=item[8].replace('>Input DED</a>',`>
    \t\t<i class="ri-pencil-fill align-bottom me-2 text-muted"></i> Input DED
    \t\t</a>`)
  const {page,submitted}=await fixture(t,{data:[item]})
  page.setDefaultTimeout(1500)
  await lookup(page,doc,false)
  await openForm(page,doc,false)
  assert.deepEqual(submitted,['id_hash=1000000001'])
})

test('Fallback akhiran memeriksa semua halaman dan kembali ke baris tepat',async t=>{
  const data=Array.from({length:5},(_,i)=>record(i+1,{...doc,spk:`0${i+10}/SPK-SWA/DIST/XI-406/2026`}))
  data.splice(2,0,record(101))
  const {page,requests}=await fixture(t,{data,respond:({params,query})=>query===doc.spk?{
    json:{draw:Number(params.get('draw')),recordsTotal:data.length,recordsFiltered:0,data:[]}
  }:null})
  assert.equal(await lookup(page,doc,false),'BELUMDED')
  assert.deepEqual(requests.filter(r=>r['columns[2][search][value]']==='XI-406/2026').map(r=>r.start),['0','2','4','2'])
  assert.equal(await page.locator('[data-sigap-bot=target] td').first().textContent(),'101')
})

test('Nomor SPK ganda pada halaman berbeda ditolak',async t=>{
  const {page,submitted}=await fixture(t,{data:[record(101),record(102),record(103)]})
  // One row per page ensures the duplicate is not present in the first draw.
  await page.evaluate(()=>window.jQuery('#myTable').DataTable().page.len(1))
  await assert.rejects(lookup(page,doc,false),/ganda/)
  assert.deepEqual(submitted,[])
})

test('Status sudah DED terbaca; pekerjaan atau lokasi tidak cocok ditolak',async t=>{
  const {page,submitted}=await fixture(t,{data:[record(101,doc,'Belum Verif')]})
  assert.equal(await lookup(page,doc,false),'BELUMVERIF')
  await assert.rejects(openForm(page,doc,false),/Status berubah/)
  for(const key of ['judul','lokasi'])await assert.rejects(lookup(page,{...doc,[key]:'berbeda'},false),/berbeda dari PDF/)
  assert.deepEqual(submitted,[])
})

test('Hasil kosong tetap mencoba akhiran; kegagalan Ajax tidak dianggap hasil kosong',async t=>{
  const empty=await fixture(t,{data:[]})
  await assert.rejects(lookup(empty.page,doc,false),/SPK tidak ditemukan/)
  assert.ok(empty.requests.some(r=>r['columns[2][search][value]']==='XI-406/2026'))
  const broken=await fixture(t,{respond:({query})=>query?{status:500,body:'Server error'}:null})
  await assert.rejects(lookup(broken.page,doc,false),/gagal/)
  assert.equal(broken.requests.filter(r=>r['columns[2][search][value]']).length,1)
})

test('ID form yang berbeda dan perubahan status setelah pencarian tidak dibuka',async t=>{
  const {page,submitted}=await fixture(t)
  await lookup(page,doc,false)
  await page.locator('[name=id_hash]').evaluate(el=>el.value='999')
  await assert.rejects(openForm(page,doc,false),/ID SPK/)
  await page.locator('#myTable .badge').evaluate(el=>el.textContent='Sudah DED')
  await assert.rejects(openForm(page,doc,false),/Status berubah/)
  assert.deepEqual(submitted,[])
})

test('Dua PDF antrean kembali ke daftar lalu mencari SPK masing-masing',async t=>{
  const other={...doc,spk:'100/SPK-SWA/DIST/XI-410/2026',lokasi:'Jl. Kedua'}
  const {page,submitted}=await fixture(t,{data:[record(101),record(102,other)]})
  for(const [i,item] of [doc,other].entries()){
    if(i){await page.goto(listURL);await page.evaluate(()=>window.startTable({}))}
    assert.equal(await lookup(page,item,false),'BELUMDED')
    await openForm(page,item,false)
  }
  assert.deepEqual(submitted,['id_hash=101','id_hash=102'])
})

test('Menu menuju daftar SPK meskipun sidebar disembunyikan',async t=>{
  const {page}=await fixture(t)
  await page.route(SITE+'/dashboard/dashboard',route=>route.fulfill({contentType:'text/html',body:`<a hidden href="${listURL}">Surat Perintah Kerja (SPK)</a>`}))
  await page.addInitScript(()=>window.addEventListener('load',()=>window.startTable?.({})))
  await page.goto(SITE+'/dashboard/dashboard')
  assert.equal(await menu(page,false),listURL)
  assert.equal(await lookup(page,doc,false),'BELUMDED')
})

test('Tunggu respons pencarian baru meskipun baris dari respons lama masih terlihat',async t=>{
  const {page}=await fixture(t,{delay:1200,respond:({query,params})=>query?{
    json:{draw:Number(params.get('draw')),recordsTotal:1,recordsFiltered:1,data:[record(101,doc,'Belum Verif')]}
  }:null})
  await page.locator('#myTable .badge').waitFor({state:'attached'})
  assert.equal(await page.locator('#myTable .badge').textContent(),'Belum DED')
  assert.equal(await lookup(page,doc,false),'BELUMVERIF')
})

test('Simulasi lokal tetap dapat mencari dan membuka formulir',async t=>{
  const page=await browser.newPage()
  t.after(()=>page.close())
  await page.route(/^https?:/,route=>route.abort())
  await page.goto(require('node:url').pathToFileURL(path.join(__dirname,'demo.html')).href)
  await page.evaluate(doc=>window.setup({...doc,groups:{A:[],B1:[]}}),doc)
  assert.equal(await lookup(page,doc,true),'BELUMDED')
  await openForm(page,doc,true)
})

const detailRecord=(id,status='Sudah Verif')=>{
  const item=record(id,{...doc,spk:String(id)+'/SPK-SWA/DIST/XI-401/2026'},status)
  item[8]=item[8].replace('</ul>','<li><span class="ajax-detail-ded" data-id="'+id+'"><a class="dropdown-item"><i></i> Detail DED </a></span></li></ul>')
  return item
}
async function detailFixture(t,data){
  const {page,submitted}=await fixture(t,{data})
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sigap-list-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  await page.evaluate(()=>{
    window.details=[]
    const modal=document.createElement('div')
    modal.hidden=true
    modal.innerHTML='<div class="modal-dialog"><div class="modal-header"><h5>Detail DED (Penawaran Teknis)</h5></div><div class="modal-body"></div><div class="modal-footer"><button type="button" data-bs-dismiss="modal">Close</button></div></div>'
    document.body.append(modal)
    modal.querySelector('button').onclick=()=>{modal.hidden=true}
    document.addEventListener('click',e=>{
      const link=e.target.closest('.ajax-detail-ded')
      if(!link)return
      const id=link.dataset.id
      window.details.push(id)
      link.closest('ul').classList.remove('show')
      modal.hidden=false
      setTimeout(()=>{
        const spk=(id==='107'?'999':id)+'/SPK-SWA/DIST/XI-401/2026'
        const src=id==='105'?'https://example.invalid/wrong.pdf':'/sigap/instalatir/preview_dokumen/'+(id==='104'?'102':id)+'.pdf'
        modal.querySelector('.modal-body').innerHTML='<table><tr><td>NO. SPK</td><td>:</td><td>'+spk+'</td></tr><tr><td>NO. DED</td><td>:</td><td>DED-'+id+'</td></tr></table>'+(id==='106'?'':'<iframe id="pdf-preview" src="'+src+'"></iframe>')
      },45)
    })
  })
  const downloads=[]
  const request={async get(url,options){
    downloads.push(url)
    const bytes=fs.readFileSync(path.join(__dirname,'../contoh/BOQ-Contoh-PE-Nisasi.pdf'))
    return {status:()=>200,body:async()=>bytes,dispose:async()=>{}}
  }}
  return {page,submitted,root,request,downloads}
}
test('Belum DED hanya mengekspor status yang tepat di seluruh halaman tanpa membuka formulir',async t=>{
  const data=[detailRecord(21,'Belum DED'),detailRecord(22,'Belum Verif'),detailRecord(23,'Sudah DED'),
    detailRecord(24,'Belum DED Ulang'),detailRecord(25,' BELUM   ded '),detailRecord(26)]
  const {page,root,submitted}=await detailFixture(t,data)
  const result=await exportBelumDed(page,root)
  assert.equal(result.total,6)
  assert.equal(result.listed,2)
  assert.deepEqual(await page.evaluate(()=>window.details),[])
  assert.deepEqual(submitted,[])
  const txt=fs.readFileSync(path.join(result.folder,'nomor-spk.txt'),'utf8')
  assert.deepEqual(txt.trim().split('\r\n'),[data[0][2],data[4][2]])
  const csv=fs.readFileSync(path.join(result.folder,'daftar.csv'),'utf8')
  assert.equal(csv.trim().split('\r\n').length,3)
  assert.doesNotMatch(csv.split('\r\n').slice(1).join('\n'),/Verif|Sudah|Ulang/i)
})

test('Daftar Belum Verif membaca semua halaman tanpa membuka detail atau mengirim formulir',async t=>{
  const data=[record(10),detailRecord(11,'Belum Verif'),detailRecord(12),detailRecord(13,'Sudah DED'),
    detailRecord(14,' BELUM   VERIFIKASI '),detailRecord(15,'Belum Verif Ulang')]
  data[1][4]='Jl. A; "B"'
  const {page,root,submitted}=await detailFixture(t,data)
  const result=await exportPending(page,root)
  assert.equal(result.total,6)
  assert.equal(result.listed,2)
  assert.deepEqual(await page.evaluate(()=>window.details),[])
  assert.deepEqual(submitted,[])
  assert.equal(fs.readFileSync(path.join(result.folder,'nomor-spk.txt'),'utf8'),data[1][2]+'\r\n'+data[4][2]+'\r\n')
  const csv=fs.readFileSync(path.join(result.folder,'daftar.csv'),'utf8')
  assert.match(csv,/"Jl. A; ""B""";"Pengawas";"-";"Belum Verif"/)
  assert.equal(csv.trim().split('\r\n').length,3)
  assert.doesNotMatch(csv,/Sudah|Belum DED|Ulang/)
})

test('Gangguan pada halaman ketiga diulang tanpa menggandakan atau melewatkan SPK',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sigap-retry-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const data=Array.from({length:7},(_,i)=>detailRecord(200+i,'Belum Verif'))
  let failed=false
  const {page,requests}=await fixture(t,{data,respond:({params})=>{
    if(!failed&&params.get('start')==='4'){
      failed=true
      return {status:503,body:'Service unavailable'}
    }
  }})
  const result=await exportPending(page,root)
  assert.deepEqual(requests.filter(r=>r.start!=='0').map(r=>r.start),['2','4','4','6'])
  assert.deepEqual(fs.readFileSync(path.join(result.folder,'nomor-spk.txt'),'utf8').trim().split('\r\n'),data.map(r=>r[2]))
})

test('Halaman login dari server menghentikan ekspor tanpa mencoba berulang atau menulis hasil parsial',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sigap-login-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const {page,requests}=await fixture(t,{data:[record(1),record(2),record(3)],respond:({params})=>
    params.get('start')==='2'?{contentType:'text/html',body:'<input type="password">'}:null})
  await assert.rejects(exportPending(page,root),/Halaman 2.*HTTP 200.*login ulang/)
  assert.equal(requests.filter(r=>r.start==='2').length,1)
  assert.deepEqual(fs.readdirSync(root),[])
})

test('Daftar Belum Verif kosong tetap menghasilkan laporan dan ID ganda tidak menghasilkan ekspor parsial',async t=>{
  const {root,page}=await detailFixture(t,[detailRecord(1)])
  const result=await exportPending(page,root)
  assert.equal(result.listed,0)
  assert.equal(fs.readFileSync(path.join(result.folder,'nomor-spk.txt'),'utf8'),'')
  assert.equal(fs.readFileSync(path.join(result.folder,'daftar.csv'),'utf8').trim().split('\n').length,1)
  const duplicate=await fixture(t,{data:[record(1,doc,'Belum Verif'),record(2),record(1)]})
  await assert.rejects(exportPending(duplicate.page,root),/berulang/)
  assert.equal(fs.readdirSync(root).length,1)
})

test('Daftar PDF lintas halaman mencocokkan SPK, menunggu modal baru dan menyimpan tautan unik',async t=>{
  const data=[record(100),detailRecord(101,'Belum Verif'),detailRecord(102),detailRecord(103,'Sudah Verifikasi'),detailRecord(104),detailRecord(105)]
  data[2][3]='=RUMUS(); "uji"'
  const {page,submitted,root,request,downloads}=await detailFixture(t,data)
  const result=await exportList(page,root,{timeout:1500,request})
  assert.deepEqual(await page.evaluate(()=>window.details),['102','103','104','105'])
  assert.deepEqual(submitted,[])
  assert.equal(result.total,6)
  assert.equal(result.listed,3)
  assert.equal(result.errors,1)
  assert.equal(result.downloaded,2)
  assert.equal(result.failed,0)
  assert.equal(downloads.length,2)
  const files=fs.readdirSync(path.join(result.folder,'pdf'))
  assert.equal(files.length,2)
  assert.ok(files.every(file=>file.endsWith('.pdf')&&!/[<>:"/\\|?*]/.test(file)))
  const csv=fs.readFileSync(path.join(result.folder,'daftar.csv'),'utf8')
  assert.equal(csv.split('pdf/'+files[0]).length-1,2)
  assert.match(csv,/"'=RUMUS\(\); ""uji"""/)
  assert.match(csv,/103\/SPK.*DED-103.*103\.pdf/)
  assert.match(csv,/104\/SPK.*DED-104.*102\.pdf/)
  assert.match(csv,/105\/SPK.*di luar folder/)
  assert.ok(!csv.includes('example.invalid'))
  assert.deepEqual(fs.readFileSync(path.join(result.folder,'tautan.txt'),'utf8').trim().split('\r\n'),
    ['102','103'].map(id=>SITE+'/instalatir/preview_dokumen/'+id+'.pdf'))
})
test('PDF hilang, modal SPK salah, dan menu tanpa Detail DED dicatat lalu lanjut',async t=>{
  const {page,root,submitted,request}=await detailFixture(t,[detailRecord(106),detailRecord(107),record(108,doc,'Sudah Verif'),detailRecord(109)])
  const result=await exportList(page,root,{timeout:800,request})
  assert.equal(result.errors,3)
  assert.equal(result.listed,1)
  assert.deepEqual(submitted,[])
  assert.equal(fs.readFileSync(path.join(result.folder,'tautan.txt'),'utf8').trim(),SITE+'/instalatir/preview_dokumen/109.pdf')
})

test('CSV lama dapat diunduh langsung, respons login dan PDF rusak tidak disimpan',async t=>{
  const {page,root,request}=await detailFixture(t,[])
  const csv=path.join(root,'lama.csv')
  const header='ID;Tanggal SPK;Nomor SPK;Nomor DED;Pekerjaan;Lokasi;Tanggal Verif;Status;URL PDF;Kendala'
  fs.writeFileSync(csv,[header,...[1,2,3,4].map(i=>'"'+i+'";"";"SPK/'+i+'";"";"A; ""B""";"Jl. A/B";"";"Sudah Verif";"'+SITE+'/instalatir/preview_dokumen/'+i+'.pdf";""')].join('\r\n'))
  const valid=request.get
  request.get=async(url,options)=>{
    const response=await valid(url,options)
    if(url.endsWith('/1.pdf'))response.status=()=>302
    if(url.endsWith('/2.pdf'))response.body=async()=>Buffer.from('<html>Login</html>')
    if(url.endsWith('/3.pdf'))response.body=async()=>Buffer.from('%PDF-1.4\ninvalid\n%%EOF')
    return response
  }
  const result=await exportList(page,root,{csv,request})
  assert.equal(result.failed,3)
  assert.equal(result.downloaded,1)
  assert.deepEqual(fs.readdirSync(path.join(result.folder,'pdf')),['004 - SPK-4 - Jl. A-B.pdf'])
  const output=fs.readFileSync(path.join(result.folder,'daftar.csv'),'utf8')
  assert.match(output,/HTTP 302/)
  assert.match(output,/bukan PDF lengkap/)
  assert.match(output,/tidak dapat dibuka/)
  assert.match(output,/pdf\/004 - SPK-4/)
  assert.equal(fs.readFileSync(path.join(result.folder,'tautan.txt'),'utf8').trim().split('\r\n').length,4)
  assert.deepEqual(await page.evaluate(()=>window.details),[])
})
