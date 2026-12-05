'use client'

import React from 'react'

export interface IgDmPhoneFrameProps {
  accountName: string
  accountHandle?: string
  subtitle?: string
  badge?: string
  children: React.ReactNode
  footer?: React.ReactNode
  className?: string
}

/**
 * Reusable Instagram DM smartphone frame preview so admins and staff can verify
 * the exact customer experience (tone, readability, tap targets) while editing
 * Messenger Profile, Booking Intake flows, or DM templates.
 */
export function IgDmPhoneFrame({
  accountName,
  accountHandle,
  subtitle = 'Instagram',
  badge,
  children,
  footer,
  className = '',
}: IgDmPhoneFrameProps) {
  const initial = (accountName || accountHandle || 'I').replace(/^@/, '').charAt(0).toUpperCase() || 'I'

  return (
    <div
      className={`mx-auto w-full max-w-[340px] rounded-[28px] border border-gray-200 bg-white shadow-sm overflow-hidden flex flex-col ${className}`}
    >
      {/* Status bar */}
      <div className="px-5 pt-2.5 pb-1.5 flex items-center justify-between text-[11px] font-semibold text-gray-800 bg-white select-none">
        <span className="tabular-nums">9:41</span>
        <div className="h-4 w-20 rounded-full bg-gray-900" aria-hidden="true" />
        <div className="flex items-center gap-1 text-gray-700" aria-hidden="true">
          <span className="inline-block w-3 h-2 rounded-xs border border-gray-700 relative">
            <span className="absolute inset-0.5 bg-gray-800 rounded-[1px]" />
          </span>
        </div>
      </div>

      {/* IG DM header */}
      <div className="px-3.5 py-2.5 border-b border-gray-100 bg-white flex items-center gap-2.5">
        <svg className="w-4 h-4 text-gray-800 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        <div
          className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
          style={{ background: 'linear-gradient(135deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)' }}
        >
          {initial}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-gray-900 truncate leading-tight">
            {accountName || 'アカウント名'}
          </p>
          <p className="text-[10px] text-gray-500 truncate leading-tight mt-0.5">
            {accountHandle ? `@${accountHandle.replace(/^@/, '')}` : subtitle}
          </p>
        </div>
        {badge && (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600 shrink-0">
            {badge}
          </span>
        )}
      </div>

      {/* Message stream */}
      <div className="flex-1 bg-[#FAFAFA] px-3 py-3 space-y-2.5 min-h-[300px] max-h-[420px] overflow-y-auto calm-scroll">
        {children}
      </div>

      {/* Footer (quick replies / menu / composer) */}
      {footer ? (
        <div className="border-t border-gray-100 bg-white">{footer}</div>
      ) : (
        <div className="px-3 py-2.5 border-t border-gray-100 bg-white flex items-center gap-2">
          <div className="flex-1 rounded-full border border-gray-200 bg-gray-50 px-3 py-1.5 text-[11px] text-gray-400">
            メッセージを送信...
          </div>
          <span className="text-[11px] font-semibold text-[#0095F6] select-none">送信</span>
        </div>
      )}
    </div>
  )
}

export function IgDmBubble({
  sender,
  children,
  meta,
}: {
  sender: 'business' | 'customer'
  children: React.ReactNode
  meta?: string
}) {
  const isCustomer = sender === 'customer'
  return (
    <div className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[84%] rounded-2xl px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap break-words ${
          isCustomer
            ? 'bg-[#3797F0] text-white rounded-br-sm'
            : 'bg-white border border-gray-200/80 text-gray-900 rounded-bl-sm'
        }`}
      >
        {children}
      </div>
      {meta && (
        <span className="text-[10px] text-gray-400 mt-0.5 px-1 tabular-nums">{meta}</span>
      )}
    </div>
  )
}

export function IgQuickReplyRow({
  items,
}: {
  items: Array<{ label: string; onClick?: () => void; variant?: 'primary' | 'muted' }>
}) {
  if (!items.length) return null
  return (
    <div className="flex flex-wrap gap-1.5 px-3 py-2 bg-white">
      {items.map((item, idx) => {
        const cls =
          item.variant === 'muted'
            ? 'border-gray-200 text-gray-600 bg-gray-50 hover:bg-gray-100'
            : 'border-[#0095F6]/40 text-[#0095F6] bg-[#0095F6]/5 hover:bg-[#0095F6]/10'
        return item.onClick ? (
          <button
            key={`${item.label}-${idx}`}
            type="button"
            onClick={item.onClick}
            className={`px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${cls}`}
          >
            {item.label}
          </button>
        ) : (
          <span
            key={`${item.label}-${idx}`}
            className={`px-2.5 py-1 rounded-full border text-[11px] font-medium ${cls}`}
          >
            {item.label}
          </span>
        )
      })}
    </div>
  )
}
