"""Postfach per IMAP: Ordner und Nachrichten lesen. Nur lesend (SELECT readonly, BODY.PEEK, kein \\Seen-Setzen).

Der Core reicht die Zugangsdaten pro Anfrage durch; hier wird nichts gespeichert und nichts protokolliert."""

from __future__ import annotations

import email
import imaplib
import re
import socket
from datetime import datetime
from email.header import decode_header, make_header
from email.policy import default as default_policy
from typing import Any


class MailError(Exception):
    """Postfach nicht erreichbar, Zugangsdaten falsch oder Antwort unbrauchbar."""


BODY_LIMIT = 8000
_UID = re.compile(rb"UID (\d+)")
_FLAGS = re.compile(rb"FLAGS \(([^)]*)\)")
_LIST_NAME = re.compile(rb'\) (?:"[^"]*"|NIL) (.+)$')


def _connect(cfg: dict[str, Any]) -> imaplib.IMAP4:
    host = str(cfg["host"]).strip()
    port = int(cfg.get("port") or 993)
    try:
        conn = (
            imaplib.IMAP4_SSL(host, port, timeout=20)
            if cfg.get("ssl", True)
            else imaplib.IMAP4(host, port, timeout=20)
        )
    except (OSError, socket.timeout) as exc:
        raise MailError(f"Server nicht erreichbar: {exc}") from exc
    try:
        conn.login(cfg["username"], cfg["password"])
    except imaplib.IMAP4.error as exc:
        _logout(conn)
        raise MailError(f"Anmeldung fehlgeschlagen: {exc}") from exc
    return conn


def _logout(conn: imaplib.IMAP4) -> None:
    try:
        conn.logout()
    except Exception:
        pass


def _select(conn: imaplib.IMAP4, folder: str) -> None:
    mailbox = f'"{folder}"' if " " in folder else folder
    status, _ = conn.select(mailbox, readonly=True)
    if status != "OK":
        raise MailError(f"Ordner nicht gefunden: {folder}")


def _text(value: str) -> str:
    if not value:
        return ""
    try:
        return str(make_header(decode_header(value)))
    except Exception:
        return value


def _headers(raw: bytes) -> dict[str, str]:
    msg = email.message_from_bytes(raw, policy=default_policy)
    return {
        "from": _text(str(msg.get("From", ""))),
        "subject": _text(str(msg.get("Subject", ""))),
        "date": str(msg.get("Date", "")),
    }


def list_folders(cfg: dict[str, Any]) -> list[str]:
    """Namen aller Ordner (für die Prüfung der Zugangsdaten)."""
    conn = _connect(cfg)
    try:
        status, rows = conn.list()
        if status != "OK" or not rows:
            raise MailError("Ordner konnten nicht gelesen werden")
        names: list[str] = []
        for row in rows:
            if not isinstance(row, bytes):
                continue
            match = _LIST_NAME.search(row)
            if match:
                names.append(match.group(1).strip(b'"').decode("utf-8", "replace"))
        return names
    finally:
        _logout(conn)


def _headers_for(conn: imaplib.IMAP4, uids: list[bytes]) -> list[dict[str, Any]]:
    """Kopfzeilen zu den UIDs laden (ohne \\Seen zu setzen); neueste zuerst."""
    uid_set = ",".join(u.decode() for u in uids)
    status, rows = conn.uid("FETCH", uid_set, "(FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
    if status != "OK" or not rows:
        raise MailError("Nachrichten konnten nicht gelesen werden")
    out: list[dict[str, Any]] = []
    for item in rows:
        if not isinstance(item, tuple):
            continue
        meta, raw = item
        uid = _UID.search(meta)
        if not uid:
            continue
        flags = _FLAGS.search(meta)
        out.append(
            {
                "uid": int(uid.group(1)),
                **_headers(raw),
                "unseen": not (flags and b"\\Seen" in flags.group(1)),
            }
        )
    out.sort(key=lambda m: m["uid"], reverse=True)
    return out


def list_messages(cfg: dict[str, Any], folder: str = "INBOX", limit: int = 20) -> list[dict[str, Any]]:
    """Die neuesten Nachrichten mit Absender, Betreff, Datum; neueste zuerst."""
    conn = _connect(cfg)
    try:
        _select(conn, folder)
        status, data = conn.uid("SEARCH", None, "ALL")
        if status != "OK" or not data or not data[0]:
            return []
        uids = data[0].split()[-limit:]
        return _headers_for(conn, uids) if uids else []
    finally:
        _logout(conn)


_ENGLISH_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _imap_date(iso: str) -> str:
    """YYYY-MM-DD in das IMAP-Datumsformat TT-Mon-JJJJ (englische Monatsnamen, wie IMAP es verlangt)."""
    d = datetime.strptime(iso, "%Y-%m-%d").date()
    return f"{d.day:02d}-{_ENGLISH_MONTHS[d.month - 1]}-{d.year}"


def list_period(
    cfg: dict[str, Any],
    folder: str = "INBOX",
    since: str | None = None,
    before: str | None = None,
    limit: int = 30,
) -> list[dict[str, Any]]:
    """Nachrichten mit Datum ab `since` (einschließlich) bis vor `before` (ausschließlich), YYYY-MM-DD.

    Der Server vergleicht nur Tage; die Uhrzeit spielt keine Rolle. Neueste zuerst, höchstens `limit`.
    """
    conn = _connect(cfg)
    try:
        _select(conn, folder)
        criteria: list[str] = []
        if since:
            criteria += ["SINCE", _imap_date(since)]
        if before:
            criteria += ["BEFORE", _imap_date(before)]
        status, data = conn.uid("SEARCH", None, *(criteria or ["ALL"]))
        if status != "OK" or not data or not data[0]:
            return []
        uids = data[0].split()[-limit:]
        return _headers_for(conn, uids) if uids else []
    finally:
        _logout(conn)


def read_message(cfg: dict[str, Any], folder: str, uid: int) -> dict[str, Any]:
    """Eine Nachricht als Klartext, auf BODY_LIMIT Zeichen gekürzt."""
    conn = _connect(cfg)
    try:
        _select(conn, folder)
        status, rows = conn.uid("FETCH", str(uid), "(BODY.PEEK[])")
        raw = next((item[1] for item in (rows or []) if isinstance(item, tuple)), None)
        if status != "OK" or raw is None:
            raise MailError("Nachricht nicht gefunden")
        msg = email.message_from_bytes(raw, policy=default_policy)
        part = msg.get_body(preferencelist=("plain",))
        try:
            body = part.get_content() if part is not None else "(kein Klartext vorhanden)"
        except Exception:
            body = "(Inhalt nicht lesbar)"
        return {
            "uid": uid,
            "folder": folder,
            **_headers(raw),
            "body": body[:BODY_LIMIT],
            "truncated": len(body) > BODY_LIMIT,
        }
    finally:
        _logout(conn)
