"""Extensiones opcionales: paquetes dentro de backend/extensions/.

No todas las builds las traen, así que el núcleo nunca las importa por nombre: las descubre aquí.
Cada extensión puede definir (todo opcional):
  register_routes(app, limiter, logger)  — sus rutas de API
  ensure_schema(conn, runtime)           — sus tablas/columnas, tras el esquema base
  runtime_features() -> dict             — se suma a /api/runtime/features
  PUBLIC_API_PATHS                       — rutas /api/ que no exigen sesión
"""
from __future__ import annotations

import importlib
import logging
import pkgutil
from functools import lru_cache
from types import ModuleType

logger = logging.getLogger("riffbase-api")


@lru_cache(maxsize=1)
def load_extensions() -> tuple[ModuleType, ...]:
    try:
        package = importlib.import_module("extensions")
    except ImportError:
        return ()
    loaded = []
    for info in sorted(pkgutil.iter_modules(package.__path__), key=lambda i: i.name):
        try:
            loaded.append(importlib.import_module(f"extensions.{info.name}"))
        except Exception:  # una extensión rota no debe tumbar la app
            logger.exception("extension %s failed to load", info.name)
    return tuple(loaded)


def register_extension_routes(app, limiter, log: logging.Logger) -> None:
    for ext in load_extensions():
        if hasattr(ext, "register_routes"):
            ext.register_routes(app, limiter, log)


def ensure_extension_schemas(conn, runtime: str) -> None:
    for ext in load_extensions():
        if hasattr(ext, "ensure_schema"):
            ext.ensure_schema(conn, runtime)


def extension_features() -> dict[str, object]:
    features: dict[str, object] = {}
    for ext in load_extensions():
        if hasattr(ext, "runtime_features"):
            features.update(ext.runtime_features())
    return features


def extension_public_paths() -> frozenset[str]:
    paths: set[str] = set()
    for ext in load_extensions():
        paths |= set(getattr(ext, "PUBLIC_API_PATHS", ()))
    return frozenset(paths)
