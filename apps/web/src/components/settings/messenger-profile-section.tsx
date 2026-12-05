'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  messengerProfileApi,
  type IceBreakerItem,
  type PersistentMenuAction,
} from '@/lib/api'
import { useAccount } from '@/contexts/account-context'
import { IgDmPhoneFrame } from '@/components/ig-dm-phone-preview'

const ACCENT = '#E1306C'

function extractIceBreakers(raw: Record<string, unknown>): IceBreakerItem[] {
  const data = Array.isArray(raw.data) ? (raw.data as Array<Record<string, unknown>>) : []
  const row = data.find((d) => Array.isArray(d.ice_breakers)) ?? raw
  const list = row.ice_breakers
  if (!Array.isArray(list)) return []
  const items: IceBreakerItem[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (Array.isArray(e.call_to_actions)) {
      for (const cta of e.call_to_actions) {
        if (cta && typeof cta === 'object') {
          const c = cta as Record<string, unknown>
          items.push({
            question: String(c.question ?? ''),
            payload: String(c.payload ?? c.question ?? ''),
          })
        }
      }
    } else if (typeof e.question === 'string') {
      items.push({
        question: e.question,
        payload: String(e.payload ?? e.text ?? e.question),
      })
    }
  }
  return items.slice(0, 4)
}

function extractPersistentMenu(raw: Record<string, unknown>): PersistentMenuAction[] {
  const data = Array.isArray(raw.data) ? (raw.data as Array<Record<string, unknown>>) : []
  const row = data.find((d) => Array.isArray(d.persistent_menu)) ?? raw
  const list = row.persistent_menu
  if (!Array.isArray(list) || !list[0] || typeof list[0] !== 'object') return []
  const first = list[0] as { call_to_actions?: unknown[] }
  if (!Array.isArray(first.call_to_actions)) return []
  return first.call_to_actions
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      type: a.type === 'web_url' ? 'web_url' : 'postback',
      title: String(a.title ?? ''),
      payload: a.payload ? String(a.payload) : undefined,
      url: a.url ? String(a.url) : undefined,
    }))
}

function extractGreeting(raw: Record<string, unknown>): string {
  const data = Array.isArray(raw.data) ? (raw.data as Array<Record<string, unknown>>) : []
  const row = data.find((d) => Array.isArray(d.greeting)) ?? raw
  const list = row.greeting
  if (Array.isArray(list) && list[0] && typeof list[0] === 'object') {
    return String((list[0] as { text?: unknown }).text ?? '')
  }
  return ''
}

export default function MessengerProfileSection() {
  const { selectedAccount } = useAccount()
  const [isOwner, setIsOwner] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const [iceBreakers, setIceBreakers] = useState<IceBreakerItem[]>([])
  const [menuItems, setMenuItems] = useState<PersistentMenuAction[]>([])
  const [greeting, setGreeting] = useState('')

  useEffect(() => {
    setIsOwner(sessionStorage.getItem('igh_staff_role') === 'owner')
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const raw = await messengerProfileApi.get('ice_breakers,persistent_menu,greeting')
      setIceBreakers(extractIceBreakers(raw))
      setMenuItems(extractPersistentMenu(raw))
      setGreeting(extractGreeting(raw))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Meta からDM入口設定を取得できませんでした')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const buildPayload = (): Record<string, unknown> => {
    const payload: Record<string, unknown> = {}
    const validIce = iceBreakers.filter((i) => i.question.trim())
    if (validIce.length > 0) {
      payload.ice_breakers = [
        {
          locale: 'default',
          call_to_actions: validIce.map((i) => ({
            question: i.question.trim(),
            payload: (i.payload || i.question).trim(),
          })),
        },
      ]
    }
    const validMenu = menuItems.filter((m) => m.title.trim())
    if (validMenu.length > 0) {
      payload.persistent_menu = [
        {
          locale: 'default',
          composer_input_disabled: false,
          call_to_actions: validMenu.map((m) =>
            m.type === 'web_url'
              ? { type: 'web_url', title: m.title.trim(), url: (m.url ?? '').trim() }
              : { type: 'postback', title: m.title.trim(), payload: (m.payload || m.title).trim() },
          ),
        },
      ]
    }
    if (greeting.trim()) {
      payload.greeting = [{ locale: 'default', text: greeting.trim() }]
    }
    return payload
  }

  const handleSave = async () => {
    const payload = buildPayload()
    if (Object.keys(payload).length === 0) {
      setError('保存する項目が1つ以上必要です（すべて消す場合は削除ボタンを使用してください）')
      setConfirmOpen(false)
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await messengerProfileApi.set(payload)
      setNotice('Instagram の DM 入口設定（Messenger Profile）を反映しました')
      setConfirmOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : '反映に失敗しました')
      setConfirmOpen(false)
    } finally {
      setSaving(false)
    }
  }

  const handleClearField = async (field: 'ice_breakers' | 'persistent_menu' | 'greeting', label: string) => {
    if (!confirm(`Instagram から「${label}」を削除しますか？`)) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await messengerProfileApi.remove(field)
      if (field === 'ice_breakers') setIceBreakers([])
      if (field === 'persistent_menu') setMenuItems([])
      if (field === 'greeting') setGreeting('')
      setNotice(`「${label}」を Instagram から削除しました`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '削除に失敗しました')
    } finally {
      setSaving(false)
    }
  }

  const applyBookingPreset = () => {
    setIceBreakers([
      { question: '予約の相談をしたい', payload: 'BOOKING_START' },
      { question: '料金・メニューを知りたい', payload: 'MENU_INFO' },
      { question: 'アクセス・営業時間を教えて', payload: 'ACCESS_INFO' },
    ])
    setGreeting('お問い合わせありがとうございます！下のボタンからご用件をお選びいただくか、そのままメッセージをお送りください。')
  }

  const accountName = selectedAccount?.displayName || selectedAccount?.name || 'Instagram アカウント'
  const accountHandle = selectedAccount?.name?.replace(/^@/, '') || ''

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900">DM 入口・顧客体験（Messenger Profile）</h2>
            <p className="text-xs text-gray-500 mt-1 leading-relaxed">
              初めてDMを開いた顧客に表示される「よくある質問（アイスブレーカー）」「常設メニュー」「挨拶文」を設定します。
              payload を予約聴取フローやシナリオに合わせると、タップ1回で案内を開始できます。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isOwner && (
              <button
                type="button"
                onClick={applyBookingPreset}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100"
              >
                予約導線プリセット読込
              </button>
            )}
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
            >
              Metaから再取得
            </button>
          </div>
        </div>
        {!isOwner && (
          <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            閲覧モード：Instagram 公開設定の書き換え・削除はオーナー権限が必要です。
          </p>
        )}
        {error && (
          <div role="alert" className="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-3 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {notice}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5 items-start">
        {/* Editor column */}
        <div className="space-y-5">
          {/* Ice Breakers */}
          <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">アイスブレーカー（初回DMの質問ボタン）</h3>
                <p className="text-xs text-gray-500 mt-0.5">最大 4 問まで。会話履歴がない顧客のDM画面にボタン表示されます。</p>
              </div>
              {isOwner && iceBreakers.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleClearField('ice_breakers', 'アイスブレーカー')}
                  className="text-xs text-red-600 hover:underline"
                >
                  Metaから削除
                </button>
              )}
            </div>

            {loading ? (
              <div className="h-20 rounded-lg bg-gray-100 animate-pulse" />
            ) : (
              <div className="space-y-2.5">
                {iceBreakers.length === 0 && (
                  <p className="text-xs text-gray-400 py-3 text-center border border-dashed border-gray-200 rounded-lg">
                    未設定です。「+ 質問を追加」から設定できます。
                  </p>
                )}
                {iceBreakers.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2 p-2.5 rounded-lg bg-[#f9fafb] border border-gray-200">
                    <input
                      disabled={!isOwner}
                      value={item.question}
                      onChange={(e) =>
                        setIceBreakers((prev) => prev.map((x, i) => (i === idx ? { ...x, question: e.target.value } : x)))
                      }
                      placeholder={`質問 ${idx + 1}（例：予約の相談をしたい）`}
                      className="px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg disabled:bg-gray-100"
                    />
                    <input
                      disabled={!isOwner}
                      value={item.payload}
                      onChange={(e) =>
                        setIceBreakers((prev) => prev.map((x, i) => (i === idx ? { ...x, payload: e.target.value } : x)))
                      }
                      placeholder="payload（例：BOOKING_START）"
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg disabled:bg-gray-100"
                    />
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setIceBreakers((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded"
                      >
                        削除
                      </button>
                    )}
                  </div>
                ))}
                {isOwner && iceBreakers.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setIceBreakers((prev) => [...prev, { question: '', payload: '' }])}
                    className="text-xs font-medium text-[#E1306C] hover:underline"
                  >
                    + 質問を追加（残り {4 - iceBreakers.length} 枠）
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Persistent Menu */}
          <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">パーシステントメニュー（常設メニュー）</h3>
                <p className="text-xs text-gray-500 mt-0.5">DM入力欄のメニューからいつでも呼び出せるショートカットです。</p>
              </div>
              {isOwner && menuItems.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleClearField('persistent_menu', 'パーシステントメニュー')}
                  className="text-xs text-red-600 hover:underline"
                >
                  Metaから削除
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {menuItems.length === 0 && (
                <p className="text-xs text-gray-400 py-3 text-center border border-dashed border-gray-200 rounded-lg">
                  未設定です。
                </p>
              )}
              {menuItems.map((item, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-[120px_1fr_1fr_auto] gap-2 p-2.5 rounded-lg bg-[#f9fafb] border border-gray-200">
                  <select
                    disabled={!isOwner}
                    value={item.type}
                    onChange={(e) =>
                      setMenuItems((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, type: e.target.value as 'postback' | 'web_url' } : x)),
                      )
                    }
                    className="px-2 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                  >
                    <option value="postback">DM送信/起動</option>
                    <option value="web_url">Web URL</option>
                  </select>
                  <input
                    disabled={!isOwner}
                    value={item.title}
                    onChange={(e) =>
                      setMenuItems((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                    }
                    placeholder="ボタン名（例：予約する）"
                    className="px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg"
                  />
                  {item.type === 'web_url' ? (
                    <input
                      disabled={!isOwner}
                      type="url"
                      value={item.url ?? ''}
                      onChange={(e) =>
                        setMenuItems((prev) => prev.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x)))
                      }
                      placeholder="https://..."
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg"
                    />
                  ) : (
                    <input
                      disabled={!isOwner}
                      value={item.payload ?? ''}
                      onChange={(e) =>
                        setMenuItems((prev) => prev.map((x, i) => (i === idx ? { ...x, payload: e.target.value } : x)))
                      }
                      placeholder="payload（例：BOOKING_START）"
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-gray-200 rounded-lg"
                    />
                  )}
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => setMenuItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded"
                    >
                      削除
                    </button>
                  )}
                </div>
              ))}
              {isOwner && menuItems.length < 5 && (
                <button
                  type="button"
                  onClick={() => setMenuItems((prev) => [...prev, { type: 'postback', title: '', payload: '' }])}
                  className="text-xs font-medium text-[#E1306C] hover:underline"
                >
                  + メニュー項目を追加
                </button>
              )}
            </div>
          </section>

          {/* Greeting */}
          <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">ウェルカム挨拶文（Greeting）</h3>
                <p className="text-xs text-gray-500 mt-0.5">初回DM画面の上部に表示される短い案内文です。</p>
              </div>
              {isOwner && greeting.trim() && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleClearField('greeting', '挨拶文')}
                  className="text-xs text-red-600 hover:underline"
                >
                  Metaから削除
                </button>
              )}
            </div>
            <textarea
              rows={3}
              disabled={!isOwner}
              value={greeting}
              onChange={(e) => setGreeting(e.target.value)}
              placeholder="例：お問い合わせありがとうございます。ご希望のメニューやご相談内容をお気軽にお送りください。"
              className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg bg-[#f9fafb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E1306C]/20 disabled:bg-gray-100"
            />
          </section>

          {isOwner && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmOpen(true)}
                className="px-5 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: ACCENT }}
              >
                {saving ? '反映中...' : 'Instagram へ反映する'}
              </button>
            </div>
          )}
        </div>

        {/* Live Customer Phone Preview */}
        <div className="xl:sticky xl:top-6 space-y-2">
          <p className="text-xs font-semibold text-gray-500 text-center">顧客スマホ上の見え方（ライブプレビュー）</p>
          <IgDmPhoneFrame
            accountName={accountName}
            accountHandle={accountHandle}
            badge="初回DM"
            footer={
              <div className="p-2.5 space-y-2">
                {menuItems.filter((m) => m.title.trim()).length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-[#f9fafb] p-2 space-y-1">
                    <p className="text-[10px] font-semibold text-gray-400">常設メニュー</p>
                    {menuItems
                      .filter((m) => m.title.trim())
                      .map((m, idx) => (
                        <div key={idx} className="text-[11px] font-medium text-[#0095F6] py-0.5 flex items-center justify-between">
                          <span>{m.title}</span>
                          <span className="text-[9px] text-gray-400">{m.type === 'web_url' ? '↗' : 'DM'}</span>
                        </div>
                      ))}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <div className="flex-1 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-[11px] text-gray-400">
                    メッセージを送信...
                  </div>
                </div>
              </div>
            }
          >
            <div className="text-center py-4 px-2 space-y-1.5">
              <p className="text-xs font-bold text-gray-900">{accountName}</p>
              {greeting.trim() ? (
                <p className="text-[11px] text-gray-600 leading-relaxed whitespace-pre-wrap">{greeting}</p>
              ) : (
                <p className="text-[11px] text-gray-400">挨拶文は未設定です</p>
              )}
            </div>
            <div className="pt-2 space-y-1.5">
              {iceBreakers.filter((i) => i.question.trim()).length === 0 ? (
                <p className="text-[11px] text-gray-400 text-center py-4">
                  アイスブレーカーを追加するとここにボタンが表示されます
                </p>
              ) : (
                iceBreakers
                  .filter((i) => i.question.trim())
                  .map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-[12px] font-medium text-gray-800 shadow-2xs"
                    >
                      {item.question}
                    </div>
                  ))
              )}
            </div>
          </IgDmPhoneFrame>
        </div>
      </div>

      {/* Confirmation Modal before writing to Meta */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setConfirmOpen(false)}>
          <div className="bg-white rounded-xl border border-gray-200 max-w-md w-full p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-gray-900">Instagram の公開DM設定を更新しますか？</h3>
            <p className="text-xs text-gray-600 leading-relaxed">
              対象アカウント（<strong>{accountName}</strong>）の Messenger Profile（アイスブレーカー・常設メニュー・挨拶文）を Meta Graph API へ即時反映します。
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50"
                style={{ backgroundColor: ACCENT }}
              >
                {saving ? '反映中...' : '反映を実行する'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
