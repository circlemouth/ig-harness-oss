'use client'

import { useCallback, useEffect, useState } from 'react'
import Header from '@/components/layout/header'
import ConnectionReportView, { stateIcon } from '@/components/connection-report'
import {
  accountsApi,
  connectionHealthApi,
  healthApi,
  deliveryFailuresApi,
  DELIVERY_FAILURE_SOURCE_LABELS,
  type AccountHealthApi,
  type ConnectionHealthAccountReport,
  type ConnectionHealthAggregate,
  type ConnectionReport,
  type DeliveryFailure,
  type DeliveryFailureSource,
  type IgAccountSummary,
} from '@/lib/api'
import { formatDateTime, metaErrorHint } from '@/lib/meta-errors'
import { useAccount } from '@/contexts/account-context'

const ACCENT = '#E1306C'

const CHECK_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  ok: { label: 'OK', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  warn: { label: '注意', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  fail: { label: '要対応', cls: 'bg-red-50 text-red-700 border-red-200' },
  unknown: { label: '未確認', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  skipped: { label: '対象外', cls: 'bg-gray-50 text-gray-500 border-gray-200' },
}

function tokenExpiryLine(h: AccountHealthApi | undefined, acc: IgAccountSummary) {
  const days =
    h?.token_days_left ??
    (acc.tokenExpiresAt != null ? Math.floor((acc.tokenExpiresAt * 1000 - Date.now()) / 86_400_000) : null)
  if (days === null) return { icon: '⚠️', text: '有効期限は未取得です', hint: '再チェックで取得できる場合があります。' }
  if (days < 0) return { icon: '❌', text: `有効期限切れ（${-days}日前）`, hint: '設定 → Instagram アカウントから新しいトークンに更新してください。' }
  if (days <= 7) return { icon: '⚠️', text: `あと${days}日で期限切れ`, hint: '自動更新されない場合は設定から更新してください。' }
  return { icon: '✅', text: `あと${days}日`, hint: null }
}

function tokenApiLine(h: AccountHealthApi | undefined) {
  if (!h || h.token_api_ok === null) return { icon: '➖', text: '未確認', hint: '「再チェック」を押すと確認します。' }
  if (h.token_api_ok) return { icon: '✅', text: `正常（${formatDateTime(h.token_api_checked_at)} 確認）`, hint: null }
  const hint =
    h.token_api_reason === 'account_id_mismatch'
      ? '登録IDとトークンのアカウントが一致しません。'
      : h.token_api_reason === 'api_unavailable'
        ? 'Metaへの接続に失敗しました。時間をおいて再チェックしてください。'
        : 'トークンが無効です。設定から更新してください。'
  return { icon: '❌', text: `エラー（${formatDateTime(h.token_api_checked_at)}）`, hint }
}

function webhookLine(h: AccountHealthApi | undefined) {
  const at = h?.last_webhook_event_at
  if (!at) return { icon: '⚠️', text: 'まだ受信していません', hint: 'Webhook購読と Meta アプリの Callback URL を確認し、テストでコメントしてみてください。' }
  const hours = (Date.now() - new Date(at).getTime()) / 3_600_000
  if (hours > 72) return { icon: '⚠️', text: `${formatDateTime(at)}（3日以上受信なし）`, hint: '購読が外れていないか「Webhook購読をやり直す」で確認してください。' }
  return { icon: '✅', text: formatDateTime(at), hint: null }
}

function Line({ label, v }: { label: string; v: { icon: string; text: string; hint: string | null } }) {
  return (
    <li className="flex items-start gap-2 py-1.5">
      <span aria-hidden className="w-5 shrink-0 text-center">{v.icon}</span>
      <div className="min-w-0">
        <div className="text-sm text-gray-900">
          {label}
          <span className="ml-2 text-xs text-gray-500 tabular-nums">{v.text}</span>
        </div>
        {v.hint && <div className="text-xs text-amber-800 mt-0.5">{v.hint}</div>}
      </div>
    </li>
  )
}

function AccountCard({
  account,
  health,
  structured,
  isOwner,
  onAfterFix,
}: {
  account: IgAccountSummary
  health: AccountHealthApi | undefined
  structured: ConnectionHealthAccountReport | undefined
  isOwner: boolean
  onAfterFix: () => void
}) {
  const [report, setReport] = useState<ConnectionReport | null>(account.connection ?? health?.connection ?? null)
  const [busy, setBusy] = useState<'' | 'check' | 'subscribe' | 'fix-app'>('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setReport(account.connection ?? health?.connection ?? null)
  }, [account, health])

  const run = async (subscribe: boolean) => {
    setBusy(subscribe ? 'subscribe' : 'check')
    setError('')
    setNotice('')
    try {
      setReport(await accountsApi.connectionCheck(account.id, subscribe))
      onAfterFix()
    } catch (err) {
      setError(err instanceof Error ? err.message : '接続チェックに失敗しました')
    } finally {
      setBusy('')
    }
  }

  const handleFixAppWebhook = async () => {
    setBusy('fix-app')
    setError('')
    setNotice('')
    try {
      await connectionHealthApi.fixAppWebhook(account.id)
      setNotice('Meta アプリ側の Webhook 購読を修復しました')
      onAfterFix()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'App Webhook の修復に失敗しました')
    } finally {
      setBusy('')
    }
  }

  const name = account.username ? `@${account.username}` : account.igUserId
  const missingScopes = account.tokenDebug?.missingScopes ?? []

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <span aria-hidden>{report ? stateIcon(report.ok ? 'ok' : 'error') : '➖'}</span>
          <h2 className="text-base font-bold text-gray-900">{name}</h2>
          <span className="text-xs font-mono text-gray-400">{account.igUserId}</span>
          {structured && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                (CHECK_STATUS_BADGE[structured.overall] ?? CHECK_STATUS_BADGE.unknown).cls
              }`}
            >
              総合診断: {(CHECK_STATUS_BADGE[structured.overall] ?? CHECK_STATUS_BADGE.unknown).label}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!isOwner || busy !== ''}
            onClick={() => run(false)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40"
          >
            {busy === 'check' ? '確認中...' : '再チェック'}
          </button>
          <button
            type="button"
            disabled={!isOwner || busy !== ''}
            onClick={() => run(true)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-40"
            style={{ backgroundColor: ACCENT }}
          >
            {busy === 'subscribe' ? '購読中...' : 'Webhook購読をやり直す'}
          </button>
          <button
            type="button"
            disabled={!isOwner || busy !== ''}
            onClick={handleFixAppWebhook}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-[#f9fafb] text-gray-700 hover:bg-gray-100 disabled:opacity-40"
          >
            {busy === 'fix-app' ? '修復中...' : 'App側Webhookを修復'}
          </button>
        </div>
      </div>

      {!isOwner && (
        <p className="text-[11px] text-gray-500">※ 再チェック・購読のやり直し・App修復はオーナー権限が必要です。</p>
      )}
      {error && <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
      {notice && <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</p>}

      {missingScopes.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <span className="font-semibold">不足しているトークン権限（scopes）:</span>{' '}
          <span className="font-mono">{missingScopes.join(', ')}</span>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <ul className="divide-y divide-gray-100">
          <Line label="トークン有効期限" v={tokenExpiryLine(health, account)} />
          <Line label="トークンAPI確認" v={tokenApiLine(health)} />
          <Line label="最後のWebhook受信" v={webhookLine(health)} />
          {health && health.dm_failures_today > 0 && (
            <Line
              label="本日のDM失敗"
              v={{ icon: '⚠️', text: `${health.dm_failures_today}件`, hint: '下の失敗ログで原因を確認してください。' }}
            />
          )}
        </ul>
        <div>
          {report ? (
            <ConnectionReportView report={report} />
          ) : (
            <div className="rounded-lg border border-dashed border-gray-200 p-3 text-xs text-gray-500">
              Webhook購読・権限のチェック結果がまだありません。「再チェック」を押してください。
            </div>
          )}
        </div>
      </div>

      {/* 11-check structured diagnostics from /api/connection-health */}
      {structured && structured.checks.length > 0 && (
        <details className="border-t border-gray-100 pt-3">
          <summary className="text-xs font-semibold text-gray-700 cursor-pointer select-none">
            詳細ヘルス診断（{structured.checks.length}項目）を表示
          </summary>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
            {structured.checks.map((chk) => {
              const badge = CHECK_STATUS_BADGE[chk.status] ?? CHECK_STATUS_BADGE.unknown
              return (
                <div key={chk.id} className="p-2.5 rounded-lg border border-gray-200 bg-[#f9fafb] flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono text-gray-500">{chk.id}</p>
                    <p className="text-xs text-gray-900 font-medium mt-0.5">{chk.summary}</p>
                    {chk.action && <p className="text-[11px] text-amber-800 mt-0.5">{chk.action}</p>}
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>
              )
            })}
          </div>
        </details>
      )}
    </section>
  )
}

const SOURCES = Object.keys(DELIVERY_FAILURE_SOURCE_LABELS) as DeliveryFailureSource[]

function FailureLog() {
  const { selectedAccountId } = useAccount()
  const [source, setSource] = useState('')
  const [rows, setRows] = useState<DeliveryFailure[] | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let active = true
    setRows(null)
    setError('')
    deliveryFailuresApi
      .list({ source: source || undefined, limit: 100 })
      .then((r) => { if (active) setRows(r) })
      .catch(() => { if (active) setError('失敗ログを取得できませんでした') })
    return () => { active = false }
  }, [source, tick, selectedAccountId])

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-sm font-bold text-gray-900">失敗ログ</h2>
          <p className="text-xs text-gray-500">選択中のアカウントの送信・Webhook・設定の失敗（新しい順）</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="failure-source" className="text-xs text-gray-500">種類</label>
          <select
            id="failure-source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className="px-2 py-1.5 border border-gray-200 rounded-lg text-xs bg-white"
          >
            <option value="">すべて</option>
            {SOURCES.map((s) => <option key={s} value={s}>{DELIVERY_FAILURE_SOURCE_LABELS[s]}</option>)}
          </select>
          <button type="button" onClick={() => setTick((n) => n + 1)} className="text-xs underline text-gray-500">
            更新
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows === null && !error && <p className="text-sm text-gray-500">読み込み中...</p>}
      {rows && rows.length === 0 && (
        <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5">
          失敗ログはありません
        </p>
      )}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] text-gray-500 border-b border-gray-200">
                <th className="py-2 pr-3 font-medium">種類</th>
                <th className="py-2 pr-3 font-medium">日時</th>
                <th className="py-2 pr-3 font-medium">コード</th>
                <th className="py-2 pr-3 font-medium">メッセージ</th>
                <th className="py-2 font-medium">対処ヒント</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-100 align-top">
                  <td className="py-2 pr-3 text-xs whitespace-nowrap">
                    {DELIVERY_FAILURE_SOURCE_LABELS[r.source as DeliveryFailureSource] ?? r.source}
                    {r.username && <div className="text-[11px] text-gray-400">@{r.username}</div>}
                  </td>
                  <td className="py-2 pr-3 text-xs text-gray-500 whitespace-nowrap tabular-nums">
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td className="py-2 pr-3 text-xs font-mono whitespace-nowrap">
                    {r.errorCode ?? '—'}{r.errorSubcode ? `/${r.errorSubcode}` : ''}
                    {r.httpStatus ? <div className="text-[11px] text-gray-400">HTTP {r.httpStatus}</div> : null}
                  </td>
                  <td className="py-2 pr-3 text-xs text-gray-900 break-words max-w-xs">{r.message ?? '—'}</td>
                  <td className="py-2 text-xs text-amber-800">{r.hint ?? metaErrorHint(r.errorCode) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default function ConnectionPage() {
  const [accounts, setAccounts] = useState<IgAccountSummary[]>([])
  const [health, setHealth] = useState<AccountHealthApi[]>([])
  const [structured, setStructured] = useState<ConnectionHealthAggregate | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [isOwner, setIsOwner] = useState(false)

  useEffect(() => { setIsOwner(sessionStorage.getItem('igh_staff_role') === 'owner') }, [])

  const load = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const [acc, h, ch] = await Promise.all([
        accountsApi.list(),
        healthApi.get().catch(() => null),
        connectionHealthApi.getAll(forceRefresh).catch(() => null),
      ])
      setAccounts(acc)
      setHealth(h?.accounts ?? [])
      setStructured(ch)
    } catch (err) {
      setError(err instanceof Error ? err.message : '読み込みに失敗しました')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => { load(false) }, [load])

  return (
    <div>
      <Header
        title="接続状態・診断"
        description="トークン・Webhook・権限・署名検証の構造化診断と送信失敗ログを確認します"
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => load(true)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg text-white disabled:opacity-50"
              style={{ backgroundColor: ACCENT }}
            >
              {refreshing ? 'ライブ診断中...' : 'ライブ診断を実行'}
            </button>
          </div>
        }
      />

      {error && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs">{error}</div>
      )}

      {/* Prioritized Next Actions */}
      {structured && structured.nextActions.length > 0 && (
        <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50/80 p-4 space-y-2">
          <h2 className="text-xs font-bold text-amber-900">優先対応アクション（{structured.nextActions.length}件）</h2>
          <ul className="space-y-1.5 text-xs text-amber-900">
            {structured.nextActions.map((act, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-200/70 text-amber-950 shrink-0">
                  {act.priority || 'ACTION'}
                </span>
                <div>
                  <span className="font-semibold">{act.summary || act.id}</span>
                  {act.action && <span className="ml-1.5 text-amber-800">— {act.action}</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-4 mb-6">
        {loading ? (
          <div className="bg-white rounded-xl border border-gray-200 p-5 text-sm text-gray-500">読み込み中...</div>
        ) : accounts.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-5 text-sm text-gray-500">
            アカウントが登録されていません
          </div>
        ) : (
          accounts.map((a) => (
            <AccountCard
              key={a.id}
              account={a}
              health={health.find((h) => h.account_id === a.id)}
              structured={structured?.accounts.find((s) => s.accountId === a.id)}
              isOwner={isOwner}
              onAfterFix={() => load(true)}
            />
          ))
        )}
      </div>
      <FailureLog />
    </div>
  )
}
