"""Gemeinsame Ollama-Optionen. num_ctx muss zum Core passen, sonst lädt Ollama das Modell neu."""
import os

OPTIONS = {"num_ctx": int(os.getenv("APEX_NUM_CTX") or 16384)}
