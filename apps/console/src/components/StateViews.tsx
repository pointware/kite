export function LoadingRows({ label, count }: { label: string; count: number }) {
  return (
    <div className="loading-state" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => <span key={index} style={{ width: `${78 - index * 9}%` }} />)}
      <p>{label}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="state-box state-error" role="alert">
      <span>!</span><h3>데이터 연결 실패</h3><p>{message}</p>
      <button type="button" onClick={onRetry}>다시 시도</button>
    </div>
  );
}

export function EmptyState({ title, message, compact = false }: { title: string; message: string; compact?: boolean }) {
  return (
    <div className={`state-box ${compact ? "is-compact" : ""}`}>
      <span aria-hidden="true">◇</span><h3>{title}</h3><p>{message}</p>
    </div>
  );
}
