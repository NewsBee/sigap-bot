'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const hash=b=>createHash('sha256').update(b).digest('hex')
function prepare(){
  for(const dir of ['input','review','skipped','completed','failed','logs'])fs.mkdirSync(dir,{recursive:true})
}
function load(file){
  const target=path.join('input',file)
  const stat=fs.lstatSync(target)
  if(!stat.isFile()||stat.size>20*1024*1024)throw Error('Harus berupa PDF biasa, maksimal 20 MB.')
  return fs.readFileSync(target)
}
async function queue(parse){
  const jobs=[]
  for(const file of fs.readdirSync('input').filter(f=>/\.pdf$/i.test(f)).sort()){
    const job={file}
    try{
      const bytes=load(file)
      job.hash=hash(bytes)
      job.doc=await parse(bytes)
    }catch(e){job.error=e.message}
    jobs.push(job)
  }
  for(const j of jobs)if(j.doc&&jobs.some(other=>other!==j&&other.doc?.spk===j.doc.spk)) j.error='SPK ganda dalam input. Pilih satu berkas yang benar.'
  return jobs
}
function verify(job){
  const bytes=load(job.file)
  if(hash(bytes)!==job.hash)throw Error('Isi berkas berubah setelah pembacaan.')
  return bytes
}
function finish(job,destination,reason){
  console.log('['+destination+'] '+job.file+' — '+reason)
  if(job.hash)verify(job)
  const src=path.join('input',job.file)
  if(!fs.lstatSync(src).isFile())throw Error('Jenis berkas tidak didukung.')
  let target=path.join(destination,job.file)
  if(fs.existsSync(target))target=path.join(destination,Date.now()+'-'+job.file)
  if(fs.existsSync(target))throw Error('File tujuan sudah ada.')
  fs.renameSync(src,target)
  fs.appendFileSync('logs/riwayat.jsonl',JSON.stringify({time:new Date().toISOString(),file:job.file,spk:job.doc?.spk,destination,reason})+'\n')
}
module.exports={prepare,queue,verify,finish}
