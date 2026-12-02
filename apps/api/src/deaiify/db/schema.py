"""启动期建表（幂等 `create_all`）。

M4 用 `create_all` 而非 Alembic：当前只有一版表结构，两模式（PG/SQLite）同一套
metadata 即可；出现第一个破坏性结构变更时再引入 Alembic 迁移链（docs §7.1）。

**API 与 CLI 共用这一处**。CLI 的写库命令（`lex add` / `lex import` /
`lex disable`、`rewrite --style <自定义>`）在全新机器上会遇到"库是空的"——
用户第一次用往往不是先起 API。早先把建表只放在 lifespan 里，
于是 `deaiify lex add` 直接抛 `no such table: lexicons`。
"""

from pathlib import Path

from sqlalchemy import text

from deaiify.db.models import Base
from deaiify.db.session import get_engine


async def init_schema() -> None:
    """建表并做一次真实往返；失败向上抛，由调用方决定降级还是报错。"""
    engine = get_engine()
    # SQLite 保证父目录存在（lite 模式 ./data/ 可能未创建）
    if engine.dialect.name == "sqlite" and engine.url.database:
        db_path = Path(engine.url.database)
        if db_path.parent and str(db_path.parent) not in ("", "."):
            db_path.parent.mkdir(parents=True, exist_ok=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # 触发一次真实往返，暴露连接问题（而非等到第一次查询才炸）
        await conn.execute(text("SELECT 1"))
