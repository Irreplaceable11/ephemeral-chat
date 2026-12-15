const $=s=>document.querySelector(s), app=document.createElement('div'), modal=document.createElement('dialog'), toast=document.createElement('div');
document.body.append(app,modal,toast);app.id='app';toast.id='toast';toast.setAttribute('role','status');modal.setAttribute('aria-labelledby','heading');
const theme=document.body.className;
document.addEventListener('keydown',()=>document.body.classList.add('keys'),true);
document.addEventListener('pointerdown',()=>document.body.classList.remove('keys'),true);
const icons={help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.8q-1 .4-1 2.2m0 3v.1',arrow:'M4 12h16m-7-7 7 7-7 7',lock:'M6 10h12q2 0 2 2v8H4v-8q0-2 2-2M8 10V7a4 4 0 0 1 8 0v3m-4 4v2',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',users:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1m0-16q6 4 0 8m2 3q3 1 3 5',shield:'M12 2 4 5v7q0 6 8 10 8-4 8-10V5zM8.5 12l2.5 2.5 5-5',close:'M5 5l14 14M19 5 5 19',copy:'M9 9h12v12H9zM5 15H3V3h12v2',qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4m-7-1v1m7-7v.1',eye:'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',hide:'M2 2l20 20M3 10l-1 2q5 8 12 7m7-5 1-2q-5-8-12-7',file:'M20 11 11 20a6 6 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2 2 0 0 1-3-3l8-8',photo:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M17 8h.1',send:'M3 3l18 9-18 9 3-9zm3 9h15',more:'M4 12h.1m7.9 0h.1m7.9 0h.1',exit:'M10 4H3v16h7m-1-8h12m-5-5 5 5-5 5',chat:'M21 11a9 8 0 0 1-9 8l-4-.6L3 21l1-6a9 8 0 1 1 17-4ZM9 11h6'};
icons.check='M4 12l5 5L20 6';icons.download='M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5';
const icon=k=>`<svg aria-hidden="true" class="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${k==='more'?3:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[k]}"/></svg>`;
const btn=(action,label,glyph,cls='')=>`<button class="${cls}" data-act="${action}">${glyph?icon(glyph):''}${label}</button>`;
const tool=(action,label,glyph)=>`<button class="tool" aria-label="${label}" title="${label}" data-act="${action}">${icon(glyph)}</button>`;
const logo=`<div class="brand od-row"><svg width="42" height="40" viewBox="0 0 44 42" aria-hidden="true"><path fill="currentColor" d="M3 16a16 14 0 1 1 16 14l-6-1-9 5 2-10Q3 21 3 16"/><path fill="var(--logo)" stroke="var(--paper)" stroke-width="2.4" d="M15 25a13.5 12 0 1 1 25 6l1 8-8-3a13 12 0 0 1-18-11Z"/><path d="M24 25q4 5 9 0" fill="none" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round"/></svg>片语</div>`;
const facts=`<div class="facts od-cluster"><span>${icon('shield')}端到端加密</span><span>${icon('users')}仅限两人</span><span>${icon('clock')}30 分钟</span></div>`;
const start=btn('create',`创建临时聊天 ${icon('arrow')}`,'','primary create');
const foot=`<footer>本地演示 · 不会建立真实加密连接${btn('privacy','隐私与安全')}</footer>`;
let phase='home',deadline=0,invite='',offline=false,retry=0,urls=[],notice,reason,round=0;
let copyTimer;
function say(text){toast.textContent=text;toast.classList.add('visible');clearTimeout(notice);notice=setTimeout(()=>toast.classList.remove('visible'),2600)}
function pop(title,content){
 modal.innerHTML=`<div class="bar"><h2 id="heading">${title}</h2>${tool('close','关闭','close')}</div>${content}`;
 modal.showModal();modal.scrollTop=0;
 modal.querySelector('.outline[data-act=close]')?.focus();
}
// QR version 2-L, byte mode, fixed mask 0 for short local invitation URLs.
function qr(text){
 const bits=(n,k)=>n.toString(2).padStart(k,'0');let stream='0100'+bits(text.length,8)+Array.from(text,c=>bits(c.charCodeAt(0),8)).join('')+'0000';
 const data=stream.match(/.{8}/g).map(x=>parseInt(x,2));for(let i=0;data.length<34;i++)data.push(i%2?17:236);
 function mul(a,b){let r=0;while(b){if(b&1)r^=a;a=(a<<1)^((a&128)?285:0);b>>=1}return r}
 let ecc=Array(10).fill(0);for(const n of data){let m=n^ecc.shift();ecc.push(0);ecc=ecc.map((v,i)=>v^mul(m,[216,194,159,111,199,94,95,113,157,193][i]))}
 stream=data.concat(ecc).map(v=>bits(v,8)).join('');const a=Array.from({length:25},()=>Array(25).fill(null));
 for(let i=0;i<25;i++)a[i][6]=a[6][i]=!(i%2);
 for(const [x,y,r] of [[3,3,4],[21,3,4],[3,21,4],[18,18,2]])for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)if(a[y+j]&&x+i>=0&&x+i<25){const d=Math.max(Math.abs(i),Math.abs(j));a[y+j][x+i]=r===4?d!==2&&d!==4:d!==1}
 for(let i=0;i<15;i++){const b=(0x77c4>>i)&1;if(i<8){a[i<6?i:i+1][8]=b;a[8][24-i]=b}else{a[8][i===8?7:14-i]=b;a[10+i][8]=b}}a[17][8]=1;
 let p=0,up=true;for(let x=24;x>0;x-=2){if(x===6)x--;for(let i=0;i<25;i++){let y=up?24-i:i;for(let j=x;j>=x-1;j--)if(a[y][j]===null)a[y][j]=(Number(stream[p++]||0)^+((y+j)%2===0))}up=!up}
 return `<svg role="img" aria-label="演示邀请二维码" class="code" viewBox="-4 -4 33 33" shape-rendering="crispEdges"><path d="${a.map((row,y)=>row.map((v,x)=>v?`M${x} ${y}h1v1h-1z`:'').join('')).join('')}"/></svg>`
}
function render(){
 clearTimeout(copyTimer);toast.classList.remove('visible');
 const live=['wait','chat'].includes(phase),waiting=phase==='wait';
 app.className=phase;
 const header=`<header class="bar">${logo}${live?`<div class="od-row"><time></time>${tool('details','会话详情','more')}${btn('exit','结束','','danger')}</div>`:btn('help','使用说明','help','help')}</header>`;
 const side=`<aside class="od-stack"><h2>会话详情</h2>${facts}<p>${waiting?'邀请仅可使用一次。':'邀请已失效。'}刷新或关闭页面将丢失本次会话。</p>${waiting?qr(invite):btn('details','连接管理','shield')}</aside>`;
 const waitingView=`<section class="center invite"><div class="stamp">${icon('users')}</div><h1>等待对方加入</h1><p>请将一次性链接私发给一位朋友。</p><label for="url">邀请链接 · 仅供演示</label><div class="od-row link"><input class="od-fill" readonly type="password" id="url" value="${invite}">${tool('eye','显示链接','eye')}</div><div class="od-row actions">${btn('copy','复制链接','copy','primary od-fill')}${btn('qr','二维码','qr','outline')}</div>${btn('join','模拟对方加入'+icon('arrow'),'','text')}</section>`;
 const chat=`<section class="conversation od-screen"><div class="bar sub"><strong class="od-row">${icon('chat')}双人聊天</strong>${btn('details','已连接','shield','status')}</div><div class="od-scroll" id="log" role="log" aria-label="聊天记录" tabindex="0"><small>本地演示 · 对方已加入，邀请已失效</small></div><div class="composer"><label for="msg">消息<span>Enter 发送 · Shift + Enter 换行</span></label><textarea rows="2" id="msg" placeholder="输入消息…"></textarea><div class="od-row">${tool('photo','发送图片','photo')}${tool('file','发送文件','file')}<input hidden type="file" id="upload">${btn('send','发送','send','primary')}</div></div></section>`;
 const end=`<section class="center"><div class="stamp">${icon('lock')}</div><h1>${reason}</h1><p>本页的消息和附件已清除，无法恢复。</p>${btn('create','新建临时聊天','chat','primary')}${btn('home','返回首页','','text')}</section>`;
 app.innerHTML=header+(!live?`${phase==='home'?$('#landing').innerHTML:end}${foot}`:`<main class="room">${theme==='desk'?side:''}${waiting?waitingView:chat}</main>`);
 if(live)tick();if(phase==='chat'){
  $('#upload').onchange=e=>attach(e.target.files[0]);$('#msg').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();send(true)}};
  $('#msg').onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files[0])}};
  $('#msg').oninput=()=>{$('[data-act=send]').disabled=offline||!$('#msg').value.trim()};$('#msg').oninput();
  if(matchMedia('(pointer:fine)').matches||document.body.classList.contains('keys'))$('#msg').focus();
  message('我进来了，可以开始聊了。',false)
 }
}
function finish(title){modal.close();round++;deadline=retry=0;offline=false;invite='';urls.forEach(x=>URL.revokeObjectURL(x));urls=[];reason=title;phase='ended';toast.textContent='';render();$('.primary').focus()}
function tick(){if(!deadline)return;const s=Math.ceil((deadline-Date.now())/1000);if(s<=0)return finish(phase==='wait'?'邀请已过期':'会话已到时');$('time').textContent=(phase==='wait'?'邀请 ':'剩余 ')+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');$('time').classList.toggle('danger',s<=60);if(retry&&Date.now()>=retry)connection(false)}
function connection(lost){
 offline=lost;retry=lost?Date.now()+8000:0;
 const b=$('.status');b.dataset.act=lost?'retry':'details';b.innerHTML=lost?'断线 · 立即重连':icon('shield')+'已连接';b.classList.toggle('danger',lost);
 const action=modal.querySelector('[data-act=retry],[data-act=disconnect]');
 if(action){action.dataset.act=lost?'retry':'disconnect';action.textContent=lost?'立即重连':'模拟连接中断'}
 $('#msg').placeholder=lost?'可继续输入，重连后发送':'输入消息…';$('#msg').oninput();
 for(const tool of document.querySelectorAll('.composer .tool'))tool.disabled=lost;
 say(lost?'连接中断，8 秒后自动重连':'已重新连接');
}
function message(value,mine=true,instant=false){
 const log=$('#log'),row=document.createElement('div'),bubble=document.createElement('div'),meta=document.createElement('small');
 row.className=mine?'mine':'peer';if(instant)row.classList.add('instant');bubble.className='bubble';
 if(typeof value==='string')bubble.textContent=value;else bubble.append(value);
 if(mine)meta.innerHTML=icon('check');
 meta.append((mine?'已送达':'对方')+' · '+new Date().toTimeString().slice(0,5));
 row.append(bubble,meta);log.append(row);log.scrollTop=log.scrollHeight;
}
function send(instant){
 const t=$('#msg');if(!t.value.trim())return;
 if(offline)return say('草稿已保留，请重连后发送');
 message(t.value.trim(),true,instant);t.value='';t.oninput();t.focus({preventScroll:true});
}
function attach(f){
 if(!f||phase!=='chat'||modal.open)return;
 if(offline)return say('连接已断开，请重连后发送');
 const image=f.type.startsWith('image/'),max=image?10:25;
 if(f.size>max*1048576)return say(`请选择不超过 ${max} MiB 的${image?'图片':'文件'}`);
 const a=document.createElement('a');a.download=f.name;a.href=URL.createObjectURL(f);urls.push(a.href);
 a.innerHTML=`<span class="od-row download">${icon(image?'photo':'file')}<span class="od-field"><span></span><small></small></span>${icon('download')}</span>`;
 a.querySelector('.od-field span').textContent=f.name;
 a.querySelector('small').textContent=(f.size>=1048576?(f.size/1048576).toFixed(1)+' MiB':Math.ceil(f.size/1024)+' KiB')+' · 下载';
 if(image){
  const img=new Image(),log=$('#log');img.alt='图片预览';
  img.onload=()=>{if(log.lastElementChild?.contains(a))log.scrollTop=log.scrollHeight};
  img.onerror=()=>img.remove();img.src=a.href;a.prepend(img);
 }
 message(a);
}
document.ondragover=e=>e.preventDefault();document.ondrop=e=>{e.preventDefault();attach(e.dataTransfer.files[0])};
document.onclick=async e=>{const b=e.target.closest('button');if(!b)return;switch(b.dataset.act){
 case 'help':pop('使用说明','<h3>01　创建邀请</h3><p>邀请有效期为 30 分钟。只把链接交给信任的人，持有链接的人都可以加入。</p><h3>02　双人聊天</h3><p>对方加入后重新计时 30 分钟。刷新或关闭网页无法恢复会话。</p><h3>03　结束会话</h3><p>任一方都能提前结束。对方保存的副本不会被删除。</p><small>此为本地演示。链接和二维码不联网，请点「模拟对方加入」体验聊天。</small>');break;
 case 'privacy':pop('隐私与安全','<p>禁止用于违法用途。对方可截图、复制或保存消息和文件。文件未经安全扫描，请谨慎下载。</p><p>本原型不提供真实通信或加密保护，请勿输入敏感信息。</p>');break;
 case 'close':modal.close();break;
 case 'create':phase='wait';invite='https://pianyu.invalid/'+Math.random().toString(36).slice(2,10);deadline=Date.now()+1800000;render();$('[data-act=copy]').focus();break;
 case 'eye':{const input=$('#url'),show=input.type==='password';input.type=show?'text':'password';b.innerHTML=icon(show?'hide':'eye');b.title=show?'隐藏链接':'显示链接';b.setAttribute('aria-label',b.title);if(show)input.select();break}
 case 'copy':{
  const id=round;
  try{
   await navigator.clipboard.writeText(invite);if(id!==round)return;
   clearTimeout(copyTimer);b.classList.add('copied');b.innerHTML=icon('check')+'已复制';say('演示链接已复制');
   copyTimer=setTimeout(()=>{b.classList.remove('copied');b.innerHTML=icon('copy')+'复制链接'},1800);
  }catch{
   if(id!==round||!$('#url'))return;
   clearTimeout(copyTimer);b.classList.remove('copied');b.innerHTML=icon('copy')+'复制链接';
   if($('#url').type==='password')$('[data-act=eye]').click();$('#url').focus();$('#url').select();say('链接已选中，请手动复制');
  }break;
 }
 case 'qr':pop('邀请二维码',qr(invite)+'<p>仅作本地演示，扫码不会加入真实房间。</p>');break;
 case 'join':phase='chat';round++;deadline=Date.now()+1800000;invite='';render();break;
 case 'details':pop('会话详情',facts+`<p>本地模拟会话，刷新即失效。${phase==='wait'?'请在倒计时结束前加入。':'可粘贴图片或拖入文件。图片上限 10 MiB，文件上限 25 MiB。'}</p>`+(phase==='chat'?btn(offline?'retry':'disconnect',offline?'立即重连':'模拟连接中断','','outline'):''));break;
 case 'retry':case 'disconnect':modal.close();connection(b.dataset.act==='disconnect');break;
 case 'exit':pop('结束并销毁？',`<p>本机消息和附件将立即清除，无法恢复。对方保存的副本不会被删除。</p><div class="od-cluster">${btn('close','取消','','outline')}${btn('finish','结束并销毁','','destructive')}</div>`);break;
 case 'finish':finish('会话已结束');break;
 case 'home':phase='home';render();$('.create').focus();break;
 case 'send':send(e.detail===0);break;
 case 'photo':case 'file':{const input=$('#upload');input.value='';input.accept=b.dataset.act==='photo'?'image/*':'';input.click();break}
}};
$('#landing').innerHTML=$('#landing').innerHTML.replace('START_BUTTON',start).replace('FEATURES',facts);render();setInterval(tick,500);
