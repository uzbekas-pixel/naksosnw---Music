export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <div className="py-16">
      <p className="text-sm text-fg">{title}</p>
      {body && <p className="mt-1 text-sm text-dim">{body}</p>}
    </div>
  )
}