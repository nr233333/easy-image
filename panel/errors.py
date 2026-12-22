# -*- coding: utf-8 -*-
"""统一异常类型。"""
from __future__ import annotations

class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message

class ComfyUnavailable(Exception):
    pass

