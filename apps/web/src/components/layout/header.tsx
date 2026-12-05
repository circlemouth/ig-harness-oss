import React from 'react'

interface HeaderProps {
  title: string
  description?: string
  badge?: React.ReactNode
  action?: React.ReactNode
}

export default function Header({ title, description, badge, action }: HeaderProps) {
  return (
    <div className="mb-6 pb-4 border-b border-gray-200/80">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">{title}</h1>
            {badge}
          </div>
          {description && (
            <p className="mt-1 text-sm text-gray-500 leading-relaxed">{description}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  )
}
