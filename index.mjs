import { Plugin } from "@opencode/plugin"
import { Rpc } from "@opencode/plugin/rpc"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

const MIN_LEVEL = 0
const MAX_LEVEL = 100
const DEFAULT_LEVEL = 0

// Keep this path in sync with the GUI half (init.js).
function stateFile() {
  const base = (process.env.XDG_STATE_HOME || "").trim() || join(homedir(), ".local", "state")
  return join(base, "opencode", "ste100.json")
}

function clampLevel(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_LEVEL
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(number)))
}

// Missing or unreadable file means the standard is OFF (level 0).
function readState() {
  try {
    const data = JSON.parse(readFileSync(stateFile(), "utf8"))
    return { level: clampLevel(data?.level) }
  } catch {
    return { level: DEFAULT_LEVEL }
  }
}

function writeState(next) {
  const state = { level: clampLevel(next.level) }
  const file = stateFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(state, null, 2) + "\n", "utf8")
  return state
}

function strictnessFor(level) {
  if (level <= 25) {
    return "Мягкий режим: соблюдай обязательные правила, но не сокращай ответ в ущерб полноте. Длинные предложения допустимы, если смысл остаётся ясным."
  }
  if (level <= 50) {
    return "Умеренный режим: держи предложения в среднем до 25 слов, длинные фразы дели на части. Предпочитай активный залог. Убирай синонимы, метафоры и канцелярит."
  }
  if (level <= 75) {
    return "Сильный режим: предложения-инструкции не длиннее 20 слов, описательные предложения не длиннее 25 слов. Одна инструкция или одна мысль на предложение. Не больше одного придаточного на предложение. Активный залог и явное подлежащее. Никаких идиом и образных оборотов, если есть прямая замена."
  }
  return "Максимальный режим, близко к ASD-STE100: инструкции не длиннее 20 слов, описания не длиннее 25 слов. Строго одна инструкция или одна мысль на предложение. Только активный залог и простые слова. Запрещены метафоры, идиомы, игра слов, лишние модальные глаголы и длинные цепочки существительных. При малейшем риске путаницы повторяй термин, а не местоимение. Каждое условие и каждое предупреждение формулируй отдельным предложением."
}

function instructionFor(level) {
  return `# Стиль ответов: ASD-STE100 (Simplified Technical English), уровень ${level}%

Применяй принципы стандарта ASD-STE100 к прозе ответа: пояснениям, спискам, заголовкам, сообщениям об ошибках. Уровень ${level}% из 100 задаёт силу требований: 0% - стандарт выключен, 100% - максимально строгое соблюдение. Правила относятся только к прозе. Код, команды, пути, имена файлов, идентификаторы, точные цитаты и данные не переписывай. Отвечай на языке пользователя и переноси принципы STE100 на этот язык.

Обязательные правила при любом уровне выше 0:
- Пиши простыми словами и короткими предложениями. Одна мысль или один шаг - одно предложение.
- Используй активный залог и явное действующее лицо, если это не звучит неестественно.
- Один термин для одного понятия на весь ответ. Не заменяй термин синонимом ради разнообразия.
- Не используй местоимения там, где они могут относиться к нескольким предметам. Повтори существительное.
- Не используй метафоры, иронию, канцелярит, лишние вводные слова и разговорные обороты.
- Сначала главное, потом детали. Не прячь суть в длинных абзацах.

Строгость на уровне ${level}%: ${strictnessFor(level)}

Перед отправкой мысленно проверь прозу на двусмысленности и лишние слова. Исправляй только текст, не меняя код, команды, пути и имена.`
}

const stateSchema = {
  type: "object",
  properties: {
    level: { type: "number" },
  },
  required: ["level"],
  additionalProperties: false,
}

const Ste100Rpc = Rpc.define({
  id: "ste100",
  methods: {
    getState: {
      input: { type: "object", additionalProperties: false },
      output: stateSchema,
    },
    setLevel: {
      input: {
        type: "object",
        properties: { level: { type: "number" } },
        required: ["level"],
        additionalProperties: false,
      },
      output: stateSchema,
    },
  },
  events: {},
})

export default Plugin.define({
  id: "ste100",

  async setup(ctx) {
    const hook = await ctx.session.hook("context", (event) => {
      const state = readState()
      if (state.level <= 0) return
      event.system.push({ type: "text", text: instructionFor(state.level) })
    })

    const rpc = await ctx.rpc.register(Ste100Rpc, {
      getState: async () => readState(),
      setLevel: async (input) => writeState({ level: input.level }),
    })

    return () => {
      hook.dispose()
      rpc.dispose()
    }
  },
})
