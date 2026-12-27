const {chromium}=require('playwright-core')
const fs=require('node:fs')
const url='https://www.gd121.cn/tq/tf/list.shtml'
function point(p){
 const num=(v,min,max)=>v!=null&&String(v).trim()!==''&&+v>=min&&+v<=max?+v:null
 const time=p.bjDatetime
 const lat=num(p.lat,-90,90),lon=num(p.lon,-180,180)
 if(!Number.isFinite(Date.parse(time?.replace(' ','T')+'+08:00'))||lat===null||lon===null)throw Error('Invalid observation')
 return {time,lat,lon,wind:num(p.windSpeed,0,150),speed:num(p.speed,0,250),direction:num(p.direction,0,360),rank:p.trank,pressure:num(p.pressure,800,1100)}
}
function normalize(id,tracks,meta){
 const group=tracks[id],source=['BCGZ','BABJ'].find(s=>group?.[s]?.obsList?.length)
 if(!source)throw Error('Missing path')
 const {obsList,fstList}=group[source],p=obsList[0]
 if(p.tsId!==id)throw Error('Wrong storm')
 const obs=obsList.map(point).sort((a,b)=>a.time.localeCompare(b.time))
 const forecast=(Array.isArray(fstList)?fstList:[]).filter(f=>f.bjDatetime>obs.at(-1).time).map(point).sort((a,b)=>a.time.localeCompare(b.time))
 return {name:p.tscName||meta?.tscName||'未命名',number:p.tcId||meta?.intlId||'',source,obs,forecast}
}
async function collect(){
 const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':'chrome'})
 try{
 const page=await browser.newPage({timezoneId:'Asia/Shanghai',locale:'zh-CN'})
 let active,latest,tracks={},failure
 const signals=new Set()
 await page.route('**/*',route=>['image','font','media'].includes(route.request().resourceType())?route.abort():route.continue())
 page.on('pageerror',e=>signals.add(e.name))
 page.on('response',r=>{
 const type=r.request().resourceType()
 if(['script','document'].includes(type)&&r.status()>=400)signals.add(type+' HTTP '+r.status())
 if(type==='document')signals.add('doc '+r.status())
 })
 page.on('requestfailed',r=>{if(r.resourceType()==='script')signals.add('script '+r.failure()?.errorText); if(r.url().includes('/tc-api/tc/'))failure=r.failure()?.errorText})
 page.on('response',async r=>{
 if(!r.url().startsWith('https://www.gd121.cn/tc-api/tc/'))return
 try{
 const {seq,status,data}=await r.json()
 signals.add(seq+' status '+status);if(status!==0)return
 if(seq==='tcAPI_009'&&Array.isArray(data))active=data
 if(seq==='tcAPI_007')latest=Object.values(data).flat().sort((a,b)=>String(b.startTime||'').localeCompare(a.startTime||''))[0]
 if(seq==='tcAPI_002')Object.assign(tracks,data)
 }catch{failure='Non-JSON '+new URL(r.url()).pathname+' HTTP '+r.status()}
 })
 await page.goto(url,{waitUntil:'commit',timeout:30000})
 for(let i=0;i<65;i++){
 await page.waitForTimeout(1000)
 if(failure&&!active&&i>12)throw Error(failure)
 if(!active)continue
 const ids=active.map(a=>typeof a==='string'?a:a.tsId||a.id)
 if(ids.length&&!ids.every(id=>tracks[id]))continue
 if(!ids.length&&!tracks[latest?.tsId]&&i<28)continue
 const storms=ids.map((id,i)=>normalize(id,tracks,active[i]))
 const history=!ids.length&&latest?.active===0&&tracks[latest.tsId]?normalize(latest.tsId,tracks,latest):null
 return {checked:new Date().toISOString(),storms,history}
 }
 const title=(await page.title()).replace(/[^a-zA-Z0-9\u4e00-\u9fff ]/g,'').slice(0,40)
 throw Error('Incomplete list or track: '+title+' '+[...signals].join(', '))
 }finally{await browser.close()}
}
async function main(){
 for(let attempt=1;attempt<=2;attempt++){
 try{
 const snapshot=await collect()
 fs.writeFileSync('data.json',JSON.stringify(snapshot))
 fs.writeFileSync('snapshot.js','window.snapshot='+JSON.stringify(snapshot))
 console.log(snapshot.checked,snapshot.storms.length,snapshot.history?.name)
 return
 }catch(e){console.error('::warning::'+e.message.split('\n')[0])}
 }
 if(process.env.GITHUB_ACTIONS){
 const previous=await fetch('https://zhuang-fang-yi.github.io/coastal-typhoon-watch/data.json',{signal:AbortSignal.timeout(15000)})
 if(previous.status===404){
 console.warn('::warning::First publication uses dated history only. Current storm state unknown.')
 fs.copyFileSync('bootstrap.json','data.json')
 return
 }
 }
 process.exitCode=1
}
main()
