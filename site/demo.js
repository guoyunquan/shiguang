'use strict';

// This sample never reads Codex data or sends the search text anywhere.
const samples = [
  {
    name: '写个番茄钟', tag: '开发', saved: true,
    chats: [
      [0, '15:26', '休息的时候，能不能让猫从屏幕边上探个头？', '好。休息时露出两只耳朵，点一下小猫就收回去。'],
      [1, '10:42', '每专心工作 25 分钟，就给小猫一条小鱼干。', '我把计数放在小猫旁边了。一天结束时，可以看看攒了几条。']
    ]
  },
  {
    name: '周末去哪儿散步', tag: '生活', saved: false,
    chats: [
      [1, '18:03', '想从旧书店走到湖边，路上最好能买杯咖啡。', '从书店出来穿过梧桐巷，拐角有家咖啡店。沿河再走十分钟就到湖边了。'],
      [2, '12:19', '周末想在家附近散步，一个小时能走回来。', '按四公里来规划吧。有没有一定想去的地方？']
    ]
  },
  {
    name: '给照片批量改名', tag: '开发', saved: false,
    chats: [
      [2, '09:15', '照片按拍摄日期改名，遇到重名的先别覆盖。', '我加了预览。重名的文件会先标出来，确认后再统一加序号。']
    ]
  }
];
const days = ['今天', '昨天', '前天'];
const $ = selector => document.querySelector(selector);
const query = $('#query');
const modal = $('#preview');
let scope = 'all';
let day = 'all';
const favorites = new Set();

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function button(text, click, className) {
  const el = node('button', text, className);
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
}

function highlight(el, value, words) {
  const lower = value.toLowerCase();
  let from = 0;
  while (from < value.length) {
    const next = words.map(word => [lower.indexOf(word, from), word.length])
      .filter(hit => hit[0] >= 0).sort((a, b) => a[0] - b[0])[0];
    if (!next) break;
    const [start, size] = next;
    el.append(value.slice(from, start), node('mark', value.slice(start, start + size)));
    from = start + size;
  }
  el.append(value.slice(from));
}

function preview(item, first, words) {
  $('#chat-title').textContent = item.name;
  const tabs = $('.days');
  tabs.replaceChildren();
  function select(chat) {
    const [date, time, ask, reply] = chat;
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', tab.dataset.date === String(date));
    const messages = $('.messages');
    messages.replaceChildren();
    for (const [role, text] of [['你 · ' + time, ask], ['Codex', reply]]) {
      const p = node('p');
      highlight(p, text, words);
      messages.append(node('b', role), p);
    }
  }
  for (const chat of item.chats) {
    const tab = button(days[chat[0]], () => select(chat));
    tab.dataset.date = chat[0];
    tabs.append(tab);
  }
  select(first);
  modal.showModal();
}

function card(item, current, words) {
  const el = node('div', null, 'chat');
  const row = node('div', null, 'line');
  const open = () => preview(item, current, words);
  const name = button('', open);
  highlight(name, item.name, words);
  const tag = button(item.tag, () => filter('scope', item.tag), 'tag' + (item.tag === '生活' ? ' life' : ''));
  const star = button('', () => {
    if (favorites.has(item)) favorites.delete(item);
    else favorites.add(item);
    const position = [...$('#list').children].indexOf(el);
    render();
    const stars = document.querySelectorAll('.star');
    (stars[Math.min(position, stars.length - 1)] || $('[data-scope="fav"]')).focus({preventScroll:true});
  }, 'star');
  star.innerHTML = '<svg aria-hidden="true"><use href="assets/icons.svg#Star"/></svg>';
  star.setAttribute('aria-pressed', favorites.has(item));
  star.setAttribute('aria-label', '收藏「' + item.name + '」');
  row.append(name, tag, star);
  const snippet = button('', open, 'snippet');
  const message = current.slice(2).find(text => words.some(w => text.toLowerCase().includes(w))) || current[2];
  highlight(snippet, message, words);
  const meta = node('div', null, 'meta');
  for (const chat of item.chats) {
    const badge = button(days[chat[0]] + ' ' + chat[1], () => preview(item, chat, words));
    badge.dataset.index = chat[0];
    meta.append(badge);
  }
  el.append(row, snippet, meta);
  return el;
}

function inScope(item, key) {
  return key === 'all' || (key === 'fav' ? favorites.has(item) : key === item.tag);
}

function render() {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  const list = $('#list');
  list.replaceChildren();
  for (const control of document.querySelectorAll('aside button')) {
    const key = control.dataset.scope;
    control.setAttribute('aria-pressed', scope === key);
    control.querySelector('small').textContent = samples.filter(item => inScope(item, key)).length;
  }
  for (const b of document.querySelectorAll('[data-day]')) b.setAttribute('aria-pressed', b.dataset.day === day);
  for (const item of samples) {
    if (!inScope(item, scope)) continue;
    const chat = item.chats.find(([date, , ask, reply]) => {
      if (day !== 'all' && day !== String(date)) return false;
      const haystack = [item.name, item.tag, ask, reply].join(' ').toLowerCase();
      return words.every(word => haystack.includes(word));
    });
    if (chat) list.append(card(item, chat, words));
  }
  $('#count').textContent = list.children.length + ' 条';
  if (!list.children.length) {
    const empty = node('div', null, 'empty');
    empty.append(node('p', scope === 'fav' && !favorites.size ? '点亮聊天旁边的星星，就会出现在这里。' : '这几段示例里没找到。'),
      button('看看全部示例', () => resetFilters()));
    list.append(empty);
  }
}

function filter(key, value) {
  if (key === 'day') day = value;
  else scope = value;
  render();
}
function resetFilters(value = '') {
  scope = day = 'all';
  query.value = value;
  render();
}
function reset() {
  favorites.clear();
  samples.filter(item => item.saved).forEach(item => favorites.add(item));
  resetFilters();
}
for (const key of ['scope', 'day']) {
  for (const b of document.querySelectorAll('[data-' + key + ']')) {
    b.addEventListener('click', () => filter(key, b.dataset[key]));
  }
}
query.addEventListener('input', render);
$('#reset').addEventListener('click', reset);
$('.example').addEventListener('click', e => {
  resetFilters(e.currentTarget.dataset.query);
  query.focus({preventScroll:true});
});
document.addEventListener('keydown', e => {
  if (!modal.open && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    query.focus();
    query.select();
  }
});
modal.addEventListener('click', e => {
  const box = modal.getBoundingClientRect();
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) modal.close();
});

let timer;
for (const copy of document.querySelectorAll('.copy')) {
  copy.addEventListener('click', async () => {
    const code = copy.parentElement.querySelector('code');
    const feedback = $('#feedback');
    try {
      await navigator.clipboard.writeText(code.textContent);
      feedback.textContent = '已复制，粘贴到终端就好。';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      feedback.textContent = '命令已选中，按 ⌘ C 复制。';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { feedback.textContent = ''; }, 2400);
  });
}
reset();
