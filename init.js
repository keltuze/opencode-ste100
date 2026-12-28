// Composer pill and level slider for the ASD-STE100 response style.
//
// The server half (index.mjs) owns ~/.local/state/opencode/ste100.json and
// injects the instruction into model requests. This half reads and changes
// that state over RPC (Server.RpcAsync).

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const MIN_LEVEL = 0
const MAX_LEVEL = 100
const STEP = 5
const DEFAULT_LEVEL = 0

function clampLevel(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_LEVEL
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(number)))
}

function describeLevel(level) {
  if (level <= 0) return "0% - стандарт выключен, ответы без изменений."
  if (level <= 25) {
    return `${level}% - мягкий режим: простые фразы и ясность без потери полноты.`
  }
  if (level <= 50) {
    return `${level}% - умеренный режим: короткие фразы, активный залог, единые термины.`
  }
  if (level <= 75) {
    return `${level}% - сильный режим: инструкции до 20 слов, описания до 25 слов, минимум придаточных.`
  }
  return `${level}% - максимальный режим: строгие правила ASD-STE100, близко к стандарту.`
}

const LINE = Object.freeze({
  size: 13,
  weight: "regular",
  lineHeight: 16,
  tracking: -0.04,
})

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Toast = ctx.GetService("Toast")
  const Dialog = ctx.GetService("Dialog")
  const changed = ctx.CreateSignal()

  let state = { level: DEFAULT_LEVEL }
  let draft = DEFAULT_LEVEL
  let saving
  let pill
  let loadToken = 0

  const refresh = () => {
    changed.Fire()
    if (pill && typeof pill.Refresh === "function") pill.Refresh()
  }

  const applyState = (next) => {
    if (!next || typeof next !== "object") return
    state = { level: clampLevel(next.level) }
    refresh()
  }

  // Server.RpcAsync may hand back the bare output or the HTTP envelope
  // ({ output } or { data: { output } }), depending on the host build.
  const unwrap = (res) => {
    const body = res && res.json
    if (!body || typeof body !== "object") return undefined
    if (body.output && typeof body.output === "object") return body.output
    if (body.data && typeof body.data === "object") {
      if (body.data.output && typeof body.data.output === "object") return body.data.output
      return body.data
    }
    return body
  }

  const errorText = (res) => {
    if (!res) return "нет ответа сервера"
    const body = res.json
    const message = body && typeof body === "object" ? (body.message ?? body.error) : undefined
    return res.error || (typeof message === "string" && message) || res.text || `HTTP ${res.status}`
  }

  const load = async () => {
    if (!Server.IsLive()) return
    const token = ++loadToken
    try {
      const res = await Server.RpcAsync("ste100", "getState", {})
      if (token !== loadToken) return
      const next = unwrap(res)
      if (res.ok && next) applyState(next)
    } catch (error) {
      console.warn("ste100: getState failed", error)
    }
  }

  const saveLevel = async (value) => {
    const level = clampLevel(value)
    saving = level
    try {
      const res = await Server.RpcAsync("ste100", "setLevel", { level })
      const next = unwrap(res)
      if (!res.ok || !next) {
        Toast.Error("ASD-STE100: уровень не сохранён", errorText(res))
        return
      }
      applyState(next)
      Toast.Show({
        variant: "success",
        title: `STE100: уровень ${next.level}%`,
        description: `${describeLevel(next.level)} Применится со следующего ответа.`,
        duration: 2,
      })
    } catch (error) {
      Toast.Error("ASD-STE100: уровень не сохранён", String(error?.message ?? error))
    } finally {
      if (saving === level) saving = undefined
    }
  }

  const openLevelDialog = () => {
    draft = state.level
    Dialog.Open("level")
    changed.Fire()
  }

  const persistDraft = () => {
    if (draft !== state.level && draft !== saving) void saveLevel(draft)
  }

  ctx.AddDialog({
    id: "level",
    size: "normal",
    render: (view) =>
      view.Memo("ste100-level", `${draft}:${changed.Version()}`, () => {
        return ui.col({ w: "full", gap: 14 }, [
          ui.dialogHeader({
            title: "ASD-STE100: уровень стиля",
            description:
              "Уровень задаёт, насколько строго ответы следуют принципам Simplified Technical English. 0% - выключено, 100% - максимально строго. Изменение сохраняется сразу и действует со следующего запроса.",
            wrapTitle: true,
          }),
          ui.col({ w: "full", px: 16, pb: 16, gap: 10 }, [
            ui.slider({
              value: draft,
              min: MIN_LEVEL,
              max: MAX_LEVEL,
              step: STEP,
              label: "Уровень стандарта (%)",
              showValue: true,
              onChange: (event) => {
                const next = clampLevel(event.numberValue)
                if (next !== draft) {
                  draft = next
                  changed.Fire()
                }
                if (event.committed) void saveLevel(next)
              },
            }),
            ui.row({ w: "full", justify: "between", gap: 12 }, [
              ui.text("0% - выключено", { ...LINE, size: 11, color: "text-muted" }),
              ui.text("100% - строго", { ...LINE, size: 11, color: "text-muted" }),
            ]),
            ui.text(describeLevel(draft), { ...LINE, color: "text-muted", wrap: true, w: "full" }),
            ui.row({ w: "full", justify: "end", pt: 4 }, [
              ui.button({
                text: "Готово",
                variant: "contrast",
                size: "normal",
                onPress: () => {
                  persistDraft()
                  Dialog.Close()
                },
              }),
            ]),
          ]),
        ])
      }),
    onDismiss: persistDraft,
  })

  pill = ctx.AddComposerPill({
    id: "ste100",
    order: 24,
    show: () => {
      const current = state
      if (!current) return undefined
      const level = current.level
      return {
        label: `STE ${level}%`,
        icon: level > 0 ? "on" : "off",
        tone: level > 0 ? undefined : "warning",
        title:
          level > 0
            ? `ASD-STE100 включён: уровень ${level}%. Принципы применяются к формулировкам ответов.`
            : "ASD-STE100 выключен: уровень 0%. Ответы без ограничений стиля.",
        rows: [
          {
            id: "level",
            label: `Уровень ${level}%`,
            icon: "on",
            detail: "ползунок 0-100%",
            run: () => openLevelDialog(),
          },
          ...(level > 0
            ? [
                {
                  id: "off",
                  label: "Выключить",
                  icon: "off",
                  detail: "уровень 0%",
                  run: () => void saveLevel(0),
                },
              ]
            : []),
        ],
      }
    },
  })

  ctx.AddCommand({
    id: "level",
    title: "ASD-STE100: уровень стиля",
    description: "Открыть ползунок 0-100% для уровня принципов Simplified Technical English в ответах",
    keywords: "ste100 ste simplified technical english стиль уровень ползунок формулировки",
    section: "model",
    run: () => openLevelDialog(),
  })

  ctx.AddCommand({
    id: "off",
    title: "ASD-STE100: выключить (0%)",
    description: "Сбросить уровень ASD-STE100 на 0% и убрать инструкцию из ответов",
    keywords: "ste100 ste стиль выключить сброс 0",
    section: "model",
    run: () => saveLevel(0),
  })

  void load()
  Server.Connected.Connect(() => void load())
})
