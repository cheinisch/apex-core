"""Nachrichten aus RSS- und Atom-Feeds. Die Feeds stehen in APEX_NEWS_FEEDS (kommagetrennt URLs);
ohne Eintrag gilt die Vorgabe unten. Ein Feed, der nicht lädt, wird übersprungen, statt alles abzubrechen."""

import asyncio
import os
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse
from xml.etree import ElementTree as ET

import httpx

DEFAULT_FEEDS = [
    "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml",
    "https://www.heise.de/rss/heise-atom.xml",
]


def feeds() -> list[str]:
    raw = os.environ.get("APEX_NEWS_FEEDS", "")
    urls = [u.strip() for u in raw.split(",") if u.strip()]
    return urls or DEFAULT_FEEDS


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _text(el: ET.Element, name: str) -> str:
    for child in el:
        if _local(child.tag) == name:
            return (child.text or "").strip()
    return ""


def _link(el: ET.Element) -> str:
    for child in el:
        if _local(child.tag) == "link":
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


def _items(xml_text: str, source: str) -> list[dict]:
    root = ET.fromstring(xml_text)
    out = []
    for el in root.iter():
        if _local(el.tag) not in ("item", "entry"):
            continue
        title = _text(el, "title")
        if not title:
            continue
        summary = _text(el, "description") or _text(el, "summary") or _text(el, "content")
        summary = re.sub(r"<[^>]+>", "", summary).strip()[:300]
        out.append(
            {
                "title": title,
                "link": _link(el),
                "summary": summary,
                "published": _when(_text(el, "pubDate") or _text(el, "published") or _text(el, "updated")),
                "source": source,
            }
        )
    return out


async def _fetch(client: httpx.AsyncClient, url: str) -> list[dict]:
    try:
        res = await client.get(url, follow_redirects=True)
        res.raise_for_status()
        return _items(res.text, urlparse(url).hostname or url)
    except Exception:
        return []  # Best-Effort: ein kaputter Feed nimmt die anderen nicht mit


async def fetch_news(query: str | None = None, limit: int = 8) -> list[dict]:
    async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": "Apex/1.0"}) as client:
        batches = await asyncio.gather(*(_fetch(client, u) for u in feeds()))

    items = [i for batch in batches for i in batch]
    if query:
        q = query.lower()
        items = [i for i in items if q in i["title"].lower() or q in i["summary"].lower()]

    oldest = datetime.min.replace(tzinfo=timezone.utc)
    items.sort(key=lambda i: i["published"] or oldest, reverse=True)

    out = []
    for i in items[:limit]:
        d = dict(i)
        d["published"] = i["published"].isoformat() if i["published"] else None
        out.append(d)
    return out
