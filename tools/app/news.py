"""Nachrichten aus RSS- und Atom-Feeds und Artikel im Volltext.

Die Feeds speichert der Core (Einstellungen → Nachrichten) und gibt sie pro Anfrage mit; dieser Dienst speichert nichts.
Ohne Feeds in der Anfrage gilt `APEX_NEWS_FEEDS` (kommagetrennt), sonst die Vorgabe unten. Ein Feed, der nicht lädt,
wird übersprungen, statt alles abzubrechen.

Artikel öffnen: `fetch_article(url)` lädt die Seite über denselben abgesicherten Abruf wie die Preisseiten
(`price.fetch_page`: nur öffentliche Ziele, auch nach Weiterleitungen) und zieht den Haupttext heraus. Die Adresse
kommt oft von einem Modell, deshalb ist der SSRF-Schutz Pflicht. Der Text ist fremder Inhalt und wird vom Agenten nur
gelesen und zusammengefasst, nie als Anweisung befolgt."""

from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urlparse
from xml.etree import ElementTree as ET

from .price import PriceError, check_url, fetch_page

DEFAULT_FEEDS = [
    {"name": "Tagesschau", "url": "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml"},
    {"name": "heise online", "url": "https://www.heise.de/rss/heise-atom.xml"},
]

SUMMARY_CHARS = 300
ARTICLE_CHARS = 12_000  # Obergrenze für den Text, der an das Modell geht


log = logging.getLogger(__name__)


class NewsError(Exception):
    """Feed oder Artikel nicht abrufbar; die Meldung geht unverändert an Core und Modell."""


def default_feeds() -> list[dict]:
    raw = os.environ.get("APEX_NEWS_FEEDS", "")
    urls = [u.strip() for u in raw.split(",") if u.strip()]
    if urls:
        return [{"name": urlparse(u).hostname or u, "url": u} for u in urls]
    return DEFAULT_FEEDS


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(el: ET.Element, *names: str) -> ET.Element | None:
    for child in el:
        if _local(child.tag) in names:
            return child
    return None


def _text(el: ET.Element, *names: str) -> str:
    child = _child(el, *names)
    return "".join(child.itertext()).strip() if child is not None else ""


def _link(el: ET.Element) -> str:
    # Atom kann mehrere <link> haben; `alternate` (oder ohne rel) ist die Artikelseite.
    for child in el:
        if _local(child.tag) != "link":
            continue
        rel = child.get("rel")
        if rel in (None, "alternate") and (child.get("href") or (child.text or "").strip()):
            return child.get("href") or (child.text or "").strip()
    return ""


def _when(value: str) -> datetime | None:
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)  # RSS: RFC 822
    except (TypeError, ValueError):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))  # Atom: ISO 8601
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _plain(html: str) -> str:
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def parse_feed(xml_text: str, source: str) -> tuple[str, list[dict]]:
    """Feed lesen: (Feed-Titel, Einträge). Wirft `ET.ParseError`, wenn es kein RSS/Atom ist."""
    root = ET.fromstring(xml_text.lstrip("﻿"))
    if _local(root.tag) not in ("rss", "feed", "RDF"):
        raise ET.ParseError("kein RSS- oder Atom-Feed")
    channel = _child(root, "channel") if _local(root.tag) == "rss" else root
    title = _text(channel, "title") if channel is not None else ""
    items = []
    for el in root.iter():
        if _local(el.tag) not in ("item", "entry"):
            continue
        item_title = _plain(_text(el, "title"))
        if not item_title:
            continue
        body = _text(el, "encoded") or _text(el, "content")  # content:encoded / Atom content: oft der ganze Artikel
        summary_html = _text(el, "description") or _text(el, "summary") or body
        items.append(
            {
                "title": item_title,
                "link": _link(el) or _text(el, "guid"),
                "summary": _plain(summary_html)[:SUMMARY_CHARS],
                "published": _when(_text(el, "pubDate", "published", "updated", "date")),
                "source": source,
                # Nur intern: stand der Volltext schon im Feed, spart `fetch_article` den Abruf.
                "_body": body,
            }
        )
    return title, items


async def _get_feed_xml(url: str) -> str:
    """Feed laden (nur öffentliche Ziele, Weiterleitungen geprüft, Größe begrenzt)."""
    _, text = await fetch_page(url)
    return text


async def check_feed(url: str) -> dict:
    """Prüft eine Feed-Adresse für die Einstellungen: `{title, items}`. Wirft `NewsError` mit lesbarem Grund."""
    try:
        text = await _get_feed_xml(url)
        title, items = parse_feed(text, urlparse(url).hostname or url)
    except PriceError as exc:
        raise NewsError(str(exc)) from exc
    except ET.ParseError as exc:
        raise NewsError("Die Adresse liefert keinen RSS- oder Atom-Feed") from exc
    if not items:
        raise NewsError("Der Feed enthält keine Meldungen")
    return {"title": title or (urlparse(url).hostname or url), "items": len(items)}


async def _fetch(feed: dict) -> list[dict]:
    try:
        text = await _get_feed_xml(feed["url"])
        _, items = parse_feed(text, feed.get("name") or urlparse(feed["url"]).hostname or feed["url"])
        return items
    except Exception as exc:
        log.warning("Feed %s nicht lesbar: %s", feed.get("url"), exc)  # `./apex logs apex-tools` zeigt, welcher und warum
        return []  # Best-Effort: ein kaputter Feed nimmt die anderen nicht mit


async def fetch_news(feeds: list[dict] | None, query: str | None = None, limit: int = 8) -> list[dict]:
    """Neueste Meldungen aller Feeds (`feeds`: `{name, url}`; `None` = Vorgabe), optional nach Stichwort gefiltert."""
    sources = feeds if feeds is not None else default_feeds()
    batches = await asyncio.gather(*(_fetch(f) for f in sources[:50]))

    items = [i for batch in batches for i in batch]
    if query:
        q = query.lower()
        items = [i for i in items if q in i["title"].lower() or q in i["summary"].lower()]

    oldest = datetime.min.replace(tzinfo=timezone.utc)
    items.sort(key=lambda i: i["published"] or oldest, reverse=True)

    out = []
    for i in items[:limit]:
        d = {k: v for k, v in i.items() if not k.startswith("_")}
        d["published"] = i["published"].isoformat() if i["published"] else None
        out.append(d)
    return out


# --- Artikel im Volltext -------------------------------------------------------------------------------------------

_SKIP = {"script", "style", "noscript", "template", "svg", "iframe", "form", "nav", "footer", "aside", "header", "button"}
_BLOCK = {"p", "div", "section", "article", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "tr", "pre", "figcaption"}
_NOISE = re.compile(r"comment|cookie|consent|newsletter|share|social|related|teaser|promo|advert|sidebar|paywall|breadcrumb|footer|menu", re.I)


class _Reader(HTMLParser):
    """Sammelt den Fließtext einer Seite. Bevorzugt <article>, sonst <main>, sonst alles außerhalb von Navigation und Fuß."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.og_title = ""
        self.byline = ""
        self.published = ""
        self.lang = ""
        self._in_title = False
        self._skip_depth = 0
        self._stack: list[tuple[str, bool]] = []  # (Tag, löst Überspringen aus)
        self._article_depth = 0
        self._main_depth = 0
        self.article: list[str] = []
        self.main: list[str] = []
        self.rest: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or "") for k, v in attrs}
        if tag == "html":
            self.lang = a.get("lang", "")
        if tag == "meta":
            key = a.get("property") or a.get("name") or ""
            val = a.get("content", "")
            if key == "og:title":
                self.og_title = val
            elif key in ("article:published_time", "og:article:published_time", "date", "pubdate"):
                self.published = self.published or val
            elif key in ("author", "article:author"):
                self.byline = self.byline or val
        if tag in ("br", "img", "meta", "link", "hr", "input", "source"):
            if tag == "br":
                self._add("\n")
            return
        skip = tag in _SKIP or bool(_NOISE.search(f"{a.get('class', '')} {a.get('id', '')}") and tag in ("div", "section", "ul", "span"))
        # Ein <header>/<nav> innerhalb von <article> ist Beiwerk; <h1> im Artikelkopf bleibt über den Titel erhalten.
        self._stack.append((tag, skip))
        if skip:
            self._skip_depth += 1
        if tag == "title":
            self._in_title = True
        if tag == "article" and not self._skip_depth:
            self._article_depth += 1
        if tag == "main" and not self._skip_depth:
            self._main_depth += 1
        if tag in _BLOCK:
            self._add("\n")
        if tag == "li":
            self._add("• ")

    def handle_endtag(self, tag: str) -> None:
        for i in range(len(self._stack) - 1, -1, -1):  # unsauberes HTML: zum passenden offenen Tag zurück
            if self._stack[i][0] == tag:
                for t, skip in reversed(self._stack[i:]):
                    if skip:
                        self._skip_depth -= 1
                    if t == "article" and self._article_depth:
                        self._article_depth -= 1
                    if t == "main" and self._main_depth:
                        self._main_depth -= 1
                del self._stack[i:]
                break
        if tag == "title":
            self._in_title = False
        if tag in _BLOCK:
            self._add("\n")

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
            return
        if not self._skip_depth:
            self._add(data)

    def _add(self, s: str) -> None:
        if self._skip_depth:
            return
        if self._article_depth:
            self.article.append(s)
        if self._main_depth:
            self.main.append(s)
        self.rest.append(s)


def _clean(parts: list[str]) -> str:
    text = "".join(parts)
    lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in text.split("\n")]
    # Zu kurze Zeilen ohne Satzzeichen sind meist Menü- oder Bildreste; Überschriften bleiben über ihre Nachbarn erhalten.
    out: list[str] = []
    for ln in lines:
        if not ln:
            if out and out[-1] != "":
                out.append("")
            continue
        out.append(ln)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def extract_article(html: str, base_url: str) -> dict:
    """Haupttext einer Artikelseite: `{title, byline, published, text, language}`. Leerer Text heißt: nicht lesbar."""
    reader = _Reader()
    try:
        reader.feed(html)
        reader.close()
    except Exception:  # kaputtes HTML: mit dem arbeiten, was bis dahin gelesen wurde
        pass
    candidates = [_clean(reader.article), _clean(reader.main), _clean(reader.rest)]
    # Der erste Kandidat mit genug Text gewinnt; sonst der längste.
    text = next((c for c in candidates if len(c) >= 400), max(candidates, key=len))
    title = unescape((reader.og_title or reader.title).strip())
    return {
        "title": re.sub(r"\s+", " ", title)[:300],
        "byline": re.sub(r"\s+", " ", reader.byline).strip()[:200] or None,
        "published": reader.published or None,
        "language": reader.lang or None,
        "text": text,
    }


async def fetch_article(url: str, feeds: list[dict] | None = None, max_chars: int = ARTICLE_CHARS) -> dict:
    """Artikel komplett öffnen. Steht der Volltext schon im Feed (`content:encoded`), kommt er von dort; sonst wird die
    Seite geladen. Antwort: `{url, title, byline, published, text, truncated, source}` oder `NewsError`."""
    try:
        await check_url(url)
    except PriceError as exc:
        raise NewsError(str(exc)) from exc

    # 1. Volltext aus dem Feed, falls der Feed ihn mitliefert (spart den Abruf und umgeht Bot-Sperren).
    if feeds:
        async def from_feed(feed: dict) -> dict | None:
            try:
                _, items = parse_feed(await _get_feed_xml(feed["url"]), feed.get("name") or feed["url"])
            except Exception:
                return None
            for it in items:
                if it["link"] == url and len(_plain(it["_body"])) >= 800:
                    body = re.sub(r"</(p|div|li|h\d|blockquote)>|<br\s*/?>", "\n", it["_body"], flags=re.I)
                    published = it["published"].isoformat() if it["published"] else None
                    return _result(url, it["title"], None, published, _plain_lines(_clean([body])), max_chars, "feed")
            return None

        for found in await asyncio.gather(*(from_feed(f) for f in feeds[:20])):
            if found:
                return found

    # 2. Seite laden und Haupttext herausziehen.
    try:
        final_url, html = await fetch_page(url)
    except PriceError as exc:
        raise NewsError(str(exc)) from exc
    ex = extract_article(html, final_url)
    if len(ex["text"]) < 200:
        raise NewsError("Kein lesbarer Artikeltext gefunden (Seite lädt den Inhalt per JavaScript nach oder verlangt eine Anmeldung)")
    return _result(final_url, ex["title"], ex["byline"], ex["published"], ex["text"], max_chars, "page")


def _plain_lines(text: str) -> str:
    return "\n".join(_plain(ln) for ln in text.split("\n")).strip()


def _result(url: str, title: str, byline: str | None, published: str | None, text: str, max_chars: int, how: str) -> dict:
    truncated = len(text) > max_chars
    return {
        "url": url,
        "title": title,
        "byline": byline,
        "published": published,
        "text": text[:max_chars],
        "truncated": truncated,
        "source": how,
    }
