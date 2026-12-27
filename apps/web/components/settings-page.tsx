"use client";

/**
 * 模型设置页（docs §10.1 的 /settings，M4 扩展）。
 *
 * 交互参照主流 AI 客户端：左侧供应商列表 + 右侧「添加供应商」预设网格。
 * 关键点：
 * - key 由后端加密存储，前端只拿 has_key/key_mask，永不回显明文；
 * - 保存前可「测试连通性」（列模型，不消耗 token）；
 * - 默认供应商全局唯一，改写时自动使用。
 */

import { useCallback, useEffect, useState } from "react";

import {
  createProviderConfig,
  deleteProviderConfig,
  fetchPresets,
  fetchProviderConfigs,
  setDefaultProvider,
  testProviderConfig,
  testProviderDraft,
  updateProviderConfig,
} from "@/lib/api";
import type { ConnectivityResult, ProviderConfig, ProviderPreset } from "@/lib/types";
import { SubpageNav } from "@/components/subpage-nav";

type View = { mode: "list" } | { mode: "add" } | { mode: "edit"; cfg: ProviderConfig };

const KIND_LABEL: Record<string, string> = {
  openai: "OpenAI 兼容",
  anthropic: "Anthropic",
  ollama: "Ollama 本地",
};

export function SettingsPage() {
  const [configs, setConfigs] = useState<ProviderConfig[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [view, setView] = useState<View>({ mode: "list" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [cfg, pre] = await Promise.all([fetchProviderConfigs(), fetchPresets()]);
      setConfigs(cfg);
      setPresets(pre);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // 用微任务启动，避免在 effect 同步阶段 setState（react-hooks/set-state-in-effect）
    const handle = setTimeout(() => void reload(), 0);
    return () => clearTimeout(handle);
  }, [reload]);

  const handleDelete = async (cfg: ProviderConfig) => {
    if (
      !window.confirm(
        `确定删除供应商「${cfg.name}」？已保存的 API Key 会一并删除，此操作不可撤销。`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await deleteProviderConfig(cfg.id);
      await reload();
      setView({ mode: "list" });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (cfg: ProviderConfig) => {
    setBusy(true);
    try {
      await setDefaultProvider(cfg.id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 停用/启用：停用后该供应商不再出现在工作台与批量的下拉里（后端 resolve 也会拒）。 */
  const handleToggleEnabled = async (cfg: ProviderConfig) => {
    setBusy(true);
    try {
      const next = await updateProviderConfig(cfg.id, { enabled: !cfg.enabled });
      // 局部替换而不是整表 reload：避免把用户正在编辑的视图状态冲掉
      setConfigs((prev) => prev.map((c) => (c.id === next.id ? next : c)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-5 py-7">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <p className="label-caps">Providers</p>
          <h1 className="display mt-1 text-[24px]">模型设置</h1>
          <p className="mt-1 max-w-[68ch] text-[12px] leading-relaxed text-ink-soft">
            管理模型供应商，配置后可在改写时选择使用。密钥加密存储，不回显明文。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void reload()}
            disabled={busy}
            className="btn btn-line"
          >
            刷新
          </button>
          <button
            type="button"
            onClick={() => setView({ mode: "add" })}
            className="btn btn-solid"
          >
            + 添加供应商
          </button>
        </div>
      </header>

      <SubpageNav current="settings" />

      {error && <div className="alert alert-rose">{error}</div>}

      {view.mode === "list" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[270px_minmax(0,1fr)]">
          {/* 左：已配置列表 */}
          <aside className="sheet px-3 py-3">
            <h2 className="label-caps mb-2">已配置（{configs.length}）</h2>
            {loading ? (
              <p className="py-4 text-[11.5px] text-ink-faint">加载中…</p>
            ) : configs.length === 0 ? (
              <p className="py-3 text-[11.5px] leading-relaxed text-ink-faint">
                还没有配置供应商。评分不需要模型；改写需要至少一个。
              </p>
            ) : (
              <ul className="flex flex-col">
                {configs.map((cfg) => (
                  <li
                    key={cfg.id}
                    className="flex items-center gap-1 border-t border-rule first:border-t-0"
                  >
                    <button
                      type="button"
                      onClick={() => setView({ mode: "edit", cfg })}
                      className="flex min-w-0 flex-1 items-center gap-2 border-l-2 border-l-transparent py-2 pl-2 text-left transition-colors hover:border-l-vermilion hover:bg-paper-sunk/60"
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          cfg.enabled
                            ? cfg.has_key || cfg.kind === "ollama"
                              ? "bg-moss"
                              : "bg-amber"
                            : "bg-ink-faint/40"
                        }`}
                      />
                      <span
                        className={`display min-w-0 flex-1 truncate text-[13px] ${
                          cfg.enabled ? "" : "text-ink-faint line-through decoration-ink-faint/50"
                        }`}
                      >
                        {cfg.name}
                      </span>
                      {cfg.is_default && (
                        <span className="seal shrink-0 px-1 py-px text-[9px]">默认</span>
                      )}
                      {!cfg.enabled && (
                        <span className="shrink-0 text-[9.5px] text-ink-faint">已停用</span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleEnabled(cfg)}
                      title={
                        cfg.enabled
                          ? "停用后不再出现在改写下拉里（配置与密钥都还在）"
                          : "恢复启用"
                      }
                      className="shrink-0 border-b border-dotted border-ink-faint px-1 py-0.5 text-[10px] text-ink-faint transition-colors hover:border-ink hover:text-ink disabled:opacity-40"
                    >
                      {cfg.enabled ? "停用" : "启用"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          {/* 右：说明区 */}
          <section className="sheet flex flex-col gap-3 px-6 py-5">
            {configs.length === 0 ? (
              <EmptyHint />
            ) : (
              <DefaultSummary configs={configs} busy={busy} onSetDefault={handleSetDefault} />
            )}
          </section>
        </div>
      ) : view.mode === "add" ? (
        <AddProviderPanel
          presets={presets}
          onCancel={() => setView({ mode: "list" })}
          onSaved={async () => {
            await reload();
            setView({ mode: "list" });
          }}
          onError={setError}
        />
      ) : (
        <EditProviderPanel
          // 取列表里的最新对象：在编辑态点过「设为默认 / 停用」后，view.cfg 还是旧快照
          cfg={configs.find((c) => c.id === view.cfg.id) ?? view.cfg}
          busy={busy}
          onCancel={() => setView({ mode: "list" })}
          onSaved={async () => {
            await reload();
            setView({ mode: "list" });
          }}
          onDelete={handleDelete}
          onSetDefault={handleSetDefault}
          onError={setError}
        />
      )}
    </div>
  );
}

function BackLink({ onClick, label = "← 返回" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-b border-dotted border-ink-faint text-[11.5px] text-ink-soft transition-colors hover:border-ink hover:text-ink"
    >
      {label}
    </button>
  );
}

function EmptyHint() {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="display text-[16px]">还没有供应商</h3>
      <p className="max-w-[64ch] text-[12px] leading-[1.85] text-ink-soft">
        点右上角「+ 添加供应商」，从预设里选一个（DeepSeek / 智谱 / Kimi / MiniMax / 阿里百炼 /
        Ollama 本地 / 任意 OpenAI 兼容端点），填 key 后即可改写。
      </p>
      <p className="max-w-[64ch] text-[12px] leading-[1.85] text-ink-soft">
        没有模型也能用：
        <strong className="marker text-ink">AI 味评分是纯本地的</strong>，不需要任何 key。
      </p>
    </div>
  );
}

function DefaultSummary({
  configs,
  busy,
  onSetDefault,
}: {
  configs: ProviderConfig[];
  busy: boolean;
  onSetDefault: (cfg: ProviderConfig) => void;
}) {
  const current = configs.find((c) => c.is_default) ?? configs[0];
  return (
    <div className="flex flex-col gap-4">
      <h3 className="label-caps">当前默认</h3>
      {current && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-[12px]">
          <dt className="text-ink-faint">名称</dt>
          <dd className="display text-[13px]">{current.name}</dd>
          <dt className="text-ink-faint">状态</dt>
          <dd>
            {current.enabled ? (
              <span className="text-moss">已启用</span>
            ) : (
              <span className="text-ink-faint">
                已停用 —— 改写时不会使用（在本页左侧点「启用」恢复）
              </span>
            )}
          </dd>
          <dt className="text-ink-faint">类型</dt>
          <dd>{KIND_LABEL[current.kind] ?? current.kind}</dd>
          <dt className="text-ink-faint">端点</dt>
          <dd className="break-all font-mono text-[11px] text-ink-soft">
            {current.base_url || "（SDK 默认）"}
          </dd>
          <dt className="text-ink-faint">模型</dt>
          <dd className="font-mono text-[11px]">{current.default_model || "（未设置）"}</dd>
          <dt className="text-ink-faint">密钥</dt>
          <dd className="font-mono text-[11px]">
            {current.has_key ? current.key_mask : current.kind === "ollama" ? "不需要" : "未配置"}
          </dd>
        </dl>
      )}
      {configs.length > 1 && (
        <div className="flex flex-col gap-2 border-t border-rule pt-3">
          <p className="text-[11px] text-ink-faint">切换默认供应商：</p>
          <div className="flex flex-wrap gap-1.5">
            {configs
              .filter((c) => !c.is_default)
              .map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busy}
                  onClick={() => onSetDefault(c)}
                  title={c.enabled ? undefined : "该供应商已停用；设为默认会自动重新启用"}
                  className="btn btn-line py-1"
                >
                  设为默认：{c.name}
                  {c.enabled ? "" : "（已停用）"}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

function AddProviderPanel({
  presets,
  onCancel,
  onSaved,
  onError,
}: {
  presets: ProviderPreset[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [picked, setPicked] = useState<ProviderPreset | null>(null);

  if (!picked) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-baseline gap-3">
          <BackLink onClick={onCancel} />
          <h2 className="display text-[18px]">添加供应商</h2>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPicked(p)}
              className="sheet group flex items-start gap-3 px-3.5 py-3.5 text-left transition-colors hover:border-vermilion"
            >
              <span className="display mt-px flex h-7 w-7 shrink-0 items-center justify-center border border-rule-strong text-[13px] text-ink-soft transition-colors group-hover:border-vermilion group-hover:text-vermilion">
                {p.name.slice(0, 1)}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="display truncate text-[13px]">{p.name}</span>
                <span className="text-[11px] leading-snug text-ink-faint">{p.note}</span>
                {p.models.length > 0 && (
                  <span className="mt-1 truncate font-mono text-[10px] text-ink-faint">
                    {p.models.slice(0, 2).join(" · ")}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <ProviderForm
      preset={picked}
      onCancel={() => setPicked(null)}
      onSaved={onSaved}
      onError={onError}
    />
  );
}

function EditProviderPanel({
  cfg,
  busy,
  onCancel,
  onSaved,
  onDelete,
  onSetDefault,
  onError,
}: {
  cfg: ProviderConfig;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void>;
  onDelete: (cfg: ProviderConfig) => Promise<void>;
  onSetDefault: (cfg: ProviderConfig) => Promise<void>;
  onError: (msg: string) => void;
}) {
  return (
    <ProviderForm
      preset={null}
      existing={cfg}
      busy={busy}
      onCancel={onCancel}
      onSaved={onSaved}
      onDelete={onDelete}
      onSetDefault={onSetDefault}
      onError={onError}
    />
  );
}

function ProviderForm({
  preset,
  existing,
  busy = false,
  onCancel,
  onSaved,
  onDelete,
  onSetDefault,
  onError,
}: {
  preset: ProviderPreset | null;
  existing?: ProviderConfig;
  busy?: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void>;
  onDelete?: (cfg: ProviderConfig) => Promise<void>;
  onSetDefault?: (cfg: ProviderConfig) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const isEdit = Boolean(existing);
  const [name, setName] = useState(existing?.name ?? preset?.name ?? "");
  const [kind, setKind] = useState<string>(existing?.kind ?? preset?.kind ?? "openai");
  const [baseUrl, setBaseUrl] = useState(existing?.base_url ?? preset?.base_url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(existing?.default_model ?? (preset?.models[0] ?? ""));
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ConnectivityResult | null>(null);

  const needsKey = kind !== "ollama";
  const canSave = name.trim().length > 0 && (!needsKey || isEdit || apiKey.trim().length > 0);

  const handleTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      const key = apiKey.trim() || null;
      // 编辑态必须测「当前表单」而非已存配置，否则改了端点/密钥后测试成功会误导
      const draft =
        isEdit && existing
          ? {
              ...(kind !== existing.kind ? { kind } : {}),
              ...(baseUrl !== (existing.base_url ?? "") ? { base_url: baseUrl } : {}),
              ...(key ? { api_key: key } : {}),
            }
          : null;
      const res =
        isEdit && existing
          ? await testProviderConfig(existing.id, draft && Object.keys(draft).length ? draft : undefined)
          : await testProviderDraft({ kind, base_url: baseUrl, api_key: key });
      setResult(res);
      if (res.ok && res.models.length > 0 && !model) setModel(res.models[0]);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (isEdit && existing) {
        const patch: Record<string, unknown> = {
          name,
          kind,
          base_url: baseUrl,
          default_model: model,
        };
        if (apiKey.trim()) patch.api_key = apiKey.trim();
        await updateProviderConfig(existing.id, patch);
      } else {
        await createProviderConfig({
          name,
          kind,
          base_url: baseUrl || null,
          api_key: apiKey.trim() || null,
          default_model: model || null,
        });
      }
      await onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sheet flex flex-col gap-4 px-6 py-5">
      <div className="flex items-baseline gap-3">
        <BackLink onClick={onCancel} />
        <h2 className="display text-[18px]">{isEdit ? "编辑供应商" : `配置：${name}`}</h2>
      </div>

      {preset?.note && (
        <p className="border-l-2 border-sky/50 pl-2 text-[11px] leading-relaxed text-sky">
          {preset.note}
        </p>
      )}

      <div className="grid grid-cols-1 gap-x-5 gap-y-3.5 sm:grid-cols-2">
        <Field label="显示名称">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="field"
            placeholder="例如：我的 DeepSeek"
          />
        </Field>
        <Field label="接口类型">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="field">
            <option value="openai">OpenAI 兼容（含智谱/Kimi/DeepSeek 等）</option>
            <option value="anthropic">Anthropic Claude</option>
            <option value="ollama">Ollama 本地</option>
          </select>
        </Field>
        <Field label="API 端点" hint="OpenAI 兼容地址，通常以 /v1 结尾">
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            className="field font-mono text-[11.5px]"
            placeholder={kind === "ollama" ? "http://127.0.0.1:11434" : "https://…/v1"}
          />
        </Field>
        <Field
          label="API Key"
          hint={
            isEdit && existing?.has_key
              ? `已配置（${existing.key_mask}）；留空则不修改`
              : needsKey
                ? "加密存储，不会明文回显"
                : "Ollama 本地无需密钥"
          }
        >
          <input
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            type="password"
            autoComplete="off"
            disabled={!needsKey}
            className="field font-mono text-[11.5px] disabled:opacity-40"
            placeholder={isEdit && existing?.has_key ? "（保持不变）" : "sk-…"}
          />
        </Field>
        <Field label="默认模型">
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="field font-mono text-[11.5px]"
            placeholder="deepseek-chat"
            list="model-suggestions"
          />
          {(preset?.models.length ?? 0) > 0 && (
            <datalist id="model-suggestions">
              {preset?.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          )}
        </Field>
      </div>

      {/* 测试结果 */}
      {result && (
        <div className={result.ok ? "alert alert-moss" : "alert alert-rose"}>
          {result.ok ? (
            <>
              连接成功，可用模型 {result.models.length} 个
              {result.models.length > 0 && (
                <span className="ml-1 font-mono text-[11px]">
                  （{result.models.slice(0, 4).join(", ")}
                  {result.models.length > 4 ? "…" : ""}）
                </span>
              )}
            </>
          ) : (
            <>连接失败：{result.error}</>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing || (!needsKey && !baseUrl)}
          className="btn btn-line"
        >
          {testing ? "测试中…" : "测试连通性"}
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={!canSave || saving}
          className="btn btn-solid"
        >
          {saving ? "保存中…" : isEdit ? "保存修改" : "保存"}
        </button>

        {isEdit && existing && (
          <>
            {!existing.is_default && onSetDefault && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSetDefault(existing)}
                className="btn btn-line ml-auto"
              >
                设为默认
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete(existing)}
                className={`btn btn-danger ${existing.is_default ? "ml-auto" : ""}`}
              >
                删除
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="label-caps">{label}</span>
      {children}
      {hint && <span className="text-[10.5px] leading-snug text-ink-faint">{hint}</span>}
    </label>
  );
}
