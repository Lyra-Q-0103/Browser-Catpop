/* CatPop v1.3.1 — 网页仅负责心跳与显示猫咪。 */
(()=>{
  if(globalThis.__catpopV13) return;
  globalThis.__catpopV13=true;
  const C=CATPOP, KEY='catpop_v13';
  let overlay=null, oldTitle='', inFlight=false, dismissSeq=null;
  const send=msg=>chrome.runtime.sendMessage(msg);
  const debug=(message,level='info')=>{
    console[level==='error'?'error':'log']('[CatPop]',message);
    send({type:'clientLog',message,level}).catch(()=>{});
  };
  function close(){
    if(!overlay)return;
    overlay.remove();overlay=null;
    if(document.title.startsWith('[猫] '))document.title=document.title.slice(4);
  }
  function show(){
    if(overlay)return;
    oldTitle=document.title;document.title='[猫] '+oldTitle;
    const host=document.createElement('div');
    host.id='catpop-overlay';
    host.style.cssText='all:initial;position:fixed!important;inset:0!important;z-index:2147483647!important;';
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<style>
      :host{color-scheme:dark} .shade{box-sizing:border-box;position:fixed;inset:0;background:rgba(10,10,14,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;font:15px system-ui,sans-serif;color:#e9e6dd;padding:24px;text-align:center}
      img{max-width:min(80vw,850px);max-height:55vh;border-radius:14px;box-shadow:0 8px 40px #0009;object-fit:contain}
      .fallback{font-size:90px;display:none} .caption{font-size:16px} .buttons{display:flex;flex-wrap:wrap;justify-content:center;gap:12px}
      button{padding:11px 23px;border:0;border-radius:9px;background:#739e90;color:white;font:inherit;cursor:pointer}
      button+button{background:#444;color:#eee}button:disabled{opacity:.6;cursor:wait}.hint{font-size:12px;color:#b0aba5;min-height:15px}
    </style><div class="shade" role="dialog" aria-modal="true" aria-label="猫咪提醒">
    <img alt="猫咪"><div class="fallback" aria-hidden="true">🐈</div><div class="caption"></div>
    <div class="buttons"><button>好猫，清零</button><button>再看10分钟</button></div><div class="hint"></div></div>`;
    overlay=host;
    const img=root.querySelector('img'),fallback=root.querySelector('.fallback'),hint=root.querySelector('.hint');
    const files=Array.from({length:C.LOCAL_MAX},(_,i)=>i+1);
    for(let i=files.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[files[i],files[j]]=[files[j],files[i]];}
    let remote=false;
    function next(){
      if(files.length){img.src=chrome.runtime.getURL('cats/cat'+files.pop()+'.jpg');}
      else if(!remote){remote=true;debug('本地猫图均不可用，尝试在线备用图');img.referrerPolicy='no-referrer';img.src='https://cataas.com/cat?t='+Date.now();}
      else {img.style.display='none';fallback.style.display='block';hint.textContent='图片暂不可用，电子猫仍然值班';debug('在线猫图也未能加载','error');}
    }
    img.onerror=next;next();
    root.querySelector('.caption').textContent=C.LINES[Math.floor(Math.random()*C.LINES.length)];
    const buttons=[...root.querySelectorAll('button')];
    async function act(type){
      buttons.forEach(b=>b.disabled=true);
      try{const res=await send({type});if(!res?.ok)throw Error(res?.error||'后台没有响应');close();}
      catch(e){hint.textContent='请重试：'+e.message;buttons.forEach(b=>b.disabled=false);}
    }
    buttons[0].onclick=()=>act('reset');buttons[1].onclick=()=>act('snooze');
    (document.body||document.documentElement).append(host);
    console.log('[CatPop] 猫咪弹窗已显示');
  }
  async function beat(){
    if(inFlight||document.visibilityState!=='visible')return;
    inFlight=true;
    try{
      const res=await send({type:'beat'});
      if(!res?.ok)return;
      if(dismissSeq!==null&&res.dismissSeq!==dismissSeq)close();
      dismissSeq=res.dismissSeq;
      if(res.show&&document.visibilityState==='visible')show();
    }catch(e){if(!chrome.runtime?.id){clearInterval(timer);}else console.warn('[CatPop] 心跳失败',e);}
    finally{inFlight=false;}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||!changes[KEY])return;
    const a=changes[KEY].oldValue,b=changes[KEY].newValue;
    if(a&&b&&a.dismissSeq!==b.dismissSeq){dismissSeq=b.dismissSeq;close();}
  });
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg.type==='showCat'){show();reply({ok:true});}
    if(msg.type==='pingCat'){reply({ok:true});}
  });
  const timer=setInterval(beat,1000);
  document.addEventListener('visibilitychange',beat);
  console.log('[CatPop] v1.3.1 网页脚本已启动');
  beat();
})();
