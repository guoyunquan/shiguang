"""Read Codex's local conversation projection. Keep text in memory only."""
import json
import re
import sqlite3
import time
import uuid
from compression import zstd
from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from threading import Lock

CODEX = Path.home() / ".codex"
DATA = Path.home() / "Library/Application Support/ChatShelf"
COLORS = ("blue", "green", "orange", "purple", "pink", "cyan", "yellow", "gray")
TOPICS = [
    ("开发", "blue", r"编程|写代码|实现功能|重构|refactor"),
    ("排查", "orange", r"排查|报错|故障|异常|debug|traceback"),
    ("文档", "purple", r"文档|说明书|使用指南|readme|markdown"),
    ("测试", "green", r"测试|用例|单测|pytest|junit"),
    ("发布部署", "cyan", r"部署|上线|发布版本|流水线|deploy"),
    ("写作", "pink", r"润色|翻译|写作|文案|周报"),
]
URL_PARAMS = re.compile(
    r'(?i)((?:https?://|(?<![\w.-])(?:[a-z0-9_-]+\.)+[a-z]{2,63}(?=[:/?]))'
    r'[^\s?#)\]<>]*)\?[^\s)<>\]]+'
)
SECRETS = re.compile(r'''(?i)(\b(?:client_secret|access_token|refresh_token|api[_-]?key|password|authorization|token)\b["']?\s*[:=]\s*["']?(?:bearer\s+)?|bearer\s+)[^\s,;'"&]+''')
MARKUP = re.compile(r"\[([^\]]{1,300})\]\([^)]{1,900}\)|[*#" + chr(96) + r"]+|\s+")
SPACES = re.compile(r"\s+")


def clean(text):
    text = text.strip()
    if text.startswith("<heartbeat>"):
        # The automation trigger contains scheduling instructions, not a user question.
        message = re.search(r"<message>(.*?)</message>", text, re.S)
        if not message:
            return ""
        text = message[1].strip() or "自动检查已完成"
    elif text.startswith("<send_user_message_question_reply>"):
        raw = text.partition(">")[2].partition("</send_user_message_question_reply>")[0]
        try:
            answers = json.loads(raw)
            text = "\n".join(f"{a['question']}\n{a['answer']}" for a in answers)
        except (ValueError, KeyError, TypeError):
            text = raw
    elif text.startswith("<in-app-browser-context"):
        text = re.sub(r"^<in-app-browser-context\b.*?</in-app-browser-context>", "", text, flags=re.S).strip()
    elif text.startswith(("<command-message>", "<command-name>")):
        args = re.search(r"<command-args>(.*?)</command-args>", text, re.S)
        name = re.search(r"<command-name>(.*?)</command-name>", text, re.S)
        text = " ".join(part[1] for part in (name, args) if part).strip() or text
    if text.startswith("# Files mentioned"):
        text = text.split("## My request:\n")[-1].strip()
    return text


def redact(text):
    text = URL_PARAMS.sub(r"\1?…", text)
    return SECRETS.sub(r"\1••••", text)


def preview(text):
    return SPACES.sub(" ", MARKUP.sub(lambda m: m[1] or " ", text)).strip()


def iso_day(ms):
    return datetime.fromtimestamp(ms / 1000).date().isoformat()


def source(prefix):
    path = max(CODEX.glob(prefix + "_[0-9]*.sqlite"), key=lambda p: int(p.stem.split("_")[-1]), default=None)
    return path.as_uri() + "?mode=ro" if path else None


def project_name(path):
    if "/Documents/Codex/" in path or not path or path == str(Path.home()):
        return "独立会话"
    return Path(path).name or "独立会话"


@dataclass(slots=True)
class Message:
    ms: int
    role: str
    text: str
    lower: str = field(init=False, repr=False)

    def __post_init__(self):
        # Only the in-memory matcher sees the unredacted source.
        self.lower = self.text.lower()
        self.text = redact(self.text)

    def hidden_match(self, terms):
        return any(t in self.lower and t not in self.text.lower() for t in terms)


@dataclass
class Conversation:
    uid: str
    version: tuple
    title: str
    project: str
    archived: bool
    days: dict
    suggested: set


def read_rollout(path):
    """Recover conversations without a message projection, including compressed ones."""
    if not path:
        return {}
    path = Path(path)
    if not path.exists():
        path = Path(str(path) + ".zst")
    if not path.is_file() or not path.resolve().is_relative_to(CODEX.resolve()):
        return {}
    days = defaultdict(list)
    reader = zstd.open if path.suffix == ".zst" else open
    with reader(path, "rb") as stream:
        for line in stream:
            if b'"response_item"' not in line or b'"message"' not in line:
                continue
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            item = event["payload"]
            role = item.get("role")
            if event["type"] != "response_item" or item.get("type") != "message" or role not in ("user", "assistant"):
                continue
            value = clean("\n".join(p.get("text","") for p in item["content"]))
            if not value or value.startswith(("# AGENTS.md", "<environment_context>", "<turn_aborted>", "<subagent_notification>")):
                continue
            if item.get("phase") == "commentary":
                role = "progress"
            ms = int(datetime.fromisoformat(event["timestamp"]).timestamp() * 1000)
            days[iso_day(ms)].append(Message(ms, role, value))
    return dict(days)


def read_messages(db, row, has_history):
    days = defaultdict(list)
    query = """SELECT created_at_ms, item_type, item_json FROM history.thread_items
               WHERE thread_id=? AND item_type IN ('userMessage','agentMessage')
               ORDER BY rollout_ordinal"""
    items = db.execute(query, (row["id"],)) if has_history else ()
    for ms, kind, encoded in items:
        item = json.loads(encoded)
        if kind == "userMessage":
            role = "user"
            parts = item.get("content") or []
            value = "\n".join(p["text"] for p in parts if p.get("text"))
            if not value and parts:
                value = "〔图片或附件〕"
        else:
            role = "progress" if item.get("phase") == "commentary" else "assistant"
            value = item.get("text") or ""
        value = clean(value)
        if value:
            ms = ms or row["created_at"] * 1000
            days[iso_day(ms)].append(Message(ms, role, value))
    if not days:
        days.update(read_rollout(row["rollout_path"]))
    if not days:
        text = clean(row["first_user_message"] or row["title"] or "")
        if text:
            ms = row["created_at"] * 1000
            days[iso_day(ms)].append(Message(ms, "user", text))
    return dict(days)


def tags_db():
    db = sqlite3.connect(DATA / "labels.sqlite")
    db.execute("PRAGMA foreign_keys=ON")
    db.row_factory = sqlite3.Row
    return db


def setup():
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(tags_db()) as db, db:
        (DATA / "labels.sqlite").chmod(0o600)
        db.executescript("""
            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE,
                color TEXT NOT NULL, rule TEXT
            );
            CREATE TABLE IF NOT EXISTS choices (
                uid TEXT, tag INTEGER REFERENCES tags(id) ON DELETE CASCADE,
                enabled INTEGER NOT NULL, PRIMARY KEY(uid,tag)
            );
            CREATE TABLE IF NOT EXISTS stars (uid TEXT PRIMARY KEY);
        """)
        if db.execute("PRAGMA user_version").fetchone()[0] == 0:
            db.executemany("INSERT INTO tags(name,color,rule) VALUES(?,?,?)", TOPICS)
            db.execute("PRAGMA user_version=1")


def search_terms(query):
    return query.lower().split()[:10]


def day_excerpt(messages, terms, missing):
    if any(not any(term in m.lower for m in messages) for term in missing):
        return None
    primary = [m for m in messages if m.role == "user"]
    meaningful = [m for m in primary if len(m.text) >= 12 and not m.text.startswith("<task-notification")]
    snippet = (meaningful or primary or messages)[-1]
    if terms:
        # Prefer a matching question or final reply over background progress.
        matches = [m for m in messages if any(t in m.lower for t in (missing or terms))]
        if matches:
            snippet = max(matches, key=lambda m: (sum(t in m.lower for t in terms),
                                                  m.role == "user", m.role != "progress", m.ms))
    sample = snippet.text
    hidden = snippet.hidden_match(terms)
    display = sample.lower()
    if hidden:
        index = max(0, display.find("?…"))
    else:
        index = min((pos for t in terms if (pos := display.find(t)) >= 0), default=0)
    sample = ("…" if index > 55 else "") + sample[max(0, index-55):index+330]
    return preview(sample), sum(t in snippet.lower for t in terms), hidden


class Library:
    def __init__(self):
        setup()
        self.lock = Lock()
        self.chats = {}
        self.last_sync = 0

    def refresh(self, force=False):
        with self.lock:
            if not force and time.monotonic() - self.last_sync < 4 and self.chats:
                return
            state = source("state")
            if not state:
                raise RuntimeError("未找到 Codex 本地会话库，请先打开 Codex 并创建会话。")
            with closing(sqlite3.connect(state, uri=True, timeout=3)) as db, closing(tags_db()) as local:
                db.row_factory = sqlite3.Row
                history = source("thread_history")
                history_tables = set()
                if history:
                    db.execute("ATTACH DATABASE ? AS history", (history,))
                    history_tables = {row["name"] for row in db.execute(
                        "SELECT name FROM history.sqlite_master WHERE type='table'")}
                db.execute("PRAGMA query_only=ON")
                rules = [(tag, re.compile(rule, re.I)) for tag, rule in local.execute(
                    "SELECT id,rule FROM tags WHERE rule IS NOT NULL")]
                # Some Codex builds only store the session file and the thread list.
                columns = {row["name"] for row in db.execute("PRAGMA table_info(threads)")}
                name = "name" if "name" in columns else "NULL AS name"
                first = "first_user_message" if "first_user_message" in columns else "NULL AS first_user_message"
                updated = "updated_at_ms" if "updated_at_ms" in columns else "updated_at * 1000 AS updated_at_ms"
                main_threads = "AND agent_path IS NULL" if "agent_path" in columns else ""
                rows = db.execute(f"""
                    SELECT id,{name},title,{first},cwd,archived,created_at,rollout_path,{updated}
                    FROM threads WHERE source NOT LIKE '%subagent%' {main_threads}
                    ORDER BY updated_at DESC
                """).fetchall()
                revisions = {}
                if "thread_history_projection_state" in history_tables:
                    revisions = {row["thread_id"]: tuple(row) for row in db.execute(
                        "SELECT * FROM history.thread_history_projection_state")}
                chats = {}
                for row in rows:
                    uid = row["id"]
                    try:
                        uuid.UUID(uid)
                    except ValueError:
                        continue
                    version = (row["updated_at_ms"], revisions.get(uid), row["name"], row["title"],
                               row["rollout_path"], row["archived"], row["cwd"])
                    old = self.chats.get(uid)
                    if old and old.version == version:
                        chats[uid] = old
                        continue
                    days = read_messages(db, row, "thread_items" in history_tables)
                    if not days:
                        continue
                    raw_title = row["name"] or row["title"] or row["first_user_message"] or ""
                    title = preview(redact(clean(raw_title)))[:120] or "未命名会话"
                    # Restrict auto classification to titles and user-authored questions.
                    questions = [title] + [m.text[:1500] for msgs in days.values() for m in msgs if m.role == "user"]
                    suggested = {tag for tag, rule in rules if any(rule.search(q) for q in questions)}
                    chats[uid] = Conversation(uid, version, title, project_name(row["cwd"]),
                                              bool(row["archived"]), days, suggested)
                self.chats = chats
                self.last_sync = time.monotonic()

    def snapshot(self, args):
        self.refresh(args.get("refresh") is True)
        chats = self.chats
        with closing(tags_db()) as db:
            db.execute("BEGIN")
            stars = {r[0] for r in db.execute("SELECT uid FROM stars")}
            tags = {r["id"]: dict(r) for r in db.execute("SELECT id,name,color,rule IS NOT NULL AS smart FROM tags")}
            choices = defaultdict(dict)
            for uid, tag, enabled in db.execute("SELECT uid,tag,enabled FROM choices"):
                choices[uid][tag] = enabled
        terms = search_terms(args.get("q", ""))
        scope = args.get("scope", "all")
        day_filter = args.get("day", "")
        since = args.get("since", "")
        totals, projects, calendar, tag_counts = Counter(), Counter(), Counter(), Counter()
        all_days = Counter()
        results = []
        for chat in chats.values():
            all_days.update(chat.days.keys())
            uid = chat.uid
            star = uid in stars
            labels = {k: t["name"] for k,t in tags.items() if choices[uid].get(k, k in chat.suggested)}
            tag_counts.update(labels.keys())
            scopes = dict(all=True, stars=star, archive=chat.archived, empty=not labels)
            totals.update(scopes)
            if not scopes.get(scope) or (args.get("tag") and args["tag"] not in labels):
                continue
            info = " ".join([chat.title, chat.project, *labels.values()]).lower()
            missing = [term for term in terms if term not in info]
            matches = {day: result for day, messages in chat.days.items()
                       if (result := day_excerpt(messages, terms, missing)) is not None}
            if not matches:
                continue
            in_project = not args.get("project") or chat.project == args["project"]
            if in_project:
                calendar.update(matches.keys())
            visible = [day for day in matches if (not day_filter or day == day_filter) and day >= since]
            if not visible:
                continue
            projects[chat.project] += 1
            if not in_project:
                continue
            # Keep every active date available even when only one day's text matches.
            activity = {day: max(m.ms for m in messages) for day, messages in chat.days.items()}
            day = max(visible, key=lambda d: (matches[d][1], d))
            results.append(dict(id=uid, title=chat.title, day=day, ms=activity[max(visible)],
                                activity=activity, excerpt=matches[day][0], hiddenMatch=matches[day][2], project=chat.project,
                                archived=chat.archived, starred=star, tags=list(labels)))
        return dict(cards=results, days=calendar, allDays=all_days, counts=totals, projects=projects.most_common(),
                    tags=[dict(t, count=tag_counts[k]) for k,t in tags.items()])

    def detail(self, uid, query=""):
        self.refresh()
        chat = self.chats.get(uid)
        if not chat:
            raise ValueError("找不到这条会话，请刷新后重试")
        terms = search_terms(query)
        return [dict(ms=m.ms, role=m.role, text=m.text, day=day, hiddenMatch=m.hidden_match(terms))
                for day, messages in sorted(chat.days.items()) for m in messages]

    def update(self, data):
        op, uid, tag = data.get("op"), data.get("id"), data.get("tag")
        if op in ("star","label","open") or uid:
            self.refresh()
            if uid not in self.chats:
                raise ValueError("会话已失效，请刷新")
        if op == "open":
            import subprocess
            subprocess.run(["/usr/bin/open", "codex://threads/" + uid], check=True, timeout=6)
            return {}
        with closing(tags_db()) as db, db:
            if op == "star":
                query = "INSERT OR IGNORE INTO stars VALUES(?)" if data["enabled"] else "DELETE FROM stars WHERE uid=?"
                db.execute(query, (uid,))
            elif op == "delete":
                db.execute("DELETE FROM tags WHERE id=?", (tag,))
            elif op in ("create","edit"):
                name = data["name"].strip()
                color = data["color"]
                if not 1 <= len(name) <= 30 or color not in COLORS:
                    raise ValueError("标签名称需要 1–30 个字")
                if op == "create":
                    tag = db.execute("INSERT INTO tags(name,color) VALUES(?,?)", (name, color)).lastrowid
                else:
                    db.execute("UPDATE tags SET name=?,color=? WHERE id=?", (name, color, tag))
            elif op != "label":
                raise ValueError("未知操作")
            if op == "label" or (op == "create" and uid):
                db.execute("INSERT OR REPLACE INTO choices VALUES(?,?,?)", (uid, tag, int(data.get("enabled", True))))
        return dict(tag=tag)
