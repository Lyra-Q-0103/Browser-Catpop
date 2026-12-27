import { IMAGE_ORIGIN } from './policy.js';
import { refreshCatLibrary } from './cat-library.js';
import { fetchOnlineCat, onlineImageHints } from './images.js';

const $=id=>document.getElementById(id);
let current, busy=false, refreshing=false, revision=0;
let previewRequest;
const imagePermission = { origins: [IMAGE_ORIGIN] };
const catLibrary = refreshCatLibrary().catch(() => {});
const fmt=s=>String(Math.floor(Math.max(0,s)/60)).padStart(2,'0')+':'+String(Math.floor(Math.max(0,s)%60)).padStart(2,'0');
let panelPort;
function connectPanel(){
  try {
    const port=chrome.runtime.connect({name:'catpop-panel'});
    panelPort=port;
    port.onDisconnect.addListener(()=>{if(panelPort===port)panelPort=null;});
  }catch{}
}
connectPanel();
const send=(type, payload)=>{
  if(type==='status'&&!panelPort)connectPanel();
  return chrome.runtime.sendMessage({type,...(type==='status'?{panelVisible:document.visibilityState==='visible'}:payload)});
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
  $('onlineImages').setAttribute('aria-pressed', String(s.onlineImages));
  $('onlineImages').disabled=busy;
  $('onlinePreview').hidden=!s.onlineImages;
  $('onlineFirst').value=s.onlineFirst?'online':'local';
  if (!s.onlineImages) {
    previewRequest?.abort();
    $('onlinePreviewImage').hidden=true;
    $('onlinePreviewStatus').textContent='';
  }
  $('remaining').textContent=s.snoozeUntil>Date.now()?'稍后提醒：剩余 '+fmt(Math.ceil((s.snoozeUntil-Date.now())/1000)):s.ms>=s.threshold*1000?'猫咪正在等你处理':'距离猫咪查寝还有 '+fmt(s.threshold-seconds);
  const text=(s.logs||[]).map(e=>'['+new Date(e.time).toLocaleTimeString('zh-CN',{hour12:false})+'] '+(e.level==='error'?'错误：':'')+e.message).join('\n');
  $('logCount').textContent=(s.logs||[]).length+' 条';
  if($('logs').textContent!==text){const el=$('logs'),bottom=el.scrollHeight-el.scrollTop-el.clientHeight<25;el.textContent=text||'暂无日志';if(bottom)el.scrollTop=el.scrollHeight;}
}
async function refresh(){
  if(busy||refreshing)return;
  refreshing=true;
  const requestRevision=revision;
  try{
    const s=await send('status');
    if(requestRevision!==revision)return;
    if(s.ok)render(s);else throw Error(s.error);
  }catch(e){
    if(requestRevision===revision){$('status').textContent='后台未连接';$('notice').textContent=e.message;}
  }finally{refreshing=false;}
}
let noticeTimer;
function notice(msg){clearTimeout(noticeTimer);$('notice').textContent=msg;noticeTimer=setTimeout(()=>$('notice').textContent='',5000);}
async function previewOnline(event) {
  if (!event.isTrusted || !current?.onlineImages || previewRequest || busy) return;
  const button = $('testOnline'), canvas = $('onlinePreviewImage'), status = $('onlinePreviewStatus');
  const controller = new AbortController();
  previewRequest = controller;
  button.disabled = true;
  canvas.hidden = true;
  status.textContent = '正在连接 CATAAS…';
  try {
    if (!await chrome.permissions.contains(imagePermission)) {
      status.textContent = onlineImageHints.permission;
      return;
    }
    if (controller.signal.aborted || !current.onlineImages) return;
    const result = await fetchOnlineCat(controller);
    if (controller.signal.aborted && !current.onlineImages) return;
    if (!result.image) {
      status.textContent = onlineImageHints[result.status];
      return;
    }
    const { data, mime } = result.image;
    const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    try {
      if (controller.signal.aborted || !current.onlineImages) return;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      canvas.hidden = false;
      status.textContent = '在线猫图加载成功';
    } finally { bitmap.close(); }
  } catch {
    if (current.onlineImages) status.textContent = '在线猫图暂不可用。';
  } finally {
    previewRequest = undefined;
    button.disabled = false;
  }
}
window.addEventListener('pagehide', () => previewRequest?.abort());
async function action(type){
  if(busy)return;busy=true;revision++;try{
    if(type==='summon')await catLibrary;
    const s=await send(type);if(!s.ok)throw Error(s.error);
    if(type==='summon'){window.close();return;}
    render(s);notice(type==='reset'?'已清零':type==='togglePause'?(s.paused?'已暂停':'已恢复'):'日志已清空');
  }catch(e){notice(e.message);}finally{busy=false;$('onlineImages').disabled=!current;}
}
async function toggleOnline(event) {
  if (busy || !current || !event.isTrusted) return;
  busy = true;
  revision++;
  $('onlineImages').disabled = true;
  const enabled = !current.onlineImages;
  let granted = false, saved = false;
  try {
    if (enabled) {
      granted = await chrome.permissions.request(imagePermission);
      if (!granted) {
        notice('在线备用猫图仍关闭');
        return;
      }
    }
    const result = await send('setOnline', { enabled });
    if (!result?.ok) throw new Error(result?.error ?? '保存设置失败');
    saved = true;
    render(result);
    if (!enabled) await chrome.permissions.remove(imagePermission);
    notice(enabled ? '已开启在线备用猫图' : '已关闭在线备用猫图');
  } catch (error) {
    if (enabled && granted && !saved) await chrome.permissions.remove(imagePermission).catch(() => {});
    notice(error.message);
  } finally {
    busy = false;
    $('onlineImages').disabled = false;
  }
}
$('onlineImages').onclick=toggleOnline;
$('onlineFirst').onchange=async event=>{
  const select=event.currentTarget;
  if(!event.isTrusted||busy||!current?.onlineImages){
    select.value=current?.onlineFirst?'online':'local';
    return;
  }
  busy=true;
  revision++;
  select.disabled=true;
  try{
    const result=await send('setOnlineFirst',{enabled:select.value==='online'});
    if(!result?.ok)throw Error(result?.error??'保存猫图来源失败');
    render(result);
  }catch(e){
    select.value=current.onlineFirst?'online':'local';
    notice(e.message);
  }finally{
    busy=false;
    select.disabled=false;
    $('onlineImages').disabled=false;
  }
};
$('testOnline').onclick=previewOnline;
$('summon').onclick=()=>action('summon');$('pause').onclick=()=>action('togglePause');$('reset').onclick=()=>action('reset');$('clearLogs').onclick=()=>action('clearLogs');
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('logs').textContent);notice('日志已复制');}catch{notice('复制失败，请手动选择日志文字');}};
refresh();setInterval(refresh,1000);
