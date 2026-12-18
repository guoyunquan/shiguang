"use strict";
const $ = selector => document.querySelector(selector);
const icon = name => `<svg aria-hidden="true"><use href="icons.svg#${name}"></use></svg>`;
document.querySelectorAll("[data-icon]").forEach(i => i.outerHTML = icon(i.dataset.icon));

const scopes = {
  all: ["全部会话", "MessagesSquare"],
  stars: ["我的收藏", "Star"],
  empty: ["未加标签", "Tag"],
  archive: ["已归档", "Archive"]
};
const colors = {blue:"蓝色",green:"绿色",orange:"橙色",purple:"紫色",pink:"粉色",cyan:"青色",yellow:"黄色",gray:"灰色"};
const filters = {q:"", scope:"all", tag:null, project:"", day:"", range:0};
const search = $("#search"), picker = $("#picker"), modal = $("#modal"), drawer = $("#detail");
const toast = $("#notice");
const historyPanel = $("#history");
const dateBrowser = $("#day-browser"), dateMonth = $("#day-month");
let historyAnchor, historyCard, historyMonth, hideTimer, pinned = false;
let renderedDay = "";
let data, rows = [], limit = 40, month = new Date(), showProjects = false;
let compact = localStorage.getItem("layout") === "compact", ascending = false;
let revision = 0, debounce, toastTimer, detailRequest = 0;
const pad = n => String(n).padStart(2,"0");
const dayKey = date => [date.getFullYear(), pad(date.getMonth()+1), pad(date.getDate())].join("-");
const timeOf = ms => new Date(ms).toTimeString().slice(0,5);
const today = () => dayKey(new Date());
function ago(n) {
  const date = new Date();
  date.setDate(date.getDate()-n);
  return dayKey(date);
}
function recentDays() {
  return [
    {day:today(), label:"今天", color:"today"},
    {day:ago(1), label:"昨天", color:"yesterday"},
    {day:ago(2), label:"前天", color:"before"}
  ];
}
function shortDate(day) {
  const [y,m,d] = day.split("-");
  return (y===today().slice(0,4) ? "" : y+"年")+Number(m)+"月"+Number(d)+"日";
}
function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function highlight(value) {
  const terms = filters.q.split(/\s+/).filter(Boolean).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return esc(value);
  const regex = new RegExp("("+terms.join("|")+")", "gi");
  return value.split(regex).map((s,i) => i%2 ? "<mark>"+esc(s)+"</mark>" : esc(s)).join("");
}
function matchedText(text, hiddenMatch) {
  const label = hiddenMatch ? '<mark class="hidden-match">原文匹配 · 已隐藏参数</mark> ' : "";
  return label+highlight(text);
}
function notice(text) {
  const el = toast;
  (document.querySelector("dialog[open]") || document.body).append(el);
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}
function button(action, name, label, attrs="") {
  return `<button class="icon-button" data-action="${action}" title="${label}" aria-label="${label}" ${attrs}>${icon(name)}</button>`;
}
async function api(path, payload) {
  const response = await fetch("/api/"+path, {
    method:"POST", headers:{"X-ChatShelf":"local","Content-Type":"application/json"},
    body:JSON.stringify(payload), signal:AbortSignal.timeout(20000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "本地服务暂不可用");
  return result;
}
function errorText(e) {
  return e.name === "TypeError" || e.name === "TimeoutError" ? "请重新打开「拾光」应用，再刷新页面" : e.message;
}
async function load(refresh=false, silent=false) {
  const ticket = ++revision;
  if (refresh) $("#status").textContent = "同步中…";
  try {
    const since = filters.range ? ago(filters.range-1) : "";
    const result = await api("search", {...filters, since, refresh});
    if (ticket !== revision) return;
    if (filters.tag && !result.tags.find(t => t.id === filters.tag)) {
      filters.tag = null;
      return load();
    }
    if (!silent || renderedDay!==today() || JSON.stringify(data)!==JSON.stringify(result)) {
      data = result;
      render();
    }
    $(".sync").classList.remove("error");
    $("#status").textContent = "已同步 · "+timeOf(Date.now());
  } catch (e) {
    if (ticket !== revision) return;
    $(".sync").classList.add("error");
    $("#status").textContent = "同步失败，点击重试";
    if (!silent) notice(errorText(e));
    if (!data) $("#timeline").innerHTML = `<div class="blank">${esc(errorText(e))}<button class="link" data-action="refresh">重新加载</button></div>`;
  }
}
function resetDate() {
  filters.day = "";
  filters.range = 0;
}
function topOfFeed() {
  limit = 40;
  window.scrollTo(0,0);
  $("#right").classList.remove("show");
  document.body.classList.remove("expanded");
}
function navigate(scope="all", tag=null, keepDate=false) {
  topOfFeed();
  if (scope==="all" && !tag && !keepDate) resetDate();
  Object.assign(filters,{scope,tag,project:"",q:""});
  search.value = "";
  month = filters.day ? new Date(filters.day+"T12:00:00") : new Date();
  load();
}
function hasContentFilter() {
  return filters.scope!=="all" || filters.tag || filters.project || filters.q;
}
function dayCount(day) {
  const count = data.days[day] || 0;
  const total = data.allDays[day] || 0;
  return hasContentFilter() ? count+" / "+total : String(count);
}
function dayTitle(day) {
  const total = data.allDays[day] || 0;
  const matched = hasContentFilter() ? "筛选后 "+(data.days[day]||0)+" 条，" : "";
  return day+" · "+matched+"当天共 "+total+" 条会话";
}
function renderDayBrowser(preferred = dateMonth.value) {
  const days = Object.keys(data.days).sort().reverse();
  const trigger = $("#browse-days");
  const active = Boolean(filters.day || filters.range);
  trigger.classList.toggle("active",active);
  trigger.setAttribute("aria-expanded",String(!dateBrowser.hidden));
  let label = days.length+" 天";
  if (filters.day) label = shortDate(filters.day);
  if (filters.range) label = "近 "+filters.range+" 天";
  trigger.querySelector("small").textContent = label;
  if (dateBrowser.hidden) return;

  const months = [...new Set(days.map(day=>day.slice(0,7)))];
  const current = months.includes(preferred) ? preferred : months[0];
  const index = months.indexOf(current);
  $(".month-switch").hidden = !days.length;
  $("#day-browser .link").hidden = !active;
  dateMonth.innerHTML = months.map(key=>
    `<option value="${key}">${key.slice(0,4)} 年 ${Number(key.slice(5))} 月</option>`).join("");
  dateMonth.selectedIndex = index;
  $('[data-action="older-month"]').disabled = index===months.length-1;
  $('[data-action="newer-month"]').disabled = index<=0;

  const list = $("#day-list");
  const recent = recentDays();
  const scrollTop = list.dataset.month===current ? list.scrollTop : 0;
  list.dataset.month = current || "";
  list.innerHTML = days.filter(day=>day.startsWith(current)).map(day=>{
    const relative = recent.find(r=>r.day===day);
    const weekday = "周"+"日一二三四五六"[new Date(day+"T12:00:00").getDay()];
    const title = dayTitle(day);
    return `<button data-action="date" data-key="${day}" class="day-choice ${relative?.color||""}"
        aria-pressed="${filters.day===day}" title="${title}">
        <time datetime="${day}">${day.slice(5).replace("-","/")}</time>
        <span>${relative?.label || weekday}</span><small>${dayCount(day)}</small>
      </button>`;
  }).join("") || '<p>当前筛选下没有聊天记录</p>';
  list.scrollTop = scrollTop;
  const selected = list.querySelector('[aria-pressed="true"]');
  if (selected && (selected.offsetTop<list.scrollTop || selected.offsetTop+selected.offsetHeight>list.scrollTop+list.clientHeight)) {
    list.scrollTop = selected.offsetTop - (list.clientHeight-selected.offsetHeight)/2;
  }
}
dateMonth.addEventListener("change",()=>renderDayBrowser());
function renderRail() {
  renderDayBrowser();
  $("#scopes").innerHTML = Object.entries(scopes).map(([id,[name,glyph]]) =>
    `<button class="row ${filters.scope===id && !filters.tag?"active":""}" data-action="scope" data-scope="${id}">
       ${icon(glyph)}${name}<small>${data.counts[id]}</small></button>`).join("");
  $("#labels").innerHTML = data.tags.map(t =>
    `<div class="tag-row ${filters.tag===t.id?"active":""}" data-tag="${t.id}">
      <button class="row" data-action="topic" title="${esc(t.name)}${t.smart?" · 自动归类":""}">
        <span class="dot ${t.color}"></span><span>${esc(t.name)}</span><small>${t.count}</small>
      </button>${button("edit","MoreHorizontal","编辑标签")}
    </div>`).join("");
}
function calendarGrid(date, activity, selected, isThread=false) {
  const y = date.getFullYear(), m = date.getMonth(), first = (new Date(y,m,1).getDay()+6)%7;
  const count = Math.ceil((first+new Date(y,m+1,0).getDate())/7)*7;
  const colors = new Map(recentDays().map(r=>[r.day,r.color]));
  let cells = "";
  for (let i=0; i<count; i++) {
    const d = new Date(y,m,i-first+1), key = dayKey(d), value = activity[key];
    const title = isThread ? (value ? key+" · "+timeOf(value) : key) : dayTitle(key);
    cells += `<button class="${d.getMonth()!==m?"out":""} ${value?"has":""} ${colors.get(key)||""} ${selected===key?"selected":""}"
      data-action="${isThread?"history-day":"date"}" data-key="${key}" title="${title}" ${value?"":"disabled"}>${d.getDate()}</button>`;
  }
  return `<div class="week">${[..."一二三四五六日"].map(s => "<span>"+s+"</span>").join("")}${cells}</div>`;
}
function renderCalendar() {
  $("#calendar").innerHTML = `<div class="calendar-top"><h3>${month.getFullYear()} 年 ${month.getMonth()+1} 月</h3>
    ${button("prev","ChevronLeft","上个月")}${button("next","ChevronRight","下个月")}</div>
    ${calendarGrid(month, data.days, filters.day)}
    <div class="shortcuts">${[3,7,30].map(n => `<button class="${filters.range===n?"active":""}" data-action="range" data-n="${n}">近 ${n} 天</button>`).join("")}</div>`;
}
function renderProjects() {
  const projects = data.projects;
  const palette = ["blue","orange","purple","green","pink","cyan"];
  $("#projects").innerHTML = `<h3>项目筛选</h3>` +
    projects.slice(0,showProjects ? undefined : 5).map(([name,n],i) =>
    `<button class="row project ${palette[i%palette.length]} ${filters.project===name?"active":""}" data-project="${esc(name)}" data-action="project">
      ${icon(filters.project===name?"FolderOpen":"Folder")}<span>${esc(name)}</span><small>${n}</small></button>`).join("") +
    (projects.length>5 ? `<button class="show-all" data-action="more-projects">${showProjects?"收起":"查看全部 "+projects.length+" 个项目"}${icon("ChevronDown")}</button>` : "");
  $("#projects").hidden = !projects.length;
}
function renderFilters() {
  let items = [];
  function chip(name,key) {
    items.push(`<button class="filter" data-action="clear-${key}"><span>${esc(name)}</span>${icon("X")}</button>`);
  }
  if (filters.day && !recentDays().some(r=>r.day===filters.day)) chip(filters.day,"date");
  if (filters.range) chip("近 "+filters.range+" 天","date");
  if (filters.project) chip(filters.project,"project");
  if (filters.q && !/[?&=]/.test(filters.q) && filters.q.length<60) chip("搜索 · "+filters.q,"search");
  if (filters.q && (filters.day || filters.range || filters.tag || filters.project || filters.scope!=="all")) {
    items.push('<button class="link" data-action="search-all">在全部会话中搜索</button>');
  } else if (items.length>1) {
    items.push('<button class="link" data-action="clear-filters">清空筛选</button>');
  }
  $("#filters").innerHTML = items.join("");
  $("#reset-search").hidden = !search.value;
  $("kbd").hidden = !!search.value;
}
function renderRecent() {
  $("#recent").innerHTML = `<button data-action="clear-date" class="${!filters.day && !filters.range?"active":""}">全部</button>` +
    recentDays().map(r=>`<button data-action="date" data-key="${r.day}" title="${dayTitle(r.day)}" class="${r.color} ${filters.day===r.day?"active":""}">
      <i></i>${r.label}<span>${dayCount(r.day)}</span></button>`).join("");
  const summary = $("#daily-summary");
  summary.hidden = !filters.day || !hasContentFilter();
  if (!summary.hidden) {
    const scope = data.tags.find(t=>t.id===filters.tag)?.name || scopes[filters.scope][0];
    const label = filters.project || filters.q ? "筛选后" : scope;
    const day = recentDays().find(r=>r.day===filters.day)?.label || shortDate(filters.day);
    summary.innerHTML = `<span>${day} · <strong>${esc(label)} ${data.cards.length} 条</strong> · 当天共 ${data.allDays[filters.day]||0} 条</span>
      <button class="link" data-action="view-day">查看当天全部 ${icon("ArrowUpRight")}</button>`;
  }
}
function activityBar(card) {
  const recent = recentDays().filter(r=>card.activity[r.day]);
  const dates = Object.keys(card.activity).sort().reverse();
  const chips = recent.map(r=>`<button data-action="thread-day" data-key="${r.day}" class="stamp ${r.color}" title="查看 ${r.day} 的聊天">
      ${r.label}<time>${timeOf(card.activity[r.day])}</time></button>`);
  if (dates.length>recent.length) {
    const focus = filters.day || card.day;
    const showDate = !recent.length || focus<ago(2);
    const label = showDate ? shortDate(focus)+" "+timeOf(card.activity[focus]) : "另 "+(dates.length-recent.length)+" 天";
    const count = showDate && dates.length>1 ? " · 共 "+dates.length+" 天" : "";
    chips.push(`<button class="history-trigger" data-action="history" aria-controls="history" aria-expanded="false"
      aria-label="查看聊天日历，共 ${dates.length} 天">${icon("CalendarDays")}${label}${count}${icon("ChevronDown")}</button>`);
  }
  return `<div class="activity">${chips.join("")}</div>`;
}
function openLink(uid) {
  return `<a href="codex://threads/${uid}" class="open" data-action="open" title="在 Codex 打开"><span>在 Codex 打开</span>${icon("ArrowUpRight")}</a>`;
}
function renderCard(c,index) {
  const labels = c.tags.map(id => data.tags.find(t=>t.id===id));
  const pills = labels.slice(0,3).map(t =>
    `<button class="tag ${t.color}" data-tag="${t.id}" data-action="topic"><i class="dot"></i><span>${esc(t.name)}</span></button>`).join("");
  const add = labels.length>3?"+"+(labels.length-3):icon("Plus")+(labels.length===0?"标签":"");
  return `<article class="card" data-index="${index}" data-id="${c.id}" tabindex="0" aria-label="预览 ${esc(c.title)}">
    <div class="card-top"><h3 title="${esc(c.title)}">${highlight(c.title)}</h3>
      ${c.archived?icon("Archive"):""}${pills}<button class="add-tag" data-action="pick" aria-label="设置标签" title="设置标签">${add}</button>
      <button class="icon-button star ${c.starred?"on":""}" data-action="star" title="${c.starred?"取消收藏":"收藏"}" aria-label="${c.starred?"取消收藏":"收藏"}">${icon("Star")}</button>
    </div>
    <p class="excerpt">${matchedText(c.excerpt,c.hiddenMatch)}</p>
    <div class="meta">${activityBar(c)}
      <button class="folder" data-project="${esc(c.project)}" data-action="project">${icon("Folder")}<span>${esc(c.project)}</span></button>
      ${openLink(c.id)}
    </div></article>`;
}
function renderTimeline() {
  closeHistory();
  rows = data.cards.slice();
  rows.sort((a,b)=>ascending?a.ms-b.ms:b.ms-a.ms);
  $("#heading").textContent = data.tags.find(t=>t.id===filters.tag)?.name || scopes[filters.scope][0];
  $("#total").textContent = "共 "+rows.length+" 个会话";
  $("#sort").innerHTML = icon(ascending?"ArrowUpNarrowWide":"ArrowDownWideNarrow")+(ascending?"最早优先":"最近优先");
  $("#timeline").classList.toggle("compact",compact);
  $('[data-action="compact"]').classList.toggle("active",compact);
  $('[data-action="normal"]').classList.toggle("active",!compact);
  $("#timeline").innerHTML = rows.slice(0,limit).map(renderCard).join("") ||
    `<div class="blank"><img src="blink.png" alt=""><strong>${filters.scope==="stars"?"这里还没有收藏的会话":"没有找到匹配的会话"}</strong>
      <button class="link" data-action="all">查看全部会话</button></div>`;
  $("#more").innerHTML = rows.length>limit?'<button data-action="more">加载更多 '+icon("ChevronDown")+'</button>':"";
}
function render() {
  renderedDay = today();
  renderRail();
  renderRecent();
  renderFilters();
  renderTimeline();
  renderCalendar();
  renderProjects();
}
function header(text) {
  return `<div class="dialog-top"><h2>${esc(text)}</h2>${button("close","X","关闭")}</div>`;
}
function displayModal(html) {
  picker.hidePopover();
  document.body.append(toast);
  modal.innerHTML = html;
  if (!modal.open) modal.showModal();
}
function editTag(tag, uid) {
  const html = header(tag?"编辑标签":"新建标签")+
    `<form><input class="field" required maxlength="30" autofocus placeholder="输入标签名称" aria-label="标签名称" value="${esc(tag?.name||"")}">
      <div class="palette">${Object.entries(colors).map(([c,label]) =>
        `<button type="button" class="${c} ${c===(tag?.color||"blue")?"active":""}" data-color="${c}" aria-label="${label}" title="${label}"></button>`).join("")}</div>
      ${tag?.smart?"<p>此标签按原始关键词自动归类，也可以在单条会话中手动调整。改名后继续使用原有规则。</p>":""}
      <div class="actions">${tag?'<button class="danger" type="button" id="delete">'+icon("Trash2")+'删除标签</button>':""}
        <button type="button" class="secondary" data-action="close">取消</button>
        <button type="submit" class="primary">${tag?"保存":uid?"创建并添加":"创建"}</button></div>
    </form>`;
  displayModal(html);
  $(".field").focus();
  $(".palette").onclick = e => {
    const btn = e.target.closest("button");
    if (btn) {
      $(".palette .active").classList.remove("active");
      btn.classList.add("active");
    }
  };
  if (tag) $("#delete").onclick = () => {
    displayModal(header("删除标签？")+`<p>将从 ${tag.count} 个会话移除「${esc(tag.name)}」，保留所有聊天记录。</p>
      <div class="actions"><button class="secondary" data-action="close">取消</button><button class="primary danger" id="confirm">删除</button></div>`);
    $("#confirm").onclick = async () => {
      if (await change({op:"delete",tag:tag.id})) modal.close();
    };
  };
  $("#modal form").onsubmit = async e => {
    e.preventDefault();
    const ok = await change({op:tag?"edit":"create",id:uid,tag:tag?.id,name:$(".field").value,color:$(".palette .active").dataset.color});
    if (ok) modal.close();
  };
}
async function change(payload) {
  try {
    await api("change",payload);
    if (payload.op!=="open") await load();
    return true;
  } catch(e) {
    notice(errorText(e));
    return false;
  }
}
function chooseTags(anchor, card) {
  if (picker.matches(":popover-open")) picker.hidePopover();
  const selected = new Set(card.tags);
  function populate() {
    picker.innerHTML = data.tags.map(t => `<button class="menu-entry" data-key="${t.id}">
        <span class="dot ${t.color}"></span><span>${esc(t.name)}</span>${selected.has(t.id)?icon("Check"):""}</button>`).join("")+
      `<button class="link" data-action="new" data-id="${card.id}">${icon("Plus")}新建标签</button>`;
  }
  populate();
  picker.onclick = async e => {
    const b = e.target.closest(".menu-entry");
    if (!b) return;
    b.disabled=true;
    const tag=Number(b.dataset.key), enabled=!selected.has(tag);
    if (await change({op:"label",id:card.id,tag,enabled})) {
      if (enabled) selected.add(tag);
      else selected.delete(tag);
      if (picker.matches(":popover-open") && picker.dataset.id===card.id) populate();
    }
    b.disabled=false;
  };
  const rect = anchor.getBoundingClientRect();
  picker.dataset.id=card.id;
  picker.showPopover();
  const down = rect.bottom+picker.offsetHeight+10<innerHeight;
  picker.style.left = Math.max(6, Math.min(rect.left,innerWidth-picker.offsetWidth-8))+"px";
  picker.style.top = Math.max(5, down?rect.bottom+5:rect.top-picker.offsetHeight-5)+"px";
}
function closeHistory() {
  clearTimeout(hideTimer);
  historyAnchor?.setAttribute("aria-expanded","false");
  historyAnchor = historyCard = null;
  pinned = false;
  if (historyPanel.matches(":popover-open")) historyPanel.hidePopover();
}
function renderHistory() {
  const dates = Object.keys(historyCard.activity).sort();
  const months = [...new Set(dates.map(day=>day.slice(0,7)))];
  const index = months.indexOf(historyMonth);
  const monthDate = new Date(historyMonth+"-01T12:00:00");
  historyPanel.innerHTML = `<div class="history-head">聊天日历<span>共 ${dates.length} 天</span>${button("hide-history","X","关闭聊天日历")}</div>
    <div class="calendar-top">
      <h3>${monthDate.getFullYear()} 年 ${monthDate.getMonth()+1} 月</h3>
      ${button("history-month","ChevronLeft","上一个有聊天的月份",index>0?'data-month="'+months[index-1]+'"':"disabled")}
      ${button("history-month","ChevronRight","下一个有聊天的月份",index<months.length-1?'data-month="'+months[index+1]+'"':"disabled")}
    </div>
    ${calendarGrid(monthDate,historyCard.activity,filters.day,true)}`;
  if (!historyPanel.matches(":popover-open")) historyPanel.showPopover();
  const rect = historyAnchor.getBoundingClientRect();
  const {offsetWidth:w,offsetHeight:h} = historyPanel;
  const below = innerHeight-rect.bottom;
  const top = below>=h+12 || below>rect.top ? rect.bottom+6 : rect.top-h-6;
  historyPanel.style.top = Math.max(6,Math.min(top,innerHeight-h-6))+"px";
  historyPanel.style.left = Math.max(6,Math.min(rect.left,innerWidth-w-6))+"px";
}
function showHistory(anchor, stick) {
  clearTimeout(hideTimer);
  if (anchor===historyAnchor) {
    if (stick && pinned) closeHistory();
    else if (stick) pinned=true;
    return;
  }
  if (!stick && (pinned || picker.matches(":popover-open"))) return;
  closeHistory();
  historyAnchor=anchor;
  pinned=stick;
  historyCard=rows[Number(anchor.closest(".card").dataset.index)];
  const older = Object.keys(historyCard.activity).filter(day=>day<ago(2)).sort();
  const day = filters.day || (historyCard.day<ago(2) ? historyCard.day : older.at(-1));
  historyMonth=day.slice(0,7);
  anchor.setAttribute("aria-expanded","true");
  renderHistory();
}
function leaveHistory() {
  if (!pinned) hideTimer=setTimeout(closeHistory,240);
}
$("#timeline").addEventListener("pointerover",e=>{
  const anchor=e.target.closest(".history-trigger");
  if (anchor && e.pointerType==="mouse" && !anchor.contains(e.relatedTarget)) showHistory(anchor,false);
});
$("#timeline").addEventListener("pointerout",e=>{
  if (historyAnchor?.contains(e.target) && !historyAnchor.contains(e.relatedTarget)) leaveHistory();
});
historyPanel.addEventListener("pointerenter",()=>clearTimeout(hideTimer));
historyPanel.addEventListener("pointerleave",leaveHistory);
window.addEventListener("resize",closeHistory);
window.addEventListener("scroll",closeHistory);
document.addEventListener("pointerdown",e=>{
  if (!e.target.closest("#history,.history-trigger")) closeHistory();
});
function showMatches(card) {
  const messages = $("#messages");
  const marks = Array.from(messages.querySelectorAll("mark"));
  if (!marks.length) {
    messages.querySelector('[data-day="'+card.day+'"]')?.scrollIntoView({block:"start"});
    return;
  }
  const controls = document.createElement("div");
  controls.className = "matches";
  controls.innerHTML = '<span></span>'+button("back-hit","ChevronLeft","上一个匹配")+button("next-hit","ChevronRight","下一个匹配");
  drawer.insertBefore(controls,messages);
  let index = marks.findIndex(m => m.closest("[data-date]").dataset.date===card.day);
  function jump(next) {
    marks[index]?.classList.remove("current");
    index = (next+marks.length)%marks.length;
    marks[index].classList.add("current");
    marks[index].scrollIntoView({block:"center"});
    controls.querySelector("span").textContent = "正文匹配  "+(index+1)+" / "+marks.length;
  }
  controls.onclick = event => {
    const b = event.target.closest("button");
    if (b) jump(index+(b.dataset.action==="back-hit"?-1:1));
    event.stopPropagation();
  };
  jump(Math.max(0,index));
}
function renderMessages(card, messages, day) {
  drawer.querySelector(".matches")?.remove();
  const dates = [...new Set(messages.map(m=>m.day))].sort();
  const index = dates.indexOf(day);
  const bar = $("#day-nav");
  bar.hidden = !day;
  if (day) {
    const d = new Date(day+"T12:00:00");
    bar.innerHTML = button("previous-day","ChevronLeft","上一个聊天日",index>0?"":"disabled")+
      `<strong>${day}　星期${"日一二三四五六"[d.getDay()]}</strong>`+
      button("next-day","ChevronRight","下一个聊天日",index<dates.length-1?"":"disabled")+
      '<button class="link" data-action="full">完整会话</button>';
    bar.onclick = e => {
      const action = e.target.closest("button")?.dataset.action;
      if (!action) return;
      e.stopPropagation();
      const next = action==="full" ? "" : dates[index+(action==="next-day"?1:-1)];
      renderMessages({...card, day},messages,next);
    };
  }
  const terms = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = day ? messages.filter(m=>m.day===day) : messages;
  const regularDays = new Set(visible.filter(m=>m.role!=="progress").map(m=>m.day));
  const picked = visible.filter(m => m.role!=="progress" || m.hiddenMatch || !regularDays.has(m.day) ||
      terms.some(t=>m.text.toLowerCase().includes(t)));
  $("#messages").innerHTML = picked.map((m,i) =>
    (!day && m.day!==picked[i-1]?.day ? `<h3 data-day="${m.day}">${m.day}</h3>` : "")+
    `<div class="message ${m.role}" data-date="${m.day}"><b>${m.role==="user"?"我":"Codex"} · ${timeOf(m.ms)}</b>
      <p>${matchedText(m.text,m.hiddenMatch)}</p></div>`).join("") || "当天暂时没有可显示的消息";
  $("#messages").scrollTop = 0;
  showMatches(day ? {...card, day} : card);
}
async function preview(card, day=filters.day) {
  closeHistory();
  const ticket = ++detailRequest;
  document.body.append(toast);
  drawer.dataset.id = card.id;
  drawer.innerHTML = header(card.title)+`<div class="actions">
    <button data-action="copy" class="secondary">${icon("Copy")}复制链接</button>
    <button class="primary" data-action="open">在 Codex 打开 ${icon("ArrowUpRight")}</button>
    </div><div id="day-nav" hidden></div><div id="messages">读取会话中…</div>`;
  drawer.showModal();
  try {
    const messages = await api("detail",{id:card.id,q:filters.q});
    if (ticket!==detailRequest || !drawer.open) return;
    renderMessages(card,messages,day);
  } catch(e) {
    if (ticket===detailRequest) $("#messages").textContent=errorText(e);
  }
}
function help() {
  displayModal(header("使用拾光")+`
    <p><strong>查找会话</strong>　按 ⌘ K 搜索标题、正文、项目和标签。多个关键词用空格分开。日历上的蓝点代表当天有匹配的会话。</p>
    <p><strong>按日期筛选</strong>　展开左侧「按日期」，选择月份和聊天日。筛选时，数字依次显示匹配数和当天总数。点击「查看当天全部」可保留日期并清除其他条件。</p>
    <p><strong>按天回看</strong>　每条会话只显示一次。点击彩色时间标记回看当天消息，悬停或点击日历查看其他聊天日。预览中可以切换日期、展开完整会话或跳回 Codex。</p>
    <p><strong>整理记录</strong>　点击星标收藏，点击卡片里的 ＋ 调整标签。初始标签由标题和提问中的关键词生成，手动选择优先。悬停侧栏标签可改名或删除。</p>
    <p><strong>桌面入口</strong>　点击小猫打开拾光，拖动可换位置。右键小猫或点击菜单栏图标可管理桌宠。</p>
    <p><strong>本机数据</strong>　消息来自本机 Codex。收藏和标签保存在 ~/Library/Application Support/ChatShelf/labels.sqlite。</p>
  `);
}
document.addEventListener("click",async e=>{
  if (e.target===drawer || e.target===modal) {
    const rect=e.target.getBoundingClientRect();
    if (e.clientX<rect.left || e.clientX>rect.right || e.clientY<rect.top || e.clientY>rect.bottom) e.target.close();
    return;
  }
  if (!e.target.closest("#right,.small-filter")) $("#right").classList.remove("show");
  const b = e.target.closest("[data-action]"), cardNode=e.target.closest(".card");
  const card = cardNode && rows[Number(cardNode.dataset.index)];
  if (!b) {
    if (card) preview(card);
    return;
  }
  e.preventDefault();
  const action = b.dataset.action, tag=Number(b.closest("[data-tag]")?.dataset.tag);
  const id = b.closest("[data-id]")?.dataset.id;
  if (action==="close") return b.closest("dialog").close();
  if (action==="menu" || action==="close-rail") return document.body.classList.toggle("expanded");
  if (action==="new") return editTag(null,id);
  if (action==="refresh") return load(true);
  if (action==="help") return help();
  if (!data) return;
  switch(action) {
    case "browse-days":
      dateBrowser.hidden = !dateBrowser.hidden;
      return renderDayBrowser(filters.day.slice(0,7) || dateMonth.value);
    case "older-month": case "newer-month":
      dateMonth.selectedIndex += action==="older-month" ? 1 : -1;
      return renderDayBrowser();
    case "open": return change({op:"open",id});
    case "history": return showHistory(b,true);
    case "hide-history": return closeHistory();
    case "history-month":
      pinned=true;
      historyMonth=b.dataset.month;
      return renderHistory();
    case "history-day": return preview(historyCard,b.dataset.key);
    case "thread-day": return preview(card,b.dataset.key);
    case "copy":
      try {
        await navigator.clipboard.writeText("codex://threads/"+id);
        notice("已复制会话链接");
      } catch {notice("请允许 Chrome 写入剪贴板");}
      return;
    case "star": return change({op:"star",id,enabled:!card.starred});
    case "pick": return chooseTags(b,card);
    case "edit": return editTag(data.tags.find(t=>t.id===tag));
    case "topic": return navigate("all", filters.tag===tag?null:tag);
    case "scope": return navigate(b.dataset.scope);
    case "view-day": return navigate("all",null,true);
    case "all": return navigate();
    case "more-projects": showProjects=!showProjects; return renderProjects();
    case "filters": return $("#right").classList.toggle("show");
    case "project":
      filters.project=filters.project===b.dataset.project?"":b.dataset.project;
      topOfFeed(); return load();
    case "clear-project":filters.project=""; topOfFeed(); return load();
    case "clear-filters": resetDate(); filters.project=""; search.value=""; filters.q=""; topOfFeed(); return load();
    case "search-all":
      resetDate();
      Object.assign(filters,{scope:"all",tag:null,project:""});
      topOfFeed();
      return load();
    case "clear-search": search.value=""; search.focus(); search.dispatchEvent(new Event("input")); return;
    case "prev": case "next":
      month=new Date(month.getFullYear(),month.getMonth()+(action==="prev"?-1:1),1);
      return renderCalendar();
    case "clear-date":resetDate(); break;
    case "date":
      filters.day=filters.day===b.dataset.key?"":b.dataset.key;
      dateMonth.value=b.dataset.key.slice(0,7);
      filters.range=0; month=new Date(b.dataset.key+"T12:00:00"); break;
    case "range":
      filters.range=filters.range===Number(b.dataset.n)?0:Number(b.dataset.n);
      filters.day="";month=new Date();break;
    case "sort":ascending=!ascending;topOfFeed();return renderTimeline();
    case "compact": case "normal":
      compact=action==="compact";localStorage.setItem("layout",action);return renderTimeline();
    case "more":limit+=60;return renderTimeline();
  }
  topOfFeed();
  load();
});
search.addEventListener("input",()=>{
  filters.q = search.value.trim();
  topOfFeed();
  renderFilters();
  clearTimeout(debounce);
  revision++;
  debounce=setTimeout(()=>load(),145);
});
document.addEventListener("keydown",e=>{
  if (drawer.open || modal.open) return;
  if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==="k" || e.key==="/" && e.target!==search) {
    e.preventDefault();
    search.focus();search.select();
  }
  if (e.key==="Enter" && e.target.matches(".card")) preview(rows[Number(e.target.dataset.index)]);
  if (e.key==="Escape") {
    closeHistory();
    document.body.classList.remove("expanded");
    $("#right").classList.remove("show");
    if (e.target===search) $("#reset-search").click();
  }
});
function sync() {
  if (!document.hidden && !drawer.open && !modal.open && !historyAnchor && !picker.matches(":popover-open")) load(false,true);
}
window.addEventListener("focus",sync);
setInterval(sync,30000);
load();
