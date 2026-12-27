"""进程内滑动窗口限流。

限流状态随进程生命周期：重启即清零，多 worker 各自独立计数（docs §7.5 已知限制）。
接口刻意做成 `allow(key) -> bool`，将来换 Redis 令牌桶时调用点不用改。
"""

import time
from collections import defaultdict, deque


class SlidingWindowLimiter:
    """按 key 统计最近 60 秒命中数，超过 per_min 拒绝。"""

    def __init__(self, per_minute: int) -> None:
        self.per_minute = max(1, per_minute)
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._last_prune: dict[str, float] = {}
        self._last_gc = time.monotonic()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        # 周期性回收长期不活跃 IP 的计数桶，避免 _hits 随唯一 IP 数无限增长
        if now - self._last_gc > 300.0:
            self._last_gc = now
            cutoff = now - 120.0
            for stale in [k for k, ts in self._last_prune.items() if ts < cutoff]:
                self._hits.pop(stale, None)
                self._last_prune.pop(stale, None)
        window = self._hits[key]
        # 惰性清理：每 10 秒对该 key 做一次完整裁剪
        if now - self._last_prune.get(key, 0.0) > 10.0:
            cutoff = now - 60.0
            while window and window[0] <= cutoff:
                window.popleft()
            self._last_prune[key] = now
        if len(window) >= self.per_minute:
            return False
        window.append(now)
        return True

    def reset(self) -> None:
        self._hits.clear()
        self._last_prune.clear()
