"""Chromecast-Geräte im lokalen Netz finden (mDNS/Zeroconf, Dienst _googlecast._tcp).

Nur lesend: Es wird gesucht, nichts gesendet. Ein Chromecast meldet sich über mDNS;
die Felder stehen in den TXT-Einträgen: fn = Anzeigename, md = Modell, id = Geräte-ID.
Multicast reicht nicht über ein Docker-Bridge-Netz; siehe Hinweis in AGENTS.md.
"""

import socket
import time
from typing import Any

import ifaddr
from zeroconf import InterfaceChoice, ServiceBrowser, Zeroconf

SERVICE = "_googlecast._tcp.local."


def _text(value: Any) -> str | None:
    if value is None:
        return None
    return value.decode("utf-8", errors="replace") if isinstance(value, bytes) else str(value)


class _Listener:
    def __init__(self) -> None:
        self.found: dict[str, dict[str, Any]] = {}

    def add_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        self._record(zc, type_, name)

    def update_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        self._record(zc, type_, name)

    def remove_service(self, zc: Zeroconf, type_: str, name: str) -> None:
        pass

    def _record(self, zc: Zeroconf, type_: str, name: str) -> None:
        info = zc.get_service_info(type_, name, timeout=3000)
        if info is None:
            return
        props = {
            (k.decode("utf-8", errors="replace") if isinstance(k, bytes) else str(k)): _text(v)
            for k, v in (info.properties or {}).items()
        }
        addresses = info.parsed_addresses(socket.AF_INET) or info.parsed_addresses()
        self.found[name] = {
            "name": props.get("fn") or name.removesuffix("." + SERVICE),
            "model": props.get("md"),
            "id": props.get("id"),
            "host": addresses[0] if addresses else None,
            "port": info.port,
        }


def list_interfaces() -> list[dict[str, str]]:
    """IPv4-Adressen der Netzwerkkarten (ohne Loopback), für die Auswahl in den Einstellungen."""
    out: list[dict[str, str]] = []
    for adapter in ifaddr.get_adapters():
        for ip in adapter.ips:
            if ip.is_IPv4 and not str(ip.ip).startswith("127."):
                out.append({"name": adapter.nice_name, "ip": str(ip.ip)})
    return out


def discover(timeout: float = 5.0, interface: str | None = None) -> list[dict[str, Any]]:
    """Sucht `timeout` Sekunden lang und liefert die gefundenen Geräte, nach Name sortiert.

    `interface` ist die IPv4-Adresse der gewünschten Netzwerkkarte; ohne Angabe sucht zeroconf
    über die Standardschnittstelle.
    """
    zc = Zeroconf(interfaces=[interface] if interface else InterfaceChoice.Default)
    try:
        listener = _Listener()
        browser = ServiceBrowser(zc, SERVICE, listener)
        time.sleep(timeout)
        browser.cancel()
        return sorted(listener.found.values(), key=lambda d: str(d["name"]).lower())
    finally:
        zc.close()
