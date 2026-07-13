import type { CSSProperties } from "react";
import type { SiteApp } from "../types";
import { EmptyState, ErrorState, LoadingRows } from "./StateViews";

type Props = {
  apps: SiteApp[];
  selectedId: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => void;
};

export function AppRegistry({ apps, selectedId, loading, error, onSelect, onRefresh }: Props) {
  return (
    <aside className="registry-panel" aria-labelledby="registry-title">
      <div className="section-heading">
        <div><p className="kicker">01 / REGISTRY</p><h2 id="registry-title">앱 레지스터</h2></div>
        <button className="icon-button" type="button" onClick={onRefresh} disabled={loading} aria-label="앱 목록 새로고침">↻</button>
      </div>

      {loading ? (
        <LoadingRows label="앱 목록을 불러오는 중" count={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={onRefresh} />
      ) : apps.length === 0 ? (
        <EmptyState title="등록된 앱 없음" message="coding agent로 첫 번째 앱 버전을 업로드하면 여기에 표시됨" />
      ) : (
        <ul className="app-list" aria-label="앱 목록">
          {apps.map((app, index) => (
            <li key={app.id} style={{ "--delay": `${index * 45}ms` } as CSSProperties}>
              <button type="button" className={selectedId === app.id ? "is-selected" : ""} onClick={() => onSelect(app.id)} aria-current={selectedId === app.id ? "true" : undefined}>
                <span className="app-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="app-identity">
                  <strong>{app.name}</strong><small>/{app.slug}</small>
                  <span className="capability-row">
                    {app.capabilities.records.enabled && <CapabilityBadge label="RECORDS" />}
                    {app.capabilities.resources.enabled && <CapabilityBadge label="RESOURCES" />}
                    {app.capabilities.files?.enabled && <CapabilityBadge label="FILES" />}
                    {!app.capabilities.records.enabled && !app.capabilities.resources.enabled && !app.capabilities.files?.enabled && <CapabilityBadge label="STATIC" />}
                  </span>
                </span>
                <span className={`deployment-dot ${app.currentVersionId ? "is-live" : ""}`} title={app.currentVersionId ? "운영 중" : "미배포"} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

function CapabilityBadge({ label }: { label: string }) {
  return <span className="capability-badge">{label}</span>;
}
