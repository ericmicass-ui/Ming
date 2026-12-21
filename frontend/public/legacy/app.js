(()=>{
"use strict";
const $=id=>document.getElementById(id);
// The Vue workbench (window.SpeakMateChat) mirrors the state owned by this controller.
const vue=()=>window.SpeakMateChat||null;
function setAnswerValue(value){const el=$("answer");if(el)el.value=value;vue()?.setAnswer(value)}
function feedbackForVue(fb){
 fb=fb&&typeof fb==="object"?fb:{};
 return {
  mistakes:(Array.isArray(fb.mistakes)?fb.mistakes:[]).filter(m=>m&&typeof m.wrong==="string"&&typeof m.right==="string"&&m.wrong.trim()&&m.right.trim()).slice(0,2).map(m=>({wrong:m.wrong.trim(),right:m.right.trim()})),
  alternative:typeof fb.alternative==="string"?fb.alternative.trim():"",
  tip:typeof fb.tip==="string"?fb.tip.trim():"",
  focus:typeof fb.focus==="string"?fb.focus.trim():""
 };
}
let modalReturnFocus=null;
// Every dialog that takes over the modal gets a fresh token. An async flow remembers its token and only
// renders its result if the same dialog is still on screen; otherwise it must not overwrite what the user opened.
let modalToken=0;
let unmountView=null;
function dropView(){if(unmountView){const u=unmountView;unmountView=null;u()}}
function beginModal(title){dropView();modalToken++;$("modalTitle").textContent=title;$("modalBody").innerHTML="";return modalToken}
function modalIsCurrent(token){return token===modalToken&&!$("modalBackdrop").classList.contains("hidden")}
function backButton(label,onBack){const b=document.createElement("button");b.type="button";b.className="btn subtle modal-back";b.textContent="← "+label;b.onclick=()=>onBack();return b}
function openModal(){const b=$("modalBackdrop");if(b.classList.contains("hidden"))modalReturnFocus=document.activeElement;b.classList.remove("hidden");const m=b.querySelector(".modal");m.tabIndex=-1;m.focus()}
function closeModal(){const b=$("modalBackdrop");if(b.classList.contains("hidden"))return;modalToken++;dropView();b.classList.add("hidden");restoreNavHighlight();const t=modalReturnFocus;modalReturnFocus=null;if(t&&t.focus&&document.contains(t)&&!t.disabled)t.focus()}
// Opens a dialog whose content is a Vue component (history / library / review), see frontend/src/modalViews.js.
function showView(title,name,props){
 const views=window.SpeakMateViews;if(!views){toast("界面组件未加载，请刷新页面");return null}
 const token=modalReset(title);unmountView=views.mount(name,$("modalBody"),props||{});openModal();return token;
}
function savePhrase(en,zh,topicName){
 en=String(en||"").trim();if(!en)return false;
 if(!Array.isArray(stats.phrases))stats.phrases=[];
 if(stats.phrases.some(x=>normPhrase(x).en.toLowerCase()===en.toLowerCase()))return false;
 stats.phrases.push({en,zh:String(zh||"").trim(),topic:topicName||sessionTopic,addedAt:Date.now(),due:Date.now(),step:0});saveStats();return true;
}
function addRecentTopic(t){stats.recentTopics=[t,...(Array.isArray(stats.recentTopics)?stats.recentTopics:[]).filter(x=>x!==t)].slice(0,5)}
function restoreNavHighlight(){
 // Modals (history, favourites, stats, settings) highlight their nav item; once closed the user is back on hub/practice.
 const keys=["navHub","navHistory","navFavorites","navStats","navSettings"];
 keys.forEach(key=>{const el=$(key);if(el)el.classList.toggle("active",key==="navHub")});
 window.dispatchEvent(new CustomEvent("speakmate:navigate",{detail:{view:"hub"}}));
}
function setNavActive(id){
 const map={navHub:"hub",navHistory:"history",navFavorites:"favorites",navStats:"stats",navSettings:"settings"};
 ["navHub","navHistory","navFavorites","navStats","navSettings"].forEach(key=>$(key).classList.toggle("active",key===id));
 window.dispatchEvent(new CustomEvent("speakmate:navigate",{detail:{view:map[id]||"hub"}}));
}
 function normPhrase(p){return typeof p==="string"?{en:p,zh:"",topic:"",addedAt:Date.now(),due:Date.now(),step:0}:p}
const TOPICS=[
 ["☕","日常生活","购物、点餐、租房、问路等生活交流"],
 ["💼","工作求职","求职面试、职场沟通、工作交流"],
 ["✈️","旅行出行","机场、酒店、交通和旅游场景"],
 ["💬","社交交流","朋友聊天、闲聊和表达观点"],
 ["✎","自由主题","自定义任何想练习的内容"]
];
const LEVELS={beginner:"A2 入门",intermediate:"B1 日常",advanced:"B2 进阶"};
let topic=TOPICS[0][1],level="intermediate",active=false,busy=false,history=[],phrases=[],lastAI="",turns=0,sessionTopic="";
let sessionLevel="intermediate",sessionMode="guided",sessionStartedAt=null;
let customMode=false;
let turnDetails=[];
let lastSummary=null;
const S=window.SpeakMateStorage;
if(!S)throw new Error("SpeakMateStorage 未加载：请确认 storage.js 在 app.js 之前加载");
const SESSION_LIMIT=S.SESSION_LIMIT;
const lib=window.SpeakMateLibrary;
if(!lib)throw new Error("SpeakMateLibrary 未加载：Vue 外壳未启动");
// The live stats object is shared with the Vue store: in-place mutations here drive Vue views.
let stats=lib.init();
function saveStats(){if(!S.writeStats(stats))toast("统计保存失败："+S.saveFailureHint()+"，请先导出备份");renderStats()}
function persistSession(){
 if(!sessionStartedAt)return;
 const sessions=S.readSessionsForWrite();
 const item={id:sessionStartedAt,topic:sessionTopic,level:sessionLevel,mode:sessionMode,turns,history,turnDetails:[...turnDetails],phrases:[...phrases],summary:lastSummary,updatedAt:Date.now()};
 const idx=sessions.findIndex(x=>x&&x.id===item.id);if(idx>=0)sessions[idx]=item;else sessions.unshift(item);
 const result=S.writeSessions(sessions),saved=result.saved;lib.refreshSessions();
 if(!saved)toast("练习记录保存失败："+S.saveFailureHint()+"，请先导出备份");
 else if(result.truncated)toast("本地记录已超过 "+SESSION_LIMIT+" 条，最早的记录已被移除。请先导出备份");
 return saved;
}
function learningMemory(){
 return (Array.isArray(stats.mistakes)?stats.mistakes:[]).slice().sort((a,b)=>(b.count||1)-(a.count||1)||(b.lastSeen||0)-(a.lastSeen||0)).slice(0,8).map(x=>({type:String(x.type||"other"),wrong:String(x.wrong||"").slice(0,160),right:String(x.right||"").slice(0,160)}));
}
function rememberMistake(data,original){
 if(!data||data.has_error!==true||!Array.isArray(data.mistakes)||!data.mistakes.length)return;
 if(!Array.isArray(stats.mistakes))stats.mistakes=[];
 data.mistakes.slice(0,4).forEach(m=>{
  if(!m||typeof m.wrong!=="string"||typeof m.right!=="string"||!m.wrong.trim()||!m.right.trim())return;
  const type=String(m.type||"other").slice(0,40),wrong=m.wrong.trim().slice(0,160),right=m.right.trim().slice(0,160);
  const existing=stats.mistakes.find(x=>x.type===type&&String(x.wrong||x.original||"").toLowerCase()===wrong.toLowerCase());
  if(existing){existing.count=(existing.count||1)+1;existing.right=right;existing.lastSeen=Date.now()}
  else stats.mistakes.push({type,wrong,right,count:1,original:String(original||"").slice(0,240),topic:sessionTopic,createdAt:Date.now(),lastSeen:Date.now()});
 });
 stats.mistakes=stats.mistakes.slice(-100);saveStats();
}

function renderStats(){
 const today=new Date().toLocaleDateString();if(!stats.today||stats.today.date!==today)stats.today={date:today,turns:0};
 const dueN=(Array.isArray(stats.phrases)?stats.phrases:[]).filter(x=>x&&typeof x==="object"&&(x.due||0)<=Date.now()).length;
 const rb=$("reviewBtn");rb.classList.toggle("hidden",!dueN);rb.textContent="今日复习 · "+dueN+" 条";
 $("statSessions").textContent=stats.sessions||0;$("statTurns").textContent=stats.turns||0;$("statWords").textContent=(stats.phrases||[]).length;
 $("todayTurns").textContent=stats.today.turns||0;$("todayProgress").style.width=Math.min(100,(stats.today.turns||0)*10)+"%";
}
let toastTimer=null;
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),1900)}
function showError(id,msg){if(id==="chatError")vue()?.setError(msg||"");const el=$(id);if(!el){console.warn("SpeakMate: error container not found:",id,msg||"");return}el.textContent=msg||"";el.classList.toggle("hidden",!msg)}
function setBusy(v,label="AI 正在思考…"){busy=v;vue()?.setBusy(v,label);$("startBtn").disabled=v;$("sendBtn").disabled=v||!active;$("hintBtn").disabled=v||!active;$("endBtn").disabled=v||!active;$("loadingState").classList.toggle("hidden",!v);$("loadingText").textContent=label}
function setActive(v){active=v;vue()?.setActive(v);$("answer").disabled=!v;$("sendBtn").disabled=!v||busy;$("hintBtn").disabled=!v||busy;$("endBtn").disabled=!v||busy;$("copyBtn").disabled=!history.length}
function renderTopics(){
 const wrap=$("topics");wrap.innerHTML="";
 TOPICS.forEach(([emoji,label,desc],i)=>{
  const b=document.createElement("button");
  b.className="topic"+(topic===label?" active":"");
  b.type="button";b.setAttribute("aria-pressed",String(topic===label));
  const title=document.createElement("strong");title.textContent=emoji+"  "+label;
  const detail=document.createElement("small");detail.textContent=desc;
  b.append(title,detail);
  b.onclick=()=>{topic=label;customMode=label==="自由主题";renderTopics();};
  wrap.append(b);
 });
}
function getConfig(){
 const detail=$("customTopic").value.trim();
 const scenario=topic==="自由主题"?(detail||""):detail?topic+"。具体练习场景："+detail:topic;
 return {topic:scenario,level,mode:$("mode").value};
}
async function api(data){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),150000);
 try{
  const res=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:controller.signal});
  let result;try{result=await res.json()}catch{throw Error("服务器返回异常，请检查启动窗口。")}
  if(!res.ok)throw Error(result.error||"请求失败");return result;
 }catch(error){
  if(error?.name==="AbortError")throw Error("AI 响应时间较长，本次请求已超时，请稍后重试。");
  throw error;
 }finally{clearTimeout(timeout)}
}
function addBubble(who,en,zh,tools=true,original="",feedback=null){
 vue()?.append({who:who==="me"?"me":"ai",en,zh:zh||"",original:original||"",translationOpen:false,...(feedback?{feedback:feedbackForVue(feedback)}:{})});
 if(vue())return; // Vue renders the conversation itself; building the legacy DOM as well would only duplicate the work.
 const row=document.createElement("div");row.className="bubble-row "+(who==="me"?"me":"");
 const avatar=document.createElement("div");avatar.className="avatar";avatar.textContent=who==="me"?"YOU":"AI";
 const bubble=document.createElement("div");bubble.className="bubble";
 const speaker=document.createElement("div");speaker.className="speaker";speaker.textContent=who==="me"?"你的英文表达":"对话伙伴";
 const text=document.createElement("div");text.className="english";text.textContent=en;
 bubble.append(speaker);
 if(who==="me"&&original&&original!==en){const raw=document.createElement("div");raw.className="muted learner-original";raw.textContent="你的原话："+original;bubble.append(raw)}
 bubble.append(text);
 if(zh){const trans=document.createElement("div");trans.className="translation";trans.textContent=zh;const toggle=document.createElement("button");toggle.className="mini";toggle.textContent="显示中文";toggle.onclick=()=>{const open=trans.classList.toggle("open");toggle.textContent=open?"收起中文":"显示中文"};bubble.append(trans,toggle)}
 if(tools){const actions=document.createElement("div");actions.className="bubble-tools";const copy=document.createElement("button");copy.className="mini";copy.textContent="复制英文";copy.onclick=()=>copyText(en);actions.append(copy);bubble.append(actions)}
 row.append(avatar,bubble);$("chatlog").append(row);$("chatlog").scrollTop=$("chatlog").scrollHeight;
}
function fillCoach(box,fb){
 box.innerHTML="";
 const top=document.createElement("div");top.className="coach-top";const strong=document.createElement("strong");strong.textContent="本轮反馈";top.append(strong);box.append(top);
 const mistakes=(Array.isArray(fb.mistakes)?fb.mistakes:[]).filter(m=>m&&typeof m.wrong==="string"&&typeof m.right==="string"&&m.wrong.trim()&&m.right.trim()).slice(0,2);
 const alt=typeof fb.alternative==="string"?fb.alternative.trim():"";
 const reason=String(fb.tip||fb.focus||"").trim();
 if(!mistakes.length&&!alt&&!reason){const p=document.createElement("div");p.className="coach-line coach-ok";p.textContent="✓ 这句说得很自然，不需要修改。";box.append(p);return}
 mistakes.forEach(m=>{const p=document.createElement("div");p.className="coach-line";const w=document.createElement("span");w.className="mist-wrong";w.textContent=m.wrong.trim();const r=document.createElement("span");r.className="mist-right";r.textContent=m.right.trim();p.append(w,document.createTextNode("  →  "),r);box.append(p)});
 if(alt){const p=document.createElement("div");p.className="coach-line";const l=document.createElement("span");l.className="coach-label";l.textContent="更自然的说法";const t=document.createElement("div");t.textContent=alt;p.append(l,t);box.append(p)}
 if(reason){const p=document.createElement("div");p.className="coach-line";const l=document.createElement("span");l.className="coach-label";l.textContent="为什么";const t=document.createElement("div");t.textContent=reason;p.append(l,t);box.append(p)}
}
function renderCoach(data){const box=$("coachCard");box.classList.remove("hidden");fillCoach(box,data);vue()?.setFeedback(feedbackForVue(data))}
function renderPhrases(){
 const wrap=$("phraseList");wrap.innerHTML="";$("phraseCount").textContent=phrases.length?`· ${phrases.length} 个`:"";
 if(!phrases.length){wrap.innerHTML='<span class="muted">对话中出现的实用短语会整理在这里。</span>';return}
 phrases.forEach(raw=>{
  const p=normPhrase(raw);const chip=document.createElement("span");chip.className="phrase-chip";
  const t=document.createElement("span");t.textContent=p.en;chip.append(t);
  if(p.zh){const z=document.createElement("small");z.className="muted";z.textContent=p.zh;chip.append(z)}
  const b=document.createElement("button");b.textContent="＋";b.title="收藏短语";
  b.onclick=()=>toast(savePhrase(p.en,p.zh,sessionTopic)?"已收藏到短语库":"这个短语已经收藏过了");
  chip.append(b);wrap.append(chip)});
}
function transcript(){
 return history.map(x=>(x.role==="assistant"?"Partner: ":"You: ")+x.content).join("\n\n");
}
async function copyText(text){try{await navigator.clipboard.writeText(text);toast("已复制")}catch{toast("复制失败，请检查浏览器权限")}}


function switchScreen(name){
 $("hubScreen").classList.toggle("hidden",name!=="hub");
 $("practiceScreen").classList.toggle("hidden",name!=="practice");
 ["navHub","navHistory","navFavorites","navStats","navSettings"].forEach(id=>$(id).classList.remove("active"));
 if(name==="hub")$("navHub").classList.add("active");
 if(name==="practice")$("navHub").classList.add("active");
 window.dispatchEvent(new CustomEvent("speakmate:navigate",{detail:{view:"hub"}}));
}
let tutorHistory=[],tutorBusy=false;
function latestTutorLine(role){
 const item=[...history].reverse().find(x=>x&&x.role===role&&typeof x.content==="string"&&x.content.trim());
 return item?.content?.trim()||"";
}
function refreshTutorQuickActions(){
 const explain=$("tutorExplainLatest"),improve=$("tutorImproveLatest");
 if(explain)explain.disabled=tutorBusy||!latestTutorLine("assistant");
 if(improve)improve.disabled=tutorBusy||!latestTutorLine("user");
}
function askTutorAboutLatest(kind){
 const role=kind==="explain"?"assistant":"user";
 const line=latestTutorLine(role);
 if(!line){toast("当前还没有可分析的句子");return;}
 const question=kind==="explain"
  ? "请解释对话伙伴刚才这句话的意思、关键表达和语法，并结合当前练习给出一个简单例句：\n“"+line+"”"
  : "请检查我上一句英文表达是否自然，指出最值得改进的地方，并给出日常交流中更自然的说法：\n“"+line+"”";
 askTutor(question);
}
let lastFailedTutor = null;
function addTutorMessage(role,content){
 const log=$("tutorLog");
 const welcome=log.querySelector(".tutor-welcome");if(welcome)welcome.remove();
 const row=document.createElement("div");row.className="tutor-message "+(role==="user"?"user":"assistant");
 const label=document.createElement("span");label.className="tutor-role";label.textContent=role==="user"?"你":"知识助手";
 const body=document.createElement("div");body.className="tutor-content";body.textContent=content;
 row.append(label,body);log.append(row);log.scrollTop=log.scrollHeight;
 return row;
}
async function askTutor(question){
 const q=String(question||"").trim();if(!q||tutorBusy)return;
 tutorBusy=true;refreshTutorQuickActions();
 $("tutorError").textContent="";$("tutorError").classList.add("hidden");
 $("tutorInput").value="";
 // If the learner retries the exact question after a failed request, reuse its bubble
 // instead of making the transcript look as if the question was sent twice.
 let userRow;
 if(lastFailedTutor&&lastFailedTutor.question===q&&lastFailedTutor.row?.isConnected){
  userRow=lastFailedTutor.row;
  userRow.classList.remove("failed");
  lastFailedTutor=null;
 }else userRow=addTutorMessage("user",q);
 const send=$("tutorSend");send.disabled=true;send.textContent="思考中…";
 const tutorAbort=new AbortController(),tutorTimer=setTimeout(()=>tutorAbort.abort(),90000);
 try{
  const res=await fetch("/api/tutor",{method:"POST",headers:{"Content-Type":"application/json"},signal:tutorAbort.signal,body:JSON.stringify({
   question:q,topic:sessionTopic||topic,level:sessionLevel||level,mode:sessionMode||$("mode").value,
   main_history:history.slice(-12),tutor_history:tutorHistory.slice(-10)
  })});
  let data;try{data=await res.json()}catch{throw Error("服务器返回异常，请稍后重试。")}
  if(!res.ok)throw Error(data.error||"知识助手暂时无法回答。");
  if(!data.answer)throw Error("知识助手没有返回有效内容。");
  tutorHistory.push({role:"user",content:q},{role:"assistant",content:data.answer});
  tutorHistory=tutorHistory.slice(-20);addTutorMessage("assistant",data.answer);
  lastFailedTutor=null;
 }catch(e){
  userRow.classList.add("failed");lastFailedTutor={question:q,row:userRow};
  $("tutorError").textContent=e?.name==="AbortError"?"知识助手响应超时，请稍后重试。可以直接再次发送。":e.message+" 可以直接再次发送。";
  $("tutorError").classList.remove("hidden");
 }
 finally{clearTimeout(tutorTimer);tutorBusy=false;refreshTutorQuickActions();send.disabled=false;send.textContent="发送问题";}
}
function modalReset(title){
 const token=beginModal(title);
 $("modalBody").className="modal-content";
 return token;
}
function makeMetric(label,value,note=""){
 const card=document.createElement("div");card.className="overview-metric";
 const name=document.createElement("span");name.textContent=label;
 const val=document.createElement("strong");val.textContent=value;
 card.append(name,val);
 if(note){const small=document.createElement("small");small.textContent=note;card.append(small)}
 return card;
}
function openStats(){
 setNavActive("navStats");modalReset("学习统计");
 const sessions=readSavedSessions().filter(x=>x&&Array.isArray(x.history));
 const todayKey=new Date().toLocaleDateString();
 const todayTurns=stats.today?.date===todayKey?(stats.today.turns||0):0;
 const metrics=document.createElement("div");metrics.className="overview-grid";
 metrics.append(
  makeMetric("累计练习",String(stats.sessions||0),"次"),
  makeMetric("累计表达轮数",String(stats.turns||0),"轮"),
  makeMetric("收藏表达",String((stats.phrases||[]).length),"条"),
  makeMetric("本地历史记录",String(sessions.length),"条")
 );
 $("modalBody").append(metrics);
 const section=document.createElement("section");section.className="modal-section";
 const heading=document.createElement("h4");heading.textContent="练习概况";
 const note=document.createElement("p");note.className="muted";note.textContent="今日完成 "+todayTurns+" 轮表达。建议每天完成 10 轮，保持稳定练习。";
 const progress=document.createElement("div");progress.className="stats-progress";
 const fill=document.createElement("i");fill.style.width=Math.min(100,todayTurns*10)+"%";progress.append(fill);
 section.append(heading,note,progress);$("modalBody").append(section);
 const topicCounts={};sessions.forEach(x=>{const key=String(x.topic||"其他场景").split("。")[0].slice(0,28);topicCounts[key]=(topicCounts[key]||0)+1});
 const entries=Object.entries(topicCounts).sort((a,b)=>b[1]-a[1]).slice(0,6);
 if(entries.length){
  const group=document.createElement("section");group.className="modal-section";
  const h=document.createElement("h4");h.textContent="常练习的场景";group.append(h);
  const max=Math.max(...entries.map(x=>x[1]),1);
  entries.forEach(([name,count])=>{
   const line=document.createElement("div");line.className="topic-stat";
   const label=document.createElement("span");label.textContent=name;
   const track=document.createElement("div");track.className="topic-stat-track";
   const bar=document.createElement("i");bar.style.width=(count/max*100)+"%";track.append(bar);
   const value=document.createElement("b");value.textContent=count+" 次";
   line.append(label,track,value);group.append(line);
  });
  $("modalBody").append(group);
 }else{
  const empty=document.createElement("p");empty.className="empty-panel";empty.textContent="完成练习后，这里会显示常练习的场景。";$("modalBody").append(empty);
 }
 openModal();
}
function openSettings(){
 setNavActive("navSettings");modalReset("设置与数据管理");
 const info=document.createElement("div");info.className="settings-info";
 const title=document.createElement("strong");title.textContent="当前数据保存方式";
 const desc=document.createElement("p");desc.textContent="练习统计、收藏和历史记录保存在本机 SQLite 数据库中；数据库文件位于项目 data 目录。API Key 由项目根目录的 .env 文件提供，不会显示在此页面。";
 info.append(title,desc);$("modalBody").append(info);
 const group=document.createElement("section");group.className="modal-section";
 const heading=document.createElement("h4");heading.textContent="数据备份";
 const actions=document.createElement("div");actions.className="settings-actions";
 const exportAll=document.createElement("button");exportAll.className="btn primary";exportAll.textContent="导出全部数据";
 exportAll.onclick=()=>{
  const payload={version:1,exportedAt:new Date().toISOString(),stats, sessions:S.readSavedSessions(),theme:S.getTheme()||"light"};
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json;charset=utf-8"});
  const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="speakmate_backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast("备份文件已生成");
 };
  const importBackup=document.createElement("button");importBackup.className="btn";importBackup.textContent="导入完整备份";
 const backupInput=document.createElement("input");backupInput.type="file";backupInput.accept="application/json,.json";backupInput.hidden=true;
 importBackup.onclick=()=>backupInput.click();
 backupInput.onchange=async()=>{
  const file=backupInput.files?.[0];if(!file)return;
  try{
   if(file.size>10*1024*1024)throw Error("备份文件超过 10 MB，请确认文件来源");
   const data=JSON.parse(await file.text());
   if(!data||typeof data!=="object"||!data.stats||typeof data.stats!=="object"||Array.isArray(data.stats)||!Array.isArray(data.sessions))throw Error("这不是 SpeakMate 完整备份文件");
   const cleanSessions=S.cleanImportedSessions(data.sessions);
   if(data.sessions.length&&!cleanSessions.length)throw Error("备份中没有可恢复的有效练习记录");
   const cleanStats=S.cleanImportedStats(data.stats);
   if(!confirm("导入将覆盖当前统计和收藏，并替换本地练习记录。建议先导出当前数据。确定继续吗？"))return;
   const oldStats=S.raw(S.STORAGE_KEY),oldSessions=S.raw(S.SESSIONS_KEY);
   if(!S.rawSet(S.STORAGE_KEY,JSON.stringify(cleanStats))||!S.writeSessions(cleanSessions).saved){
    if(oldStats===null)S.remove(S.STORAGE_KEY);else S.rawSet(S.STORAGE_KEY,oldStats);
    if(oldSessions===null)S.remove(S.SESSIONS_KEY);else S.rawSet(S.SESSIONS_KEY,oldSessions);
    throw Error(S.saveFailureHint()+"，已恢复导入前的数据");
   }
   stats=lib.reloadStats();lib.refreshSessions();if(["dark","light"].includes(data.theme)){S.setTheme(data.theme);document.documentElement.dataset.theme=data.theme;$("themeBtn").textContent=data.theme==="dark"?"☀":"☾"}
   renderStats();toast("备份数据已导入");closeModal();
  }catch(e){toast("导入失败："+e.message)}
 };
 const mistakesBtn=document.createElement("button");mistakesBtn.className="btn subtle";mistakesBtn.textContent="查看错题记忆";mistakesBtn.onclick=openMistakes;
 actions.append(exportAll,importBackup,mistakesBtn,backupInput);group.append(heading,actions);$("modalBody").append(group);
 const warning=document.createElement("section");warning.className="modal-section";
 const h=document.createElement("h4");h.textContent="数据安全";
 const p=document.createElement("p");p.className="muted";p.textContent="更换浏览器、清理浏览器数据或使用其他电脑，可能导致本地记录无法自动同步。建议定期导出备份。当前版本暂不提供一键清空，避免误删练习数据。";
 warning.append(h,p);$("modalBody").append(warning);
 openModal();
}
async function start(externalConfig=null){
 showError("setupError","");if(busy){toast("AI 正在处理上一个请求，请稍候再开始新练习");return}
 const config=externalConfig||getConfig();
 if(!config.topic || (!externalConfig && topic==="自由主题" && !$("customTopic").value.trim())){showError("setupError","请描述你想练习的具体场景。");$("customTopic").focus();return}
 if(externalConfig){topic=config.topicCategory||config.topic;level=config.level||"intermediate";customMode=config.topicCategory==="自由主题";}
 if(active&&history.length>0&&!confirm("开始新练习会结束当前对话。当前内容已自动保存在本地，确定继续吗？"))return;
 setBusy(true,"正在创建练习场景…");
 try{
  const data=await api({action:"start",...config,learning_memory:learningMemory()});
  if(!data.ai_en)throw Error("AI 没有返回开场内容。");
  if(active)persistSession();
  sessionTopic=config.topic;sessionLevel=config.level;sessionMode=config.mode;sessionStartedAt=Date.now();
  history=[{role:"assistant",content:data.ai_en}];refreshTutorQuickActions();turnDetails=[];lastSummary=null;phrases=[];turns=0;lastAI=data.ai_en;
  $("chatlog").innerHTML="";vue()?.reset(sessionTopic);addBubble("ai",data.ai_en,data.ai_zh||"");
  $("practiceTitle").textContent=sessionTopic;$("practiceMeta").textContent=LEVELS[sessionLevel]+" · "+$("mode").selectedOptions[0].textContent+(data.scenario_goal?" · 目标："+data.scenario_goal:"")+(data.success_criteria?" · 完成标准："+data.success_criteria:"");
  $("coachCard").classList.add("hidden");renderPhrases();tutorHistory=[];$("tutorLog").innerHTML='<div class="tutor-welcome"><strong>你好！我是你的英语知识助手。</strong><p>你可以在这里单独提问，不会打断左侧口语练习。</p></div>';$("tutorContext").textContent=sessionTopic;refreshTutorQuickActions();switchScreen("practice");setActive(true);$("answer").focus();
  if(customMode)addRecentTopic(config.topic);stats.sessions=(stats.sessions||0)+1;saveStats();persistSession();renderTopics();
 }catch(e){showError("setupError",e.message)}
 finally{setBusy(false);if(active)setActive(true)}
}

async function send(){
 const answer=$("answer").value.trim();if(!active||busy||!answer)return;
 showError("chatError","");setBusy(true);
 try{
  const data=await api({action:"reply",topic:sessionTopic,level:sessionLevel,mode:sessionMode,history:history.slice(-24),answer,learning_memory:learningMemory()});
  if(!data.user_en||!data.ai_en)throw Error("AI 返回内容不完整，请重试。");
  addBubble("me",data.user_en,"",true,answer);
  renderCoach(data,answer);
  rememberMistake(data,answer);
  history.push({role:"user",content:data.user_en},{role:"assistant",content:data.ai_en});refreshTutorQuickActions();
  turnDetails.push({original:answer,corrected:data.user_en,feedback:{tip:data.tip||"",alternative:data.alternative||"",focus:data.focus||"",has_error:data.has_error===true,mistakes:Array.isArray(data.mistakes)?data.mistakes.slice(0,2):[]},ai_en:data.ai_en,ai_zh:data.ai_zh||""});
  addBubble("ai",data.ai_en,data.ai_zh||"");lastAI=data.ai_en;
  (Array.isArray(data.useful_phrases)?data.useful_phrases:[]).forEach(p=>{const en=typeof p==="string"?p.trim():(p&&typeof p.en==="string"?p.en.trim():"");const zh=p&&typeof p.zh==="string"?p.zh.trim():"";if(en&&!phrases.some(x=>normPhrase(x).en===en))phrases.push({en,zh,topic:sessionTopic,addedAt:Date.now(),due:Date.now(),step:0})});
  turns++;stats.turns=(stats.turns||0)+1;stats.today=stats.today||{date:new Date().toLocaleDateString(),turns:0};if(stats.today.date!==new Date().toLocaleDateString())stats.today={date:new Date().toLocaleDateString(),turns:0};stats.today.turns++;
  saveStats();renderPhrases();persistSession();setAnswerValue("");$("copyBtn").disabled=false;$("answer").focus();
 }catch(e){showError("chatError",e.message)}
 finally{setBusy(false);if(active)setActive(true)}
}
async function endSession(){
 if(busy)return;
 persistSession();active=false;setActive(false);$("practiceTitle").textContent="本次练习已结束";$("practiceMeta").textContent="可以查看本次复盘，或从练习记录中继续回顾。";setAnswerValue("");
 if(history.length<=1){toast("本次练习还没有有效回答");return}
 const token=beginModal("正在生成本次练习复盘");
 const wait=document.createElement("p");wait.className="muted";wait.textContent="AI 正在分析你的表达、进步和下一步练习重点…";$("modalBody").append(wait);openModal();
 setBusy(true,"正在生成学习复盘…");
 try{
  const data=await api({action:"summary",topic:sessionTopic,level:sessionLevel,mode:sessionMode,history:history.slice(-80),learning_memory:learningMemory()});
  lastSummary=data;persistSession();
  if(modalIsCurrent(token))renderSessionSummary(data,sessionTopic);
  else toast("复盘已生成，可在「练习历史」中点“查看复盘”");
 }catch(e){
  if(!modalIsCurrent(token)){toast("AI 复盘暂时无法生成，对话已保存，可在「练习历史」中查看");return}
  beginModal("本次练习记录");
  const msg=document.createElement("p");msg.className="muted";msg.textContent="AI 复盘暂时无法生成："+e.message+"。完整对话仍已保存在本地练习记录中。";
  const retry=document.createElement("button");retry.className="btn primary";retry.textContent="重试生成复盘";retry.onclick=()=>retrySummary();
  const pre=document.createElement("pre");pre.textContent=transcript();$("modalBody").append(msg,retry,pre);
 }finally{setBusy(false);setActive(false)}
}
async function retrySummary(){
 if(busy)return;
 const token=beginModal("正在重新生成复盘");
 const wait=document.createElement("p");wait.className="muted";wait.textContent="正在重新分析本次练习…";$("modalBody").append(wait);setBusy(true,"正在重新生成学习复盘…");
 try{const data=await api({action:"summary",topic:sessionTopic,level:sessionLevel,mode:sessionMode,history:history.slice(-80),learning_memory:learningMemory()});lastSummary=data;persistSession();
  if(modalIsCurrent(token))renderSessionSummary(data,sessionTopic);else toast("复盘已生成，可在「练习历史」中点“查看复盘”")}
 catch(e){if(!modalIsCurrent(token)){toast("复盘仍未生成："+e.message);return}const p=document.createElement("p");p.textContent="复盘仍未生成："+e.message;const b=document.createElement("button");b.className="btn primary";b.textContent="再试一次";b.onclick=retrySummary;$("modalBody").replaceChildren(p,b)}
 finally{setBusy(false);setActive(false)}
}
function renderSessionSummary(data,topicName,onBack){
 beginModal("本次练习复盘");
 if(typeof onBack==="function"){const bar=document.createElement("div");bar.style.marginBottom="10px";bar.append(backButton("返回练习历史",onBack));$("modalBody").append(bar)}
 const overall=document.createElement("p");overall.textContent=data.overall||"完成了一次练习，继续保持。";$("modalBody").append(overall);
 const sections=[["做得好的地方",data.strengths],["下一步改进",data.improvements],["值得记住的表达",data.key_phrases],["下一次练习任务",data.homework]];
 sections.forEach(([title,items])=>{
  if(!Array.isArray(items)||!items.length)return;
  const heading=document.createElement("h4");heading.textContent=title;heading.style.margin="14px 0 6px";$("modalBody").append(heading);
  const ul=document.createElement("ul");ul.style.paddingLeft="20px";
  const isPhrases=title==="值得记住的表达";
  items.slice(0,5).forEach(item=>{const li=document.createElement("li");
   if(item&&typeof item==="object"){const label=(item.en||"")+(item.zh?" — "+item.zh:"");
    if(isPhrases&&item.en){li.className="summary-phrase";const t=document.createElement("span");t.textContent=label;const b=document.createElement("button");b.className="mini";b.textContent="＋ 收藏";b.onclick=()=>{b.textContent=savePhrase(item.en,item.zh,topicName)?"已收藏":"已在短语库";b.disabled=true};li.append(t,b)}else li.textContent=label}
   else li.textContent=String(item);ul.append(li)});
  $("modalBody").append(ul);
  if(isPhrases){const phrasesOnly=items.slice(0,5).filter(x=>x&&typeof x==="object"&&x.en);if(phrasesOnly.length>1){const all=document.createElement("button");all.className="btn subtle";all.textContent="全部收藏";all.onclick=()=>{const n=phrasesOnly.filter(x=>savePhrase(x.en,x.zh,topicName)).length;toast(n?"已收藏 "+n+" 条新短语":"这些短语都已收藏过了");all.disabled=true};$("modalBody").append(all)}}
 });
 const ir=data.interview_review;
 if(ir&&typeof ir==="object"){
  const h=document.createElement("h4");h.textContent="面试表现";h.style.margin="14px 0 6px";$("modalBody").append(h);
  [["回答结构",ir.structure],["具体程度",ir.specificity]].forEach(([k,v])=>{if(typeof v==="string"&&v){const p=document.createElement("p");p.textContent=k+"："+v;$("modalBody").append(p)}});
  if(Array.isArray(ir.unsupported_claims)&&ir.unsupported_claims.length){const p=document.createElement("p");p.textContent="需要核实的说法（不要说成没发生过的经历）：";const ul=document.createElement("ul");ul.style.paddingLeft="20px";ir.unsupported_claims.slice(0,4).forEach(x=>{const li=document.createElement("li");li.textContent=String(x);ul.append(li)});$("modalBody").append(p,ul)}
 }
 const copy=document.createElement("button");copy.className="btn subtle";copy.textContent="复制本次对话";copy.onclick=()=>copyText(transcript());$("modalBody").append(copy);
}
function openHelp(){
 beginModal("怎么使用 SpeakMate");
 $("modalBody").innerHTML="<p>1. 选择一个真实场景和英语难度。<br>2. 点击开始，对话伙伴会用英文向你提问。<br>3. 你可以先用中文回答，也可以尝试英文。<br>4. AI 会给出自然英文、简短纠错和下一轮问题。<br>5. 把有用短语收藏起来，之后在“我的收藏”和“今日复习”里巩固。<br>6. 左侧“练习历史”查看过往对话，“我的收藏”管理收藏表达；有到期短语时可点击“今日复习”。</p><p class='muted'>数据说明：练习记录、统计和收藏保存在本机数据库中。AI 对话内容会发送给 DeepSeek API 以生成回复。</p>";
 openModal();
}
$("levels").addEventListener("click",e=>{const b=e.target.closest("button[data-value]");if(!b)return;level=b.dataset.value});
$("sendBtn").onclick=send;$("endBtn").onclick=endSession;$("copyBtn").onclick=()=>copyText(transcript());$("clearInputBtn").onclick=()=>setAnswerValue("");
async function getHint(){
 if(!active||busy)return;showError("chatError","");setBusy(true,"正在准备参考回答…");
 try{
  const data=await api({action:"hint",topic:sessionTopic,level:sessionLevel,mode:sessionMode,history:history.slice(-24),learning_memory:learningMemory()});
  const suggestions=Array.isArray(data.suggestions)?data.suggestions:[];
  // The user may have opened another dialog (history, favourites…) while the hint was loading: never overwrite it.
  if(!$("modalBackdrop").classList.contains("hidden")){toast("参考回答已生成，但你正在查看其他窗口；关闭后可再次点击“给我一点提示”");return}
  beginModal("参考回答");
  const intro=document.createElement("p");intro.className="muted";intro.textContent=data.encouragement||"选择一个接近你真实想法的表达，也可以修改后再发送。";$("modalBody").append(intro);
  suggestions.slice(0,3).forEach((item,i)=>{
   const card=document.createElement("div");card.className="library-item";const content=document.createElement("div");
   const en=document.createElement("div");en.className="library-en";en.textContent=item.en||"";
   const zh=document.createElement("div");zh.className="library-zh";zh.textContent=item.zh||"";
   content.append(en,zh);const use=document.createElement("button");use.className="btn subtle";use.textContent="使用这句";use.onclick=()=>{setAnswerValue(item.en||"");closeModal();$("answer").focus()};
   card.append(content,use);$("modalBody").append(card);
  });
  openModal();
 }catch(e){showError("chatError",e.message)}
 finally{setBusy(false)}
}

// Sidebar navigation is owned by Vue. Keep the workbench return action here
// because it contains the legacy unsaved-session confirmation rule.
$("backToHub").onclick=()=>{if(active&&history.length>1){if(!confirm("当前练习仍在进行，返回大厅不会结束练习。确定返回吗？"))return;}switchScreen("hub")};
$("tutorSend").onclick=()=>askTutor($("tutorInput").value);
$("tutorExplainLatest").onclick=()=>askTutorAboutLatest("explain");
$("tutorImproveLatest").onclick=()=>askTutorAboutLatest("improve");
$("tutorInput").addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter")askTutor($("tutorInput").value)});

$("hintBtn").onclick=getHint;
$("answer").addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter")send()});
$("helpBtn").onclick=openHelp;$("modalClose").onclick=()=>closeModal();$("modalCloseBottom").onclick=()=>closeModal();
document.addEventListener("keydown",e=>{if($("modalBackdrop").classList.contains("hidden"))return;if(e.key==="Escape"){closeModal();return}if(e.key==="Tab"){const modal=$("modalBackdrop").querySelector(".modal");const nodes=[...modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(x=>x.offsetParent!==null);if(!nodes.length){e.preventDefault();modal.focus();return}const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===modal)){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
$("modalBackdrop").onclick=e=>{if(e.target===$("modalBackdrop"))closeModal()};
$("themeBtn").onclick=()=>{const dark=document.documentElement.dataset.theme!=="dark";document.documentElement.dataset.theme=dark?"dark":"light";$("themeBtn").textContent=dark?"☀":"☾";S.setTheme(dark?"dark":"light")};
const savedTheme=S.getTheme();if(savedTheme){document.documentElement.dataset.theme=savedTheme;$("themeBtn").textContent=savedTheme==="dark"?"☀":"☾"}
function readSavedSessions(){return S.readSavedSessions()}
function openHistory(){setNavActive("navHistory");showView("练习历史","history")}
function openLibrary(){setNavActive("navFavorites");showView("我的收藏","library")}
function openReview(back){showView("今日短语复习","review",{back:typeof back==="function"?back:null})}
function restoreSession(id){
 const item=readSavedSessions().find(x=>x&&x.id===id);
 if(!item||!Array.isArray(item.history)){toast("这条练习记录无法恢复");return}
 const restoredHistory=item.history
  .filter(x=>x&&["assistant","user"].includes(x.role)&&typeof x.content==="string"&&x.content.trim())
  .slice(-300);
 if(!restoredHistory.length){toast("这条记录没有有效对话内容，无法恢复");return}
 if(busy){toast("AI 正在处理中，请稍后再恢复记录");return}
 if(active&&!confirm("恢复记录会结束当前练习，当前内容已自动保存。确定继续吗？"))return;
 if(active)persistSession();
 history=restoredHistory;refreshTutorQuickActions();
 turnDetails=Array.isArray(item.turnDetails)?item.turnDetails:[];
 lastSummary=item.summary||null;
 sessionTopic=String(item.topic||"日常英语练习");
 sessionLevel=LEVELS[item.level]?item.level:"intermediate";
 sessionMode=["guided","immersion","interview"].includes(item.mode)?item.mode:"guided";
 sessionStartedAt=item.id||Date.now();
 turns=Math.max(0,Number(item.turns)||0);
 phrases=Array.isArray(item.phrases)?item.phrases.map(normPhrase).filter(x=>x&&typeof x.en==="string"):[];
 level=sessionLevel;$("mode").value=sessionMode;
 const parts=sessionTopic.split("。具体练习场景：");
 const matched=TOPICS.find(x=>x[1]===parts[0]&&x[1]!=="自由主题");
 if(matched){customMode=false;topic=matched[1];$("customTopic").value=parts[1]||""}
 else{customMode=true;topic="自由主题";$("customTopic").value=sessionTopic}
 window.SpeakMatePractice?.apply({topic,level:sessionLevel,mode:sessionMode,custom:$("customTopic").value});
 renderTopics();
 $("chatlog").innerHTML="";vue()?.reset(sessionTopic);
 let detailIndex=0;
 history.forEach((x,i)=>{
  if(x.role==="assistant"){
   const detail=i>0?turnDetails[detailIndex]:null;
   addBubble("ai",x.content,detail?.ai_zh||"",true);
   if(detail){
    if(!vue()){const box=document.createElement("div");box.className="coach-card";
     fillCoach(box,detail.feedback||{});$("chatlog").append(box)}
    detailIndex++;
   }
  }else{
   const d=turnDetails[detailIndex];
   addBubble("me",x.content,"",true,d?.original||"",d?.feedback||null);
  }
 });
 lastAI=[...history].reverse().find(x=>x.role==="assistant")?.content||"";
 $("practiceTitle").textContent=sessionTopic;
 $("practiceMeta").textContent=(LEVELS[sessionLevel]||"B1 日常")+" · 已恢复的本地练习记录";
 $("coachCard").classList.add("hidden");
 renderPhrases();
 // A restored session starts with a clean composer and a fresh, independent tutor context.
 setAnswerValue("");
 tutorHistory=[];
 $("tutorLog").innerHTML='<div class="tutor-welcome"><strong>你好！我是你的英语知识助手。</strong><p>你可以在这里单独提问，不会打断左侧口语练习。</p></div>';
 $("tutorContext").textContent=sessionTopic;
 setActive(true);
 // Restore the actual workbench before dismissing the history dialog.
 switchScreen("practice");
 closeModal();$("answer").focus();toast("练习记录已恢复，可继续对话");
}
function openMistakes(){
 const saved=Array.isArray(stats.mistakes)?stats.mistakes:[];
 beginModal("我的错题记忆");
 const back=document.createElement("div");back.style.marginBottom="10px";back.append(backButton("返回设置",openSettings));$("modalBody").append(back);
 const intro=document.createElement("p");intro.className="muted";intro.textContent="系统只记录 AI 确认存在的语言错误，并按错误类型去重、累计出现次数。";$("modalBody").append(intro);
 const counts={};saved.forEach(x=>{const key=x.type||"其他";counts[key]=(counts[key]||0)+(x.count||1)});
 if(Object.keys(counts).length){const summary=document.createElement("p");summary.className="mistake-summary";summary.textContent="错误类型统计："+Object.entries(counts).map(([k,v])=>k+" "+v+"次").join(" · ");$("modalBody").append(summary)}
 const clear=document.createElement("button");clear.className="btn";clear.textContent="清空错题记忆";clear.disabled=!saved.length;clear.onclick=()=>{if(confirm("确定清空所有错题记忆吗？")){stats.mistakes=[];saveStats();openMistakes()}};$("modalBody").append(clear);
 if(!saved.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="目前还没有记录。完成几轮练习后，AI 的纠错建议会自动整理到这里。";$("modalBody").append(empty)}
 saved.slice().reverse().forEach(item=>{
  const row=document.createElement("div");row.className="library-item";
  const content=document.createElement("div");content.style.flex="1";
  const original=document.createElement("div");original.className="library-zh";original.textContent="错误类型："+(item.type||"其他")+" · 出现 "+(item.count||1)+" 次";
  const corrected=document.createElement("div");corrected.className="library-en";corrected.textContent="错误表达："+(item.wrong||item.original||"");
  const tip=document.createElement("div");tip.className="library-zh";tip.textContent="建议表达："+(item.right||item.corrected||"");
  content.append(original,corrected,tip);row.append(content);$("modalBody").append(row);
 });
 openModal();
}
// Public bridge: Vue owns navigation, the data store and the history / favourites / review dialogs;
// this controller owns the practice session, stats and settings dialogs.
window.SpeakMateStart = config => {
 if(!config || typeof config.topic!=="string" || !config.topic.trim())return Promise.reject(new Error("练习场景无效，请重新选择。"));
 return start(config);
};
window.SpeakMateLegacy = Object.freeze({
 switchScreen,
 openHistory,
 openLibrary,
 openReview,
 openStats,
 openSettings,
 restoreSession,
 renderSessionSummary,
 saveStats,
 copyText,
 start
});

$("reviewBtn").onclick=()=>openReview();
window.addEventListener("speakmate:toast",e=>{if(e?.detail?.message)toast(e.detail.message)});
renderTopics();renderStats();
fetch("/api/health").then(r=>r.json()).then(d=>{if(d.configured){$("statusDot").classList.add("ok");$("statusText").textContent="AI 服务已配置 · "+d.model}else{$("statusText").textContent="服务已启动，但未检测到 API Key"}}).catch(()=>{try{$("statusText").textContent="无法连接本地服务，请运行启动脚本"}catch{/* page already gone (window closed): nothing to update */}});
})();
