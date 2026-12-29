// Run against the shipped static reader with Playwright. Never creates an account or posts.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{chromium}=require('playwright');
const assert=require('node:assert/strict');
const dir=path.resolve(__dirname,'../dist');
const overrides=process.env.CHEMY_READER_TEST_DIST;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');
 let file=path.resolve(dir,url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1)));
 if(!file.startsWith(dir+path.sep))return res.writeHead(403).end();
 if(overrides) {
   const staged=path.join(overrides,path.relative(dir,file));
   if(fs.existsSync(staged)) file=staged;
 }
 fs.readFile(file,(err,data)=>{if(err)return res.writeHead(404).end();res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(data);});
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const b=await chromium.launch({channel:process.env.CHEMY_BROWSER||'chrome',headless:true});
 const p=await b.newPage({viewport:{width:1440,height:950}});
 const result={questions:0,images:0,errors:[],missingGlyphs:[],desktop:[],narrow:[],mobile:[],wide:[],bad:[],sizes:[],totalGlyphs:0};
 try{
 p.on('pageerror',e=>result.errors.push(String(e)));
 await p.route('https://**/*',r=>r.abort());
 await p.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 await p.waitForFunction(()=>typeof ready!=='undefined'&&ready);
 const count=await p.evaluate(()=>{
   document.body.classList.remove('show-introduction');$('introduction').hidden=true;$('reading').hidden=false;
   observer?.disconnect();window.glyphs=new Set();return questions.length;
 });
 // Exercise a real lazily mounted answer, zoom, keyboard return and failed request.
 const smoke=await p.evaluate(()=>{
   const box=$('questions'),id='chemy39-4-9';
   const main=presentation[id].body;
   box.innerHTML=renderQuestion(byId.get(id));
   const record=byId.get('chemy33-12-4');
   return [
     // The original question PDF contained D/E/X labels but neither spectrum.
     presentation['chemy39-5-4'].body.includes('e39-p05-a04-02-7c3ecd819cef.webp'),
     !/e39-p05-q04-0[34]-/.test(presentation['chemy39-5-4'].body),
     presentation['chemy39-5-4'].body.includes('1-3-3-4</strong>'),
     // A missing PDF object can leave no broken URL. Check known omissions explicitly.
     presentation['chemy40-17-1'].answer.includes('assets/proofread/chemy40-17-1-'),
     (presentation['chemy40-1-5'].answer.match(/<table\b/g)||[]).length===2,
     (presentation['chemy38-24-7'].answer.match(/<img [^>]*src="assets\/proofread\/chemy38-24-7-/g)||[]).length===3,
     presentation['chemy33-17-5'].answer.includes('assets/proofread/chemy33-17-5-'),
     presentation['chemy39-4-3'].answer.includes('assets/proofread/chemy39-4-3-'),
     main.includes('assets/proofread/'),!record.title,
     htmlText(presentation['chemy33-1-3'].body).includes('画出 A、B、C'),
     htmlText(presentation['chemy33-17-8'].body).includes('来苏糖'),
     !!box.querySelector('.source-page[href*="#page="]'),
     !box.querySelector('details.answers .answer-content img'),
     presentation['chemy33-16-3'].body.includes('106-5-2'),
     !Object.values(presentation).some(row=>/加加加|𝜑𝜑|𝛥𝛥|�|\(cid:\d+\)|[\uE000-\uF8FF]/u.test(row.body+row.answer))
   ];
 });
 assert.deepEqual(smoke,Array(smoke.length).fill(true));
 await p.setViewportSize({width:375,height:810});
 await p.locator('#questions .answers summary').first().click();
 await p.locator('#questions .answer-content img').first().waitFor();
 const figure=p.locator('#questions img[src*="proofread"]').first();
 await figure.evaluate(img=>{img.loading='eager';return img.decode()});
 await figure.click();
 const viewer=p.locator('dialog.figure-viewer[open]');
 await viewer.waitFor();
 await viewer.locator('[data-larger]').click();
 assert.equal(await viewer.locator('[data-fit]').innerText(),'150%');
 await viewer.locator('[data-larger]').click();
 assert.ok(await viewer.locator('.figure-stage').evaluate(el=>el.scrollWidth>el.clientWidth));
 await viewer.locator('[data-fit]').click();
 assert.equal(await viewer.locator('[data-fit]').innerText(),'100%');
 assert.ok(await viewer.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await p.keyboard.press('Escape');
 await viewer.waitFor({state:'hidden'});
 await p.route('**/assets/proofread/**?simulate-failure=1',route=>route.abort());
 await figure.evaluate(img=>img.src+='?simulate-failure=1');
 await p.locator('.figure-error button').first().click();
 await p.locator('.figure-error').first().waitFor({state:'hidden'});
 await figure.evaluate(img=>img.decode());
 for(let off=0;off<count;off+=45){
  const part=await p.evaluate(async off=>{
   const list=questions.slice(off,off+45);
   for(const q of list) {
     if(!readerPages[q.id]?.every(page=>Number.isInteger(page)&&page>0)) throw Error('PDF link missing '+q.id);
   }
   list.forEach(q=>openAnswers.add(q.id));
   const box=$('questions');
   box.innerHTML=list.map(renderQuestion).join('');
   const pics=[...box.querySelectorAll('img')],bad=[],sizes=[];
   const canvas=document.createElement('canvas');
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   for(const n of box.querySelectorAll('.q-body,.answer-content,.q-title'))for(const c of n.textContent)if(!/\s/.test(c))glyphs.add(c);
   await Promise.all(pics.map(async img=>{
    img.loading='eager';
    try{await img.decode();if(!img.naturalWidth||!img.naturalHeight)throw Error('no dimensions');
      if(!img.closest('a')||!img.alt)throw Error('missing link or alternative text');
      const w=canvas.width=Math.min(img.naturalWidth,512),h=canvas.height=Math.min(img.naturalHeight,512);
      ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
      if(!ctx.getImageData(0,0,w,h).data.some(value=>value<200))throw Error('blank image');
   }
    catch(e){bad.push([img.closest('article').id,img.getAttribute('src'),String(e)]);}
    if(img.hasAttribute('width')&&(img.width<1||img.getAttribute('width')!=img.naturalWidth||img.getAttribute('height')!=img.naturalHeight)&&!img.src.endsWith('svg'))sizes.push([img.getAttribute('src'),img.naturalWidth,img.naturalHeight]);
   }));
   return {questions:list.length,images:pics.length,bad,sizes};
  },off);
  for(const k of ['questions','images'])result[k]+=part[k];
  for(const k of ['bad','sizes'])result[k].push(...part[k]);
  for(const [type,width] of [['desktop',1440],['mobile',375],['narrow',320]]){
   await p.setViewportSize({width,height:900});
   const out=await p.evaluate(()=>{
     const hidden=[],wide=[];
     for(const n of document.querySelectorAll('#questions .question')){
       for(const img of n.querySelectorAll('img')){
         const r=img.getBoundingClientRect(),parent=img.closest('figure')||img.parentElement;
         if(r.width<2||r.height<2||getComputedStyle(img).visibility==='hidden')hidden.push([n.id,img.getAttribute('src'),r.width,r.height]);
         if(parent.scrollWidth>parent.clientWidth+2)wide.push([n.id,img.getAttribute('src'),parent.scrollWidth,parent.clientWidth]);
       }
       for(const part of n.querySelectorAll('.q-body,.answer-content,.q-title')){
         if(part.scrollWidth>part.clientWidth+2)hidden.push([n.id,part.className,part.scrollWidth,part.clientWidth]);
       }
     }
     return {hidden,wide};
   });
   result[type].push(...out.hidden);
   result.wide.push(...out.wide.map(row=>[type,...row]));
  }
  if(off%450===0)console.log(result.questions,result.images,result.bad.length,result.mobile.length,result.wide.length);
 }
 const test=await p.evaluate(async()=>{
  await document.fonts.ready;
  const c=document.createElement('canvas');c.width=76;c.height=80;
  const g=c.getContext('2d',{willReadFrequently:true});g.font='44px '+getComputedStyle(document.querySelector('.q-body')).fontFamily;
  function draw(ch){g.clearRect(0,0,76,80);g.fillText(ch,12,54);return c.toDataURL();}
  const missing=new Set(['\u0378','\uFFFF','\u{10ffff}','\u{F0001}'].map(draw));
  return {totalGlyphs:glyphs.size,missingGlyphs:[...glyphs].filter(ch=>missing.has(draw(ch)))};
 });
 Object.assign(result,test);
 console.log(JSON.stringify({...result,...Object.fromEntries(['errors','desktop','mobile','narrow','wide','bad','sizes'].map(k=>[k,[result[k].length,result[k].slice(0,2)]]))}));
 fs.mkdirSync(path.resolve(__dirname,'../tmp'),{recursive:true});
 fs.writeFileSync(path.resolve(__dirname,'../tmp/reader-audit.json'),JSON.stringify(result));
 if(result.errors.length+result.bad.length+result.desktop.length+result.narrow.length+result.mobile.length+result.missingGlyphs.length+result.sizes.length+result.wide.length)process.exitCode=1;
 }finally{await b.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
