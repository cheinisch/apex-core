"""Preis aus einer Produktseite lesen (reine Funktionen, kein Netz).

Reihenfolge: schema.org JSON-LD, dann Meta-/Microdata-Tags. Geraten wird nicht: Findet sich kein strukturierter
Preis, gibt es einen Fehler statt einer falschen Zahl."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from html.parser import HTMLParser


class ExtractError(Exception):
    """Auf der Seite steht kein auswertbarer Preis."""


@dataclass
class Extracted:
    price: float
    currency: str | None
    available: bool | None
    name: str | None
    method: str


def parse_price(value) -> float | None:
    """'1.299,00 €' → 1299.0, '1,299.00' → 1299.0, '19.99' → 19.99, '1.299' → 1299.0."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    m = re.search(r"\d[\d.,\s  ]*", str(value))
    if not m:
        return None
    num = re.sub(r"[\s  ]", "", m.group(0)).rstrip(".,")
    if not num:
        return None
    has_comma, has_dot = "," in num, "." in num
    try:
        if has_comma and has_dot:
            if num.rfind(",") > num.rfind("."):  # 1.299,00
                num = num.replace(".", "").replace(",", ".")
            else:  # 1,299.00
                num = num.replace(",", "")
        elif has_comma or has_dot:
            sep = "," if has_comma else "."
            parts = num.split(sep)
            if len(parts) > 2 or len(parts[-1]) == 3:  # Tausendertrennzeichen
                num = "".join(parts)
            else:  # Dezimaltrenner
                num = ".".join(parts)
        return float(num)
    except ValueError:
        return None


class _Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.jsonld: list[str] = []
        self.meta: dict[str, str] = {}
        self.title = ""
        self._in_ld = False
        self._ld_buf: list[str] = []
        self._in_title = False
        self._text_prop: str | None = None

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "script" and a.get("type", "").lower().startswith("application/ld+json"):
            self._in_ld, self._ld_buf = True, []
            return
        if tag == "title":
            self._in_title = True
        if tag == "meta":
            key = a.get("property") or a.get("name")
            if key and "content" in a:
                self.meta.setdefault(key.lower(), a["content"])
        prop = a.get("itemprop", "").lower()
        if prop:
            if "content" in a:
                self.meta.setdefault(prop, a["content"])
            elif prop in ("price", "lowprice") and prop not in self.meta:
                self._text_prop = prop

    def handle_endtag(self, tag):
        if tag == "script" and self._in_ld:
            self._in_ld = False
            self.jsonld.append("".join(self._ld_buf))
        if tag == "title":
            self._in_title = False
        if tag != "meta":
            self._text_prop = None

    def handle_data(self, data):
        if self._in_ld:
            self._ld_buf.append(data)
        elif self._in_title:
            self.title += data
        elif self._text_prop and data.strip():
            self.meta.setdefault(self._text_prop, data.strip())
            self._text_prop = None


def _walk(node):
    if isinstance(node, list):
        for n in node:
            yield from _walk(n)
    elif isinstance(node, dict):
        yield node
        for v in node.values():
            if isinstance(v, (dict, list)):
                yield from _walk(v)


def _types(node: dict) -> set[str]:
    t = node.get("@type", [])
    return {t} if isinstance(t, str) else {str(x) for x in t}


def _availability(value) -> bool | None:
    s = str(value or "").lower()
    if any(k in s for k in ("outofstock", "soldout", "discontinued")):
        return False
    if any(k in s for k in ("instock", "limitedavailability", "preorder", "onlineonly")):
        return True
    return None


def _from_jsonld(blocks: list[str]) -> Extracted | None:
    offers: list[tuple[float, str | None, bool | None]] = []
    name = None
    for block in blocks:
        try:
            data = json.loads(block.strip())
        except (json.JSONDecodeError, ValueError):
            continue
        for node in _walk(data):
            types = _types(node)
            if "Product" in types and not name and isinstance(node.get("name"), str):
                name = node["name"].strip()
            if types & {"Offer", "AggregateOffer"}:
                raw = node.get("price")
                if raw in (None, ""):
                    raw = node.get("lowPrice")
                spec = node.get("priceSpecification")
                if raw in (None, "") and isinstance(spec, dict):
                    raw = spec.get("price")
                price = parse_price(raw)
                if price is None or price <= 0:
                    continue
                cur = node.get("priceCurrency") or (spec.get("priceCurrency") if isinstance(spec, dict) else None)
                offers.append((price, cur, _availability(node.get("availability"))))
    if not offers:
        return None
    price, cur, avail = min(offers, key=lambda o: o[0])  # mehrere Angebote auf der Seite: das günstigste
    return Extracted(price, cur, avail, name, "json-ld")


def extract_price(html: str) -> Extracted:
    page = _Page()
    try:
        page.feed(html)
        page.close()
    except Exception as exc:  # kaputtes HTML soll nie den ganzen Lauf kippen
        raise ExtractError(f"HTML nicht lesbar: {exc}") from exc

    name = None
    for key in ("og:title", "twitter:title"):
        if page.meta.get(key):
            name = page.meta[key].strip()
            break
    name = name or page.title.strip() or None

    found = _from_jsonld(page.jsonld)
    if found:
        found.name = found.name or name
        return found

    m = page.meta
    for pk, ck, ak in (
        ("product:price:amount", "product:price:currency", "product:availability"),
        ("og:price:amount", "og:price:currency", "og:availability"),
        ("price", "pricecurrency", "availability"),
        ("lowprice", "pricecurrency", "availability"),
    ):
        price = parse_price(m.get(pk))
        if price and price > 0:
            return Extracted(price, m.get(ck), _availability(m.get(ak)), name, "meta")

    raise ExtractError("Kein strukturierter Preis auf der Seite (Preis per JavaScript nachgeladen oder Bot-Schutz?)")
