/* CatPop v1.3.1 — 唯一计时来源。事件串行处理，所有状态持久化。 */
importScripts('config.js');
const C = CATPOP, LIMIT = C.THRESHOLD * 1000, KEY = 'catpop_v13';
const MAX_GAP = 2500;
let state, queue = Promise.resolve();
// 工具栏弹窗可能使 Edge 窗口暂时报告失焦。仅接受扩展自身的可见工具栏面板。
let panelUntil = 0;
const isPanel = sender => !sender.tab && sender.url === chrome.runtime.getURL("popup.html");
const panelLive = () => Date.now() < panelUntil;
const serial = fn => {
  const task = queue.then(fn);
  queue = task.catch(e => console.error('[CatPop] 后台异常', e));
  return task;
};
function log(message, level='info') {
  const entry = {time: Date.now(), level, message};
  state.logs.push(entry);
  state.logs = state.logs.slice(-160);
  console[level === 'error' ? 'error' : 'log']('[CatPop]', message);
}
async function init() {
  if (state) return;
  const old = await chrome.storage.local.get([KEY,'doom_t','snooze_until']);
  state = old[KEY] || {
    ms: Math.min(LIMIT, Math.max(0, Number(old.doom_t)||0)*1000),
    snoozeUntil: Math.max(0, Number(old.snooze_until)||0),
    paused: false, lastBeat: 0, lastTab: null, dismissSeq: 0,
    reason: '等待网页连接', logs: [], reported: -1
  };
  state.ms = Math.min(LIMIT, Math.max(0, state.ms));
  state.logs ||= [];
  if (!old[KEY]) log('v1.3 初始化：已迁移旧版累计时间');
}
const save = () => chrome.storage.local.set({[KEY]: state});
function reason(value) {
  if (state.reason !== value) { state.reason = value; log(value); }
}
function stopClock(value) {
  state.lastBeat = 0;
  state.lastTab = null;
  reason(value);
}
function allowed(url) {
  try {
    const u = new URL(url);
    return ['http:','https:'].includes(u.protocol) &&
      !C.WHITELIST.some(d => u.hostname.includes(d));
  } catch {return false;}
}
async function activeTab() {
  const tabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
  const tab = tabs[0];
  if (!tab) return {reason:'没有活动标签页'};
  let win;
  try {win = await chrome.windows.get(tab.windowId);}
  catch {return {reason:'浏览器窗口已关闭'};}
  if (win.state==='minimized' || (!win.focused && !panelLive())) return {tab,reason:'浏览器不在前台'};
  if (!/^https?:\/\//i.test(tab.url || '')) return {tab,reason:'当前页面不支持计时'};
  if (!allowed(tab.url)) return {tab,reason:'白名单：不计时'};
  return {tab,reason:'正在计时'};
}
function snapshot(clockReason = state.reason) {
  const now=Date.now();
  let status = clockReason;
  if(state.paused) status='已手动暂停';
  else if(state.snoozeUntil>now) status='稍后提醒';
  else if(state.ms>=LIMIT) status='猫咪提醒待处理';
  else if(status==='正在计时' && now-state.lastBeat>MAX_GAP) status='等待网页连接（请刷新）';
  return {ms:state.ms, threshold:C.THRESHOLD, paused:state.paused,
    snoozeUntil:state.snoozeUntil, status, logs:state.logs.slice(), dismissSeq:state.dismissSeq};
}
// 网页与面板共用一个时间戳；两者同时心跳也不会重复累计。
function tick(tabId, now) {
    if(state.snoozeUntil && state.snoozeUntil<=now){state.snoozeUntil=0;log('稍后提醒结束');}
    if(state.paused || state.snoozeUntil>now) {
      stopClock(state.paused?'已手动暂停':'稍后提醒');
    } else if(state.ms>=LIMIT) {
      stopClock('猫咪提醒待处理');
    } else {
      const delta=now-state.lastBeat;
      // 只累计连续心跳之间的实际时间；休眠、离开页面产生的长间隔不补算。
      if(state.lastBeat && delta>0 && delta<=MAX_GAP) state.ms=Math.min(LIMIT,state.ms+delta);
      if(state.lastTab!==tabId) log('活动标签页已切换');
      state.lastBeat=now;state.lastTab=tabId;
      reason('正在计时');
      const bucket=Math.floor(state.ms/30000);
      if(bucket>state.reported){state.reported=bucket;log('累计 '+Math.floor(state.ms/1000)+' / '+C.THRESHOLD+' 秒');}
      if(state.ms>=LIMIT){stopClock('猫咪提醒待处理');log('时间到，自动召唤猫咪');}
    }
}
async function handle(msg,sender) {
  await init();
  const now=Date.now();
  if (msg.type==='beat') {
    // 不接受 iframe、后台标签页、网页自身传来的虚假计时。
    if(sender.frameId!==0 || !sender.tab) return {ok:false};
    const current=await activeTab();
    if(current.tab?.id!==sender.tab.id || current.reason!=='正在计时') {
      if(current.tab?.id===sender.tab.id && current.reason!=='正在计时'){
        stopClock(current.reason); await save();
      }
      return {ok:true,show:false,dismissSeq:state.dismissSeq};
    }
    tick(sender.tab.id,now);
    await save();
    return {ok:true,show:!state.paused&&state.snoozeUntil<=now&&state.ms>=LIMIT,dismissSeq:state.dismissSeq};
  }
  if(msg.type==='status'){
    if(isPanel(sender)){
      const wasLive=panelLive();
      if(msg.panelVisible) {
        panelUntil=now+MAX_GAP;
        if(!wasLive){log('控制面板已打开，计时继续');}
      } else panelUntil=0;
      const current=await activeTab();
      if(msg.panelVisible && current.reason==='正在计时'){
        // 确认普通网页已注入脚本，避免在受保护网页上误计时。
        let connected=false;
        try {connected=!!(await chrome.tabs.sendMessage(current.tab.id,{type:'pingCat'}))?.ok;}catch{}
        if(connected){
          tick(current.tab.id,now);
          // 网页心跳被弹窗暂时抑制时，也能从后台发送到期提醒。
          if(state.ms>=LIMIT&&!state.paused&&state.snoozeUntil<=now){
            try{await chrome.tabs.sendMessage(current.tab.id,{type:'showCat'});}catch{}
          }
        }else stopClock('等待网页连接（请刷新）');
      }else if(current.reason!=='正在计时') stopClock(current.reason);
      await save();
      return {ok:true,...snapshot(current.reason==='正在计时'?state.reason:current.reason)};
    }
    const current=await activeTab();
    return {ok:true,...snapshot(current.reason==='正在计时'?state.reason:current.reason)};
  }
  if (msg.type==='summon') {
    const {tab}=await activeTab();
    if(!tab?.id || !/^https?:\/\//i.test(tab.url||'')) return {ok:false,error:'请先打开普通网页（HTTP/HTTPS）。'};
    try{
      const res=await chrome.tabs.sendMessage(tab.id,{type:'showCat'});
      if(!res?.ok) throw Error('no response');
      log('手动召唤猫咪（不改变累计时间）');await save();
      return {ok:true};
    }catch(e){log('手动召唤失败：网页脚本未连接','error');await save();return {ok:false,error:'网页脚本未加载，请刷新当前网页后重试。'};}
  }
  if(msg.type==='reset'){
    state.ms=0;state.snoozeUntil=0;state.reported=-1;state.dismissSeq++;
    stopClock('计时已清零');log('用户清零');
  }else if(msg.type==='snooze'){
    state.snoozeUntil=now+C.SNOOZE*1000;state.dismissSeq++;
    stopClock('稍后提醒');log('延迟 '+C.SNOOZE+' 秒提醒（保留累计时间）');
  }else if(msg.type==='togglePause'){
    state.paused=!state.paused;state.dismissSeq++;
    stopClock(state.paused?'已手动暂停':'等待网页连接');log(state.paused?'用户暂停':'用户继续');
  }else if(msg.type==='clearLogs'){
    state.logs=[];log('调试日志已清空');
  }else if(msg.type==='clientLog'){
    log(String(msg.message||'').slice(0,140),msg.level==='error'?'error':'info');
  }else return {ok:false,error:'未知操作'};
  await save();return {ok:true,...snapshot()};
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  serial(()=>handle(msg,sender)).then(reply,e=>reply({ok:false,error:String(e.message||e)}));
  return true;
});
// 切换到白名单、内部页面、其他应用时，立即断开上一段计时。
function checkActivity(){
  serial(async()=>{
    await init();
    const cur=await activeTab();
    if(cur.reason!=='正在计时'){
      // 保留主动暂停、稍后提醒的优先状态。
      const why=state.paused?'已手动暂停':state.snoozeUntil>Date.now()?'稍后提醒':cur.reason;
      stopClock(why);await save();
    }
  });
}
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='catpop-panel'||!isPanel(port.sender||{}))return;
  port.onDisconnect.addListener(()=>{
    panelUntil=0;
    checkActivity();
  });
});
chrome.tabs.onActivated.addListener(checkActivity);
chrome.tabs.onUpdated.addListener((id,change,tab)=>{if(change.url&&tab.active)checkActivity();});
chrome.windows.onFocusChanged.addListener(checkActivity);
chrome.runtime.onInstalled.addListener(()=>serial(async()=>{await init();await save();}));
