'use client'

import { useEffect, useState } from 'react'
import type { IntakeStep } from '@/lib/api'
import { IgDmBubble, IgDmPhoneFrame, IgQuickReplyRow } from '@/components/ig-dm-phone-preview'

interface SimMessage {
  id: string
  sender: 'business' | 'customer'
  text: string
}

interface SimulatorProps {
  accountName: string
  accountHandle?: string
  flowName: string
  introMessage: string
  confirmMessage: string
  completeMessage: string
  cancelMessage: string
  steps: IntakeStep[]
}

/**
 * Interactive customer-side IG DM simulator so admins and staff can test every
 * question, quick reply, back/skip/cancel action, and confirmation summary
 * while production booking intake remains safely OFF.
 */
export default function BookingIntakeSimulator({
  accountName,
  accountHandle,
  flowName,
  introMessage,
  confirmMessage,
  completeMessage,
  cancelMessage,
  steps,
}: SimulatorProps) {
  const [phase, setPhase] = useState<'idle' | 'in_progress' | 'confirming' | 'submitted' | 'cancelled'>('idle')
  const [stepIdx, setStepIdx] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [messages, setMessages] = useState<SimMessage[]>([])
  const [input, setInput] = useState('')

  const pushMsg = (sender: 'business' | 'customer', text: string) => {
    setMessages((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, sender, text }])
  }

  const formatPrompt = (idx: number) => {
    const step = steps[idx]
    if (!step) return ''
    return `(${idx + 1}/${steps.length}) ${step.prompt || step.label}`
  }

  const buildConfirmText = (ans: Record<string, string>) => {
    const summary = steps.map((s) => `■${s.label}: ${ans[s.key] || '（未入力）'}`).join('\n')
    const head = confirmMessage.trim() || '以下の内容でご予約希望を承ります。'
    return `${head}\n\n${summary}\n\nこの内容でよろしいですか？`
  }

  const reset = () => {
    setPhase('idle')
    setStepIdx(0)
    setAnswers({})
    setMessages([])
    setInput('')
  }

  // Keep simulator clean when switching flows
  useEffect(() => {
    reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowName])

  const startSim = () => {
    if (steps.length === 0) return
    setAnswers({})
    setStepIdx(0)
    setPhase('in_progress')
    const initial: SimMessage[] = [{ id: 'c-start', sender: 'customer', text: '予約したいです' }]
    if (introMessage.trim()) {
      initial.push({ id: 'b-intro', sender: 'business', text: introMessage.trim() })
    }
    initial.push({ id: 'b-step-0', sender: 'business', text: formatPrompt(0) })
    setMessages(initial)
  }

  const submitAnswer = (raw: string) => {
    const val = raw.trim()
    if (!val || phase === 'idle' || phase === 'submitted' || phase === 'cancelled') return
    pushMsg('customer', val)
    setInput('')

    if (val === 'キャンセル') {
      setPhase('cancelled')
      pushMsg('business', cancelMessage.trim() || '予約の聴取をキャンセルしました。いつでもまたお声がけください。')
      return
    }

    if (phase === 'confirming') {
      if (val === 'この内容で送信') {
        setPhase('submitted')
        pushMsg(
          'business',
          completeMessage.trim() || 'ご希望を受け付けました。スタッフが内容を確認のうえ、折り返しご連絡いたします。',
        )
      } else if (val === '最初からやり直す') {
        setAnswers({})
        setStepIdx(0)
        setPhase('in_progress')
        pushMsg('business', formatPrompt(0))
      }
      return
    }

    const current = steps[stepIdx]
    if (!current) return

    if (val === '戻る' && stepIdx > 0) {
      const prevIdx = stepIdx - 1
      setStepIdx(prevIdx)
      pushMsg('business', formatPrompt(prevIdx))
      return
    }

    const recorded = val === 'スキップ' && !current.required ? '' : val
    const nextAnswers = { ...answers, [current.key]: recorded }
    setAnswers(nextAnswers)

    if (stepIdx + 1 < steps.length) {
      const nextIdx = stepIdx + 1
      setStepIdx(nextIdx)
      pushMsg('business', formatPrompt(nextIdx))
    } else {
      setPhase('confirming')
      pushMsg('business', buildConfirmText(nextAnswers))
    }
  }

  const currentStep = phase === 'in_progress' ? steps[stepIdx] : null
  const quickReplies: Array<{ label: string; onClick: () => void; variant?: 'primary' | 'muted' }> = []
  if (phase === 'in_progress' && currentStep) {
    if (currentStep.type === 'choice' && currentStep.options?.length) {
      for (const opt of currentStep.options.filter(Boolean)) {
        quickReplies.push({ label: opt, onClick: () => submitAnswer(opt), variant: 'primary' })
      }
    }
    if (!currentStep.required) {
      quickReplies.push({ label: 'スキップ', onClick: () => submitAnswer('スキップ'), variant: 'muted' })
    }
    if (stepIdx > 0) {
      quickReplies.push({ label: '戻る', onClick: () => submitAnswer('戻る'), variant: 'muted' })
    }
    quickReplies.push({ label: 'キャンセル', onClick: () => submitAnswer('キャンセル'), variant: 'muted' })
  } else if (phase === 'confirming') {
    quickReplies.push({ label: 'この内容で送信', onClick: () => submitAnswer('この内容で送信'), variant: 'primary' })
    quickReplies.push({ label: '最初からやり直す', onClick: () => submitAnswer('最初からやり直す'), variant: 'muted' })
    quickReplies.push({ label: 'キャンセル', onClick: () => submitAnswer('キャンセル'), variant: 'muted' })
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between px-1">
        <p className="text-xs font-semibold text-gray-600">顧客DM シミュレーター（本番送信なし）</p>
        {phase !== 'idle' && (
          <button type="button" onClick={reset} className="text-[11px] text-[#E1306C] hover:underline">
            リセット
          </button>
        )}
      </div>

      <IgDmPhoneFrame
        accountName={accountName}
        accountHandle={accountHandle}
        badge="模擬テスト"
        footer={
          <div>
            {quickReplies.length > 0 && <IgQuickReplyRow items={quickReplies} />}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submitAnswer(input)
              }}
              className="px-3 py-2 flex items-center gap-2 border-t border-gray-100"
            >
              <input
                type="text"
                disabled={phase !== 'in_progress'}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  phase === 'in_progress'
                    ? currentStep?.placeholder || '顧客として返信を入力...'
                    : phase === 'idle'
                      ? '「模擬対話を開始」を押してください'
                      : '終了しました'
                }
                className="flex-1 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-[11px] focus:bg-white focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={phase !== 'in_progress' || !input.trim()}
                className="text-[11px] font-semibold text-[#0095F6] disabled:opacity-40"
              >
                送信
              </button>
            </form>
          </div>
        }
      >
        {phase === 'idle' ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-xs text-gray-500 leading-relaxed px-3">
              本番設定を OFF にしたまま、顧客が実際にタップ・入力する流れを体験できます。
            </p>
            <button
              type="button"
              disabled={steps.length === 0}
              onClick={startSim}
              className="px-4 py-2 rounded-full text-xs font-semibold text-white bg-[#E1306C] hover:opacity-90 disabled:opacity-40"
            >
              模擬対話を開始（{steps.length} 問）
            </button>
          </div>
        ) : (
          <>
            {messages.map((m) => (
              <IgDmBubble key={m.id} sender={m.sender}>
                {m.text}
              </IgDmBubble>
            ))}
            {phase === 'submitted' && (
              <div className="mt-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 text-center">
                スタッフ確認待ちとして受付完了しました（シミュレーション）
              </div>
            )}
          </>
        )}
      </IgDmPhoneFrame>
    </div>
  )
}
