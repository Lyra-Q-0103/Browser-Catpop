const $=id=>document.getElementById(id);
let current, busy=false;
const fmt=s=>String(Math.floor(Math.max(0,s)/60)).padStart(2,'0')+':'+String(Math.floor(Math.max(0,s)%60)).padStart(2,'0');
let panelPort;
function connectPanel(){
  try {
    panelPort=chrome.runtime.connect({name:'catpop-panel'});
    panelPort.onDisconnect.addListener(()=>{panelPort=null;});
  }catch{}
}
connectPanel();
const send=type=>{
  if(type==='status'&&!panelPort)connectPanel();
  return chrome.runtime.sendMessage({type,...(type==='status'?{panelVisible:document.visibilityState==='visible'}:{})});
};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh();});
function render(s){
  current=s;
  const seconds=Math.min(s.threshold,Math.floor(s.ms/1000)),ratio=Math.min(100,Math.floor(s.ms/(s.threshold*1000)*100));
  $('status').textContent=s.status;$('percent').textContent=ratio+'%';
  $('time').replaceChildren(document.createTextNode(fmt(seconds)+' '));
  const small=document.createElement('small');small.textContent='/ '+fmt(s.threshold);$('time').append(small);
  $('fill').style.width=ratio+'%';document.querySelector('.track').setAttribute('aria-valuenow',ratio);
  $('dot').classList.toggle('live',s.status==='正在计时');
  $('pause').textContent=s.paused?'继续计时':'暂停计时';
  $('remaining').textContent=s.snoozeUntil>Date.now()?'稍后提醒：剩余 '+fmt(Math.ceil((s.snoozeUntil-Date.now())/1000)):s.ms>=s.threshold*1000?'猫咪正在等你处理':'距离猫咪查寝还有 '+fmt(s.threshold-seconds);
  const text=(s.logs||[]).map(e=>'['+new Date(e.time).toLocaleTimeString('zh-CN',{hour12:false})+'] '+(e.level==='error'?'错误：':'')+e.message).join('\n');
  $('logCount').textContent=(s.logs||[]).length+' 条';
  if($('logs').textContent!==text){const el=$('logs'),bottom=el.scrollHeight-el.scrollTop-el.clientHeight<25;el.textContent=text||'暂无日志';if(bottom)el.scrollTop=el.scrollHeight;}
}
async function refresh(){if(busy)return;try{const s=await send('status');if(s.ok)render(s);else throw Error(s.error);}catch(e){$('status').textContent='后台未连接';$('notice').textContent=e.message;}}
let noticeTimer;
function notice(msg){clearTimeout(noticeTimer);$('notice').textContent=msg;noticeTimer=setTimeout(()=>$('notice').textContent='',5000);}
async function action(type){
  if(busy)return;busy=true;try{
    const s=await send(type);if(!s.ok)throw Error(s.error);
    if(type==='summon'){window.close();return;}
    render(s);notice(type==='reset'?'已清零':type==='togglePause'?(s.paused?'已暂停':'已恢复'):'日志已清空');
  }catch(e){notice(e.message);}finally{busy=false;}
}
$('summon').onclick=()=>action('summon');$('pause').onclick=()=>action('togglePause');$('reset').onclick=()=>action('reset');$('clearLogs').onclick=()=>action('clearLogs');
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('logs').textContent);notice('日志已复制');}catch(e){notice('复制失败，请手动选择日志文字');}};
refresh();setInterval(refresh,1000);
