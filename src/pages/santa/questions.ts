export type SantaOptionKey = 'а' | 'б' | 'в' | 'г'

export interface SantaOption {
  key: SantaOptionKey
  text: string
  emoji: string
}

export interface SantaQuestion {
  title: string
  shortTopic: string
  icon: string
  options: readonly SantaOption[]
}

export interface SantaAnswerRecord {
  questionIndex: number
  optionKey: SantaOptionKey
  answeredAt: string
}

export interface SantaState {
  startedAt: string | null
  updatedAt: string | null
  answers: SantaAnswerRecord[]
}

export interface ChatBubble {
  id: string
  role: 'bot' | 'user' | 'typing'
  badge?: string
  text?: string
}

export const WELCOME_BADGE = 'Привет, Артур! ✨'
export const WELCOME_TEXT = 'тайный Пагасян🎅 ответь на пару вопросов?'
export const FINAL_BADGE = 'Новогодний штаб 🎅✨'
export const FINAL_TEXT =
  'Записал! 🎅 Твои ответы улетели в новогодний штаб. Жди подарок под ёлкой! 🎄🎁'

export const SANTA_QUESTIONS: readonly SantaQuestion[] = [
  {
    title: 'Чем бы согрелся этой зимой?',
    shortTopic: '1. Чем согреться',
    icon: '🧣',
    options: [
      { key: 'а', text: 'Плед', emoji: '🛋️' },
      { key: 'б', text: 'Тёплый халат', emoji: '🧥' },
      { key: 'в', text: 'Шарф', emoji: '🧣' },
      { key: 'г', text: 'Тёплым чаем', emoji: '☕' },
    ],
  },
  {
    title: 'Что добавило бы кайфа идеальному зимнему вечеру?',
    shortTopic: '2. Идеальный вечер',
    icon: '🕯️',
    options: [
      { key: 'а', text: 'Настолка или игра в хорошей компании', emoji: '🎲' },
      { key: 'б', text: 'Вкусный бокс со сладостями и снеками', emoji: '🍫' },
      { key: 'в', text: 'Уютная атмосфера дома (свеча, лампа, декор)', emoji: '✨' },
      { key: 'г', text: 'Хорошая книга или стильный ежедневник', emoji: '📖' },
    ],
  },
  {
    title: 'Какая вещь точно не будет пылиться на полке?',
    shortTopic: '3. Практичная вещь',
    icon: '⚡',
    options: [
      { key: 'а', text: 'Полезный гаджет (пауэрбанк, зарядка, аксессуар)', emoji: '🔋' },
      { key: 'б', text: 'Термокружка или термос с собой', emoji: '🥤' },
      { key: 'в', text: 'Стильный аксессуар (картхолдер, ремень, кошелёк)', emoji: '💼' },
      { key: 'г', text: 'Что-то удобное для авто или рабочего стола', emoji: '🚗' },
    ],
  },
  {
    title: 'Чем приятнее порадовать себя в новом году?',
    shortTopic: '4. Порадовать себя',
    icon: '🎄',
    options: [
      { key: 'а', text: 'Классным парфюмом или набором для ухода', emoji: '🧴' },
      { key: 'б', text: 'Чем-то для спорта и активности', emoji: '🏋️' },
      { key: 'в', text: 'Сертификатом туда, где выберу сам', emoji: '🎫' },
      { key: 'г', text: 'Крутым впечатлением (спа, массаж, картинг и т.п.)', emoji: '🔥' },
    ],
  },
  {
    title: 'Какой подарок попадает в самое сердечко?',
    shortTopic: '5. Формат подарка',
    icon: '🎯',
    options: [
      { key: 'а', text: 'Практичный — чтобы пользоваться каждый день', emoji: '🛠️' },
      { key: 'б', text: 'Вкусный и душевный — чтобы сразу открыть', emoji: '🎁' },
      { key: 'в', text: 'С приколом и юмором — чтобы запомнилось', emoji: '😄' },
      { key: 'г', text: 'Полный сюрприз — доверяю вкусу Санты 🎅', emoji: '🎅' },
    ],
  },
]

export type QuizStage = 'welcome' | number | 'done'

export function resolveAnswerMap(
  records: readonly SantaAnswerRecord[],
): (SantaOption | null)[] {
  const mapped: (SantaOption | null)[] = SANTA_QUESTIONS.map(() => null)
  for (const record of records) {
    const question = SANTA_QUESTIONS[record.questionIndex]
    if (!question) continue
    const found = question.options.find(opt => opt.key === record.optionKey)
    if (found) mapped[record.questionIndex] = found
  }
  return mapped
}

export function deriveStageAndMessages(state: SantaState): {
  stage: QuizStage
  messages: ChatBubble[]
} {
  const picked = resolveAnswerMap(state.answers)
  const messages: ChatBubble[] = [
    {
      id: 'welcome',
      role: 'bot',
      badge: WELCOME_BADGE,
      text: WELCOME_TEXT,
    },
  ]

  const hasStarted = Boolean(state.startedAt) || picked.some(Boolean)
  if (!hasStarted) {
    return { stage: 'welcome', messages }
  }

  messages.push({ id: 'start-click', role: 'user', text: 'Далее 🎄' })

  for (let idx = 0; idx < SANTA_QUESTIONS.length; idx++) {
    const question = SANTA_QUESTIONS[idx]
    if (!question) continue
    messages.push({
      id: `q-${idx}`,
      role: 'bot',
      badge: `Вопрос ${idx + 1} из ${SANTA_QUESTIONS.length} ${question.icon}`,
      text: `${idx + 1}) ${question.title}`,
    })
    const answer = picked[idx]
    if (!answer) {
      return { stage: idx, messages }
    }
    messages.push({
      id: `a-${idx}`,
      role: 'user',
      text: `${answer.key}) ${answer.text} ${answer.emoji}`,
    })
  }

  messages.push({
    id: 'final',
    role: 'bot',
    badge: FINAL_BADGE,
    text: FINAL_TEXT,
  })
  return { stage: 'done', messages }
}

export function formatAnswersSummary(state: SantaState): string {
  const picked = resolveAnswerMap(state.answers)
  const lines = ['🎅 Ответы Артура (Тайный Пагасян):', '']
  SANTA_QUESTIONS.forEach((question, idx) => {
    const ans = picked[idx]
    lines.push(`${idx + 1}) ${question.title}`)
    lines.push(`   → ${ans ? `${ans.key}) ${ans.text} ${ans.emoji}` : 'пока нет ответа'}`)
  })
  return lines.join('\n')
}
